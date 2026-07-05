/**
 * ============================================================================
 * extractor.ts
 * ============================================================================
 * The main orchestrator.  Reads events line by line, routes each one to the
 * correct handler, and manages the activeTokens map.
 *
 * This file contains NO business logic — all logic lives in the modules it
 * calls.  Think of this file as the "traffic controller" that:
 *   1. Reads a raw event
 *   2. Updates SOL price if the event comes from the price pool
 *   3. Routes the event to the right handler based on txType
 *   4. Runs snapshot trigger evaluation
 *   5. Runs eviction checks
 *   6. Logs progress
 * ============================================================================
 */

import * as fs from "fs";
import * as path from "path";
import * as readline from "readline";

import { RawEvent, TokenState } from "./types";
import { safeString, safeNumber } from "./helpers";
import { SolPriceTracker } from "./solPrice";
import { buildInitialTokenState, applyTrade, applyTransfer, applyMigration } from "./tokenState";
import { evaluateTriggers, fireMigrationSnapshot } from "./snapshotEngine";
import { shouldEvict } from "./eviction";

// ─── EXTRACTOR CLASS ──────────────────────────────────────────────────────────

export class EventExtractor {
  // ── Configuration ──────────────────────────────────────────────────────────
  private readonly inputPaths: string[];
  private readonly outputPath: string;

  // ── Live in-memory token ledger ────────────────────────────────────────────
  // Key = mint address.  Entries are created on `create` events and removed
  // by eviction rules.
  private readonly activeTokens = new Map<string, TokenState>();

  // ── SOL price tracker ──────────────────────────────────────────────────────
  // Reads the live SOL/USD price from the SOL/USDC pool events in the stream.
  private readonly solPrice = new SolPriceTracker();

  // ── Progress counters ──────────────────────────────────────────────────────
  private parsedCount     = 0;
  private errorCount      = 0;
  private snapshotCount   = 0;
  private evictedCount    = 0;
  private sweepCount      = 0;  // tokens removed by the periodic sweep (not per-event eviction)
  private mayhemCount     = 0;  // Mayhem Mode tokens skipped

  // ── Stream timestamp tracker ───────────────────────────────────────────────
  // Updated on every event. Used by the periodic sweep so it can call
  // shouldEvict(state, now) with the current stream time even for tokens
  // that have received no direct events recently.
  private lastSeenTimestamp = 0;

  constructor(inputPaths: string[], outputPath: string) {
    this.inputPaths = inputPaths;
    this.outputPath = outputPath;
  }

  // ─── PUBLIC ENTRY POINT ────────────────────────────────────────────────────

  public async run(): Promise<void> {
    this.printHeader();

    const outStream = fs.createWriteStream(this.outputPath, { flags: "w" });

    for (const inputPath of this.inputPaths) {
      if (!fs.existsSync(inputPath)) {
        console.error(`❌  Input file not found: ${inputPath}`);
        continue;
      }

      console.log(`📖  Starting processing of: ${inputPath}`);
      const rl = readline.createInterface({
        input:      fs.createReadStream(inputPath),
        crlfDelay:  Infinity,
      });

      for await (const line of rl) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.length < 2) continue;

        try {
          const event: RawEvent = JSON.parse(trimmed);
          this.handleEvent(event, outStream);
          this.parsedCount++;

          if (this.parsedCount % 100_000 === 0) {
            this.printProgress();
            // ── Periodic sweep: evict tokens that went completely silent ──────
            // shouldEvict() is normally called only when an event arrives FOR a
            // specific token.  Tokens that go silent forever are never checked.
            // This sweep runs every 100k events using the current stream time,
            // catching silent dead tokens before they leak RAM indefinitely.
            this.sweepDeadTokens();
          }
        } catch (err: unknown) {
          this.errorCount++;
          if (this.errorCount <= 10) {
            console.error(`  ❌  Parse error at event ${this.parsedCount + this.errorCount}: ${(err as Error).message}`);
            console.error(`      Line preview: ${trimmed.substring(0, 100)}`);
          }
        }
      }

