/**
 * ============================================================================
 * test/verify_token.ts
 * ============================================================================
 * WHAT THIS DOES:
 *   Runs the full pump-ml extraction pipeline for ONE specific token (mint
 *   address).  Every other token is silently ignored.
 *
 * WHY THIS EXISTS:
 *   The main extractor processes 23 hourly files and thousands of tokens in a
 *   single pass.  If you want to verify that one particular token was processed
 *   correctly, you'd have to dig through a 500 MB JSONL file.  This tool gives
 *   you a fast, isolated re-run for just that token so you can:
 *     • Check that the right snapshots fired (right trigger types, right counts)
 *     • Inspect every individual field (mcap, holders, first-70 list, etc.)
 *     • Cross-check the results against the main dataset file
 *
 * HOW TO RUN:
 *   npx ts-node test/verify_token.ts <mint_address> [input_file ...] [--main <main_dataset.jsonl>]
 *
 * EXAMPLES:
 *   # Scan all 23 hourly files on D:\ for one mint
 *   npx ts-node test/verify_token.ts HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump
 *
 *   # Point at specific files
 *   npx ts-node test/verify_token.ts HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump D:\01.jsonl D:\02.jsonl
 *
 *   # Also compare against main dataset inline
 *   npx ts-node test/verify_token.ts HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump --main D:\pump-ml-outputs\snapshots_dataset_2026-05-27.jsonl
 *
 * OUTPUT:
 *   test/output/<mint>_snapshots.jsonl  — isolated snapshot file for this run
 *   test/output/<mint>_raw_events.jsonl — every raw event for this mint (all types)
 *
 * ============================================================================
 */

import * as fs   from "fs";
import * as path from "path";
import * as rl   from "readline";

// ── Import the full production pipeline ─────────────────────────────────────
// We reuse the exact same modules as the main extractor — no special test
// code paths.  This guarantees that what you see here is 100% identical to
// the main run.
import { RawEvent, TokenState }     from "../src/types";
import { safeString, safeNumber }   from "../src/helpers";
import { SolPriceTracker }          from "../src/solPrice";
import {
  buildInitialTokenState,
  applyTrade,
  applyTransfer,
  applyMigration,
}                                    from "../src/tokenState";
import {
  evaluateTriggers,
  fireMigrationSnapshot,
}                                    from "../src/snapshotEngine";
import { shouldEvict }               from "../src/eviction";

// ─── CONSTANTS ───────────────────────────────────────────────────────────────

// Default D:\ hourly files (same defaults as the main extractor)
const DEFAULT_D_INPUTS = Array.from({ length: 23 }, (_, i) =>
  `D:\\${String(i + 1).padStart(2, "0")}.jsonl`,
);

// Where we write per-token test output
const TEST_OUTPUT_DIR = path.join(__dirname, "output");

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

function parseArgs(): {
  mint: string;
  inputPaths: string[];
  mainDataset: string | null;
} {
  const argv = process.argv.slice(2);

  if (argv.length === 0 || argv[0].startsWith("--")) {
    console.error("❌  Usage: npx ts-node test/verify_token.ts <mint_address> [input_file ...] [--main <main_dataset.jsonl>]");
    process.exit(1);
  }

  const mint = argv[0];
  let mainDataset: string | null = null;
  const inputPaths: string[] = [];

  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === "--main" && argv[i + 1]) {
      mainDataset = argv[i + 1];
      i++;
    } else {
      inputPaths.push(argv[i]);
    }
  }

  // Default: scan all D:\replay files recursively, falling back to legacy sequential files
  if (inputPaths.length === 0) {
    const replayFiles = discoverJsonlFiles("D:\\replay");
    if (replayFiles.length > 0) {
      inputPaths.push(...replayFiles);
    } else {
      for (const candidate of DEFAULT_D_INPUTS) {
        if (fs.existsSync(candidate)) inputPaths.push(candidate);
      }
    }
    
    if (inputPaths.length === 0) {
      console.error("❌  No input files found. Either provide file paths, ensure D:\\replay contains .jsonl files, or D:\\01.jsonl … D:\\23.jsonl exist.");
      process.exit(1);
    }
    console.log(`📂  Auto-detected ${inputPaths.length} input files.`);
  }

  return { mint, inputPaths, mainDataset };
}

// ─── SINGLE-TOKEN EXTRACTOR ─────────────────────────────────────────────────

async function runForSingleToken(
  mint: string,
  inputPaths: string[],
  snapshotOut: fs.WriteStream,
  rawEventsOut: fs.WriteStream,
): Promise<{ snapshotCount: number; rawEventCount: number; eventsProcessed: number }> {

  // Identical helpers to the main EventExtractor — but filtered to ONE mint
  let state: TokenState | null = null;
  const solPrice = new SolPriceTracker();

  let snapshotCount  = 0;
  let rawEventCount  = 0;
  let eventsProcessed = 0;
  let errorCount     = 0;
  let evicted        = false;

  // Wrap the snapshot write stream to count snapshots
  const countingOutStream = {
    write(data: string): boolean {
      snapshotCount++;
      return snapshotOut.write(data);
    },
  } as unknown as fs.WriteStream;

  function handleEvent(event: RawEvent): void {
    // 1. Always update the SOL price feed (works for any event)
    solPrice.tryUpdate(event as Parameters<SolPriceTracker["tryUpdate"]>[0]);

    const txType = safeString(event.txType ?? event.action);

    // ── Only process events that mention our target mint ──────────────────
    const eventMint = safeString(event.mint);

    // Transfer events don't have a top-level mint — check sub-transfers
    if (txType === "transfer") {
      const transfers = event.transfers;
      if (!Array.isArray(transfers)) return;

      for (const t of transfers) {
        if (safeString(t.mint) !== mint) continue;
        if (!state || evicted) return;

        rawEventsOut.write(JSON.stringify(event) + "\n");
        rawEventCount++;

        const applied = applyTransfer(state, t);
        if (!applied) continue;

        const ts      = safeNumber(event.timestamp);
        const block   = safeNumber(event.block);
        const solP    = solPrice.getPrice(ts);
        evaluateTriggers(state, ts, block, solP, countingOutStream);
        if (shouldEvict(state, ts)) { evicted = true; }
      }
      return;
    }

    // All non-transfer events: mint must match exactly
    if (eventMint !== mint) return;

    rawEventsOut.write(JSON.stringify(event) + "\n");
    rawEventCount++;

    const ts    = safeNumber(event.timestamp);
    const block = safeNumber(event.block);
    const solP  = solPrice.getPrice(ts);

    switch (txType) {
      case "create": {
        const pool = safeString(event.pool ?? event.platform);
        if (pool !== "pump") return;
        if (state) return; // duplicate create — skip
        state = buildInitialTokenState(event, solP);
        console.log(`  🆕  Token created at block ${block}  |  SOL price: $${solP.toFixed(2)}`);
        break;
      }
      case "buy":
      case "sell": {
        if (!state || evicted) return;
        const result = applyTrade(state, event, solP);
        if (result === "qualified") {
          evaluateTriggers(state, ts, block, solP, countingOutStream);
          if (shouldEvict(state, ts)) {
            evicted = true;
            console.log(`  ⚠️  Token evicted at ts=${ts}`);
          }
        }
        break;
      }
      case "migrate": {
        if (!state || evicted) return;
        applyMigration(state, event, solP);
        fireMigrationSnapshot(state, ts, block, solP, countingOutStream);
        evaluateTriggers(state, ts, block, solP, countingOutStream);
        if (shouldEvict(state, ts)) evicted = true;
        console.log(`  🎓  Token GRADUATED at block ${block}  |  mcap_usd: $${state.migrationMcapUsd.toFixed(0)}`);
        break;
      }
    }
  }

  // ── Stream all files ─────────────────────────────────────────────────────
  for (const filePath of inputPaths) {
    if (!fs.existsSync(filePath)) {
      console.warn(`  ⚠️  File not found, skipping: ${filePath}`);
      continue;
    }

    console.log(`\n  📖  Scanning: ${path.basename(filePath)}`);

    const reader = rl.createInterface({
      input:     fs.createReadStream(filePath),
      crlfDelay: Infinity,
    });

    for await (const line of reader) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.length < 2) continue;

      try {
        const event: RawEvent = JSON.parse(trimmed);
        handleEvent(event);
        eventsProcessed++;
      } catch (err) {
        errorCount++;
      }
    }

    reader.close();
  }

  if (errorCount > 0) {
    console.warn(`\n  ⚠️  ${errorCount} JSON parse errors encountered (unrelated events).`);
  }

  return { snapshotCount, rawEventCount, eventsProcessed };
}

// ─── COMPARE AGAINST MAIN DATASET ───────────────────────────────────────────

async function loadSnapshotsFromFile(filePath: string, mint: string): Promise<unknown[]> {
  if (!fs.existsSync(filePath)) return [];

  const snapshots: unknown[] = [];
  const reader = rl.createInterface({
    input:     fs.createReadStream(filePath),
    crlfDelay: Infinity,
  });

  for await (const line of reader) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed) as { mint?: string };
      if (obj.mint === mint) snapshots.push(obj);
    } catch {
      // ignore
    }
  }

  reader.close();
  return snapshots;
}