      rl.close();
      console.log(`✅  Finished processing of: ${inputPath}`);
    }

    outStream.end();
    this.printSummary();
  }

  // ─── MAIN EVENT HANDLER ────────────────────────────────────────────────────

  /**
   * Process one raw event.  Steps:
   *   1. Try to update the SOL price (no-op for most events).
   *   2. Route to the correct handler based on txType.
   */
  private handleEvent(event: RawEvent, outStream: fs.WriteStream): void {
    // Step 1: Always try to update the SOL price first.
    // The price tracker checks if this event is from the SOL/USDC pool
    // and updates the price if so.  All other events are ignored here.
    this.solPrice.tryUpdate(event as Parameters<SolPriceTracker["tryUpdate"]>[0]);

    // Step 2: Track the latest timestamp seen in the stream.
    // This is used by sweepDeadTokens() to evict silent tokens.
    const ts = safeNumber(event.timestamp);
    if (ts > this.lastSeenTimestamp) this.lastSeenTimestamp = ts;

    // Step 3: Route by event type
    const txType = safeString(event.txType ?? event.action);
    switch (txType) {
      case "create":    this.onCreate(event, outStream);   break;
      case "buy":
      case "sell":      this.onTrade(event, outStream);    break;
      case "transfer":  this.onTransfer(event, outStream); break;
      case "migrate":   this.onMigrate(event, outStream);  break;
      // createPool / add / remove / claimCreatorFees — not used for ML features
    }
  }

  // ─── EVENT HANDLERS ────────────────────────────────────────────────────────

  /**
   * Handle a token creation event.
   * Scope: pump.fun pool only (pool === "pump").
   * Creates a new TokenState and adds it to activeTokens.
   */
  private onCreate(event: RawEvent, _outStream: fs.WriteStream): void {
    const mint = safeString(event.mint);
    if (!mint) return;

    // Only track pump.fun bonding curve tokens
    const pool = safeString(event.pool ?? event.platform);
    if (pool !== "pump") return;

    // Skip Mayhem Mode tokens — they have 2B supply, 2000 SOL virtual reserve,
    // and a completely different graduation threshold. Mixing them with standard
    // 1B tokens would produce incomparable ML features.
    if (event.mayhemMode) {
      this.mayhemCount++;
      return;
    }

    // Skip if we somehow see a duplicate create event for the same mint
    if (this.activeTokens.has(mint)) return;

    const solPriceUsd = this.solPrice.getPrice(safeNumber(event.timestamp));
    const newState    = buildInitialTokenState(event, solPriceUsd);
    this.activeTokens.set(mint, newState);
  }

  /**
   * Handle a buy or sell trade event.
   * Updates the token state, then checks snapshot triggers and eviction.
   */
  private onTrade(event: RawEvent, outStream: fs.WriteStream): void {
    const mint  = safeString(event.mint);
    const state = this.activeTokens.get(mint);
    if (!state) return; // token we never saw the create for — skip

    const timestamp   = safeNumber(event.timestamp);
    const block       = safeNumber(event.block);
    const solPriceUsd = this.solPrice.getPrice(timestamp);

    const result = applyTrade(state, event, solPriceUsd);

    if (result === "skip") return;

    // Only run triggers and eviction on qualifying (non-dust) trades
    if (result === "qualified") {
      evaluateTriggers(state, timestamp, block, solPriceUsd, outStream);
    }

    this.runEvictionCheck(mint, state, timestamp);
  }

  /**
   * Handle a transfer event.
   * A single transfer event can contain multiple sub-transfers (e.g. token + SOL fee).
   * We only care about token transfers (non-SOL) for tokens we're tracking.
   */
  private onTransfer(event: RawEvent, outStream: fs.WriteStream): void {
    const transfers = event.transfers;
    if (!Array.isArray(transfers) || transfers.length === 0) return;

    const timestamp   = safeNumber(event.timestamp);
    const block       = safeNumber(event.block);

    for (const transfer of transfers) {
      if (transfer.isSolana) continue; // SOL movement — not interesting for token tracking

      const mint  = safeString(transfer.mint);
      const state = this.activeTokens.get(mint);
      if (!state) continue;

      const applied = applyTransfer(state, transfer);
      if (!applied) continue;

      // Transfers can shift who the top holders are — evaluate triggers
      const solPriceUsd = this.solPrice.getPrice(timestamp);
      evaluateTriggers(state, timestamp, block, solPriceUsd, outStream);
      this.runEvictionCheck(mint, state, timestamp);
    }
  }

  /**
   * Handle a migration (graduation) event.
   * Marks the token as graduated, fires the "migration" snapshot immediately,
   * then evaluates any post-migration triggers that might already be satisfied.
   */
  private onMigrate(event: RawEvent, outStream: fs.WriteStream): void {
    const mint  = safeString(event.mint);
    const state = this.activeTokens.get(mint);
    if (!state) return;

    const timestamp   = safeNumber(event.timestamp);
    const block       = safeNumber(event.block);
    const solPriceUsd = this.solPrice.getPrice(timestamp);

    // Mark the token as graduated (mutates state)
    applyMigration(state, event, solPriceUsd);

    // The "migration" snapshot fires immediately — we don't wait for the
    // next trade.  This captures the exact graduation state.
    fireMigrationSnapshot(state, timestamp, block, solPriceUsd, outStream);
    this.snapshotCount++;

    // A graduated token might already be past some post-migration USD thresholds
    // (e.g. a big token that graduated directly at $200k).  Evaluate now.
    evaluateTriggers(state, timestamp, block, solPriceUsd, outStream);
    this.runEvictionCheck(mint, state, timestamp);
  }

  // ─── EVICTION ──────────────────────────────────────────────────────────────

  /**
   * Per-event eviction check — called after every qualifying trade/transfer/migrate.
   * Uses the timestamp of the event that just arrived as "now".
   */
  private runEvictionCheck(mint: string, state: TokenState, now: number): void {
    if (shouldEvict(state, now)) {
      this.activeTokens.delete(mint);
      this.evictedCount++;
    }
  }

  /**
   * Periodic sweep — called every 100k events.
   * Iterates ALL activeTokens using the latest stream timestamp as "now".
   * This is the ONLY way to catch tokens that went completely silent
   * (no trades/transfers ever arrived, so runEvictionCheck was never called).
   */
  private sweepDeadTokens(): void {
    const now = this.lastSeenTimestamp;
    if (now === 0) return; // no events seen yet — nothing to sweep

    for (const [mint, state] of this.activeTokens) {
      if (shouldEvict(state, now)) {
        this.activeTokens.delete(mint);
        this.evictedCount++;
        this.sweepCount++;
      }
    }
  }

  // ─── LOGGING ───────────────────────────────────────────────────────────────

  private printHeader(): void {
    console.log("=".repeat(60));
    console.log("  PUMP-ML EXTRACTOR — USD MCAP TRIGGER EDITION (GLOBAL STATE)");
    console.log("=".repeat(60));
    console.log("  Inputs:");
    for (const p of this.inputPaths) {
      console.log(`    - ${p}`);
    }
    console.log(`  Output:  ${this.outputPath}`);
    console.log("-".repeat(60));
  }

  private printProgress(): void {
    const solStatus = this.solPrice.hasRealData()
      ? `$${this.solPrice.getPrice().toFixed(0)}`
      : "default";
    console.log(
      `  ✓  ${this.parsedCount.toLocaleString()} events` +
      `  |  active: ${this.activeTokens.size}` +
      `  |  snapshots: ${this.snapshotCount}` +
      `  |  evicted: ${this.evictedCount} (sweep: ${this.sweepCount})` +
      `  |  SOL price: ${solStatus}` +
      `  |  errors: ${this.errorCount}`
    );
  }

  private printSummary(): void {
    console.log("-".repeat(60));
    console.log("  ✅  EXTRACTION COMPLETE");
    console.log(`  Events processed:   ${this.parsedCount.toLocaleString()}`);
    console.log(`  Snapshots written:  ${this.snapshotCount.toLocaleString()}`);
    console.log(`  Tokens evicted:     ${this.evictedCount.toLocaleString()} (${this.sweepCount.toLocaleString()} via sweep)`);
    console.log(`  Tokens still in RAM:${this.activeTokens.size}`);
    console.log(`  Mayhem Mode skipped:${this.mayhemCount}`);
    console.log(`  Parse errors:       ${this.errorCount}`);
    console.log(`  SOL price updates:  ${this.solPrice.getUpdateCount()}`);
    console.log(`  Final SOL price:    $${this.solPrice.getPrice().toFixed(2)}`);
    console.log("=".repeat(60));
  }
}