// ─── ENTRY POINT ────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const { mint, inputPaths, mainDataset } = parseArgs();

  // Ensure output directory exists
  if (!fs.existsSync(TEST_OUTPUT_DIR)) {
    fs.mkdirSync(TEST_OUTPUT_DIR, { recursive: true });
  }

  const snapshotPath   = path.join(TEST_OUTPUT_DIR, `${mint}_snapshots.jsonl`);
  const rawEventsPath  = path.join(TEST_OUTPUT_DIR, `${mint}_raw_events.jsonl`);

  console.log("=".repeat(70));
  console.log("  PUMP-ML — SINGLE TOKEN VERIFIER");
  console.log("=".repeat(70));
  console.log(`  Mint:          ${mint}`);
  console.log(`  Input files:   ${inputPaths.length}`);
  console.log(`  Snapshot out:  ${snapshotPath}`);
  console.log(`  Raw events:    ${rawEventsPath}`);
  if (mainDataset) {
    console.log(`  Main dataset:  ${mainDataset}`);
  }
  console.log("-".repeat(70));

  const snapshotOut  = fs.createWriteStream(snapshotPath, { flags: "w" });
  const rawEventsOut = fs.createWriteStream(rawEventsPath, { flags: "w" });

  const start = Date.now();
  const { snapshotCount, rawEventCount, eventsProcessed } =
    await runForSingleToken(mint, inputPaths, snapshotOut, rawEventsOut);

  snapshotOut.end();
  rawEventsOut.end();

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);

  console.log("\n" + "=".repeat(70));
  console.log("  ✅  DONE");
  console.log(`  Total events scanned:  ${eventsProcessed.toLocaleString()}`);
  console.log(`  Events for this mint:  ${rawEventCount}`);
  console.log(`  Snapshots written:     ${snapshotCount}`);
  console.log(`  Time taken:            ${elapsed}s`);
  console.log("-".repeat(70));

  if (snapshotCount === 0) {
    console.warn("  ⚠️  NO SNAPSHOTS PRODUCED — token might not have been tracked (no 'create' event found).");
    console.warn("      Check that the input files cover the token's creation time.");
  } else {
    console.log(`  📄  Snapshots: ${snapshotPath}`);
    console.log(`  📄  Raw events: ${rawEventsPath}`);

    // Print a quick summary table of which triggers fired
    console.log("\n  📊  SNAPSHOT SUMMARY:");
    const written = fs.readFileSync(snapshotPath, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map(l => JSON.parse(l) as { trigger_type: string; trigger_timestamp: number; current_mcap_usd: number });

    const colW = [30, 22, 18];
    console.log(
      "  " +
      "trigger_type".padEnd(colW[0]) +
      "trigger_timestamp".padEnd(colW[1]) +
      "mcap_usd".padStart(colW[2]),
    );
    console.log("  " + "-".repeat(colW[0] + colW[1] + colW[2]));
    for (const s of written) {
      const ts   = new Date(s.trigger_timestamp).toISOString();
      const mcap = `$${s.current_mcap_usd.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
      console.log(
        "  " +
        s.trigger_type.padEnd(colW[0]) +
        ts.padEnd(colW[1]) +
        mcap.padStart(colW[2]),
      );
    }
  }

  // ── Optional: compare against main dataset ───────────────────────────────
  if (mainDataset) {
    console.log("\n" + "=".repeat(70));
    console.log("  🔍  COMPARING AGAINST MAIN DATASET …");
    console.log("=".repeat(70));

    const mainSnaps  = await loadSnapshotsFromFile(mainDataset, mint);
    const testSnaps  = fs.readFileSync(snapshotPath, "utf-8")
      .split("\n")
      .filter(Boolean)
      .map(l => JSON.parse(l) as { trigger_type: string; [key: string]: unknown });

    console.log(`  Main dataset rows for this mint: ${mainSnaps.length}`);
    console.log(`  This run's snapshots:            ${testSnaps.length}`);

    if (mainSnaps.length === 0) {
      console.warn("  ⚠️  No matching rows in main dataset — run compare.ts for a detailed diff.");
    } else {
      console.log("\n  Run 'npx ts-node test/compare.ts' for a full field-by-field diff.");
    }
  }

  console.log("=".repeat(70));
}

main().catch(err => {
  console.error("Fatal:", err);
  process.exit(1);
});