// Helper to discover all .jsonl files in a directory recursively
function discoverJsonlFiles(baseDir: string): string[] {
  if (!fs.existsSync(baseDir)) return [];
  const files: string[] = [];
  const scan = (dir: string) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        scan(fullPath);
      } else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        files.push(fullPath);
      }
    }
  };
  scan(baseDir);
  return files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let inputPaths: string[] = [];
  let outputPath = "";

  if (args.length >= 2) {
    // Last argument is the output path, all previous ones are inputs
    inputPaths = args.slice(0, -1);
    outputPath = args[args.length - 1];
  } else if (args.length === 1) {
    // Single argument: it is the input file, output defaults to same directory
    inputPaths = [args[0]];
    outputPath = path.join(path.dirname(args[0]), "snapshots_dataset.jsonl");
  } else {
    // Check for D:\replay folder first
    const replayDir = "D:\\replay";
    const foundFiles = discoverJsonlFiles(replayDir);
    if (foundFiles.length > 0) {
      inputPaths = foundFiles;
      outputPath = path.join(__dirname, "..", "snapshots_dataset.jsonl");
    } else {
      // Fallback 1: check for sequential D drive files by default
      const candidates = [
        "D:\\01.jsonl",
        "D:\\02.jsonl",
        "D:\\03.jsonl"
      ];
      const existing = candidates.filter(c => fs.existsSync(c));
      if (existing.length > 0) {
        inputPaths = existing;
        outputPath = path.join(__dirname, "..", "snapshots_dataset.jsonl");
      } else {
        // Fallback 2: Look for a local fallback
        const candidate = path.join(__dirname, "..", "01.jsonl");
        if (fs.existsSync(candidate)) {
          inputPaths = [candidate];
          outputPath = path.join(__dirname, "..", "snapshots_dataset.jsonl");
        }
      }
    }
  }

  if (inputPaths.length === 0) {
    console.error("❌  No input files provided and no defaults found.");
    console.error("    Usage: ts-node extractor.ts <input1.jsonl> [input2.jsonl ...] <output.jsonl>");
    process.exit(1);
  }

  new EventExtractor(inputPaths, outputPath).run().catch(err => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
}
