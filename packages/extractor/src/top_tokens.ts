/**
 * ============================================================================
 * top_tokens.ts
 * ============================================================================
 * Scans a snapshot dataset (.jsonl) and prints a ranked leaderboard of tokens
 * by their peak USD market cap across all snapshot rows.
 *
 * Usage:
 *   npx ts-node src/top_tokens.ts                          # auto-detect file
 *   npx ts-node src/top_tokens.ts <path/to/dataset.jsonl>  # explicit path
 *   npx ts-node src/top_tokens.ts --top 20                 # show top 20 (default: 10)
 * ============================================================================
 */

import * as fs       from "fs";
import * as path     from "path";
import * as readline from "readline";

// ─── CONFIG ──────────────────────────────────────────────────────────────────

const DEFAULT_CANDIDATES = [
  path.join(__dirname, "..", "snapshots_dataset.jsonl"),
  "D:\\pump-ml-outputs\\snapshots_dataset_2026-05-27.jsonl",
];

// ─── TYPES ───────────────────────────────────────────────────────────────────

interface TokenPeak {
  mint:        string;
  name:        string;
  symbol:      string;
  peakMcapUsd: number;
  peakMcapSol: number;
  peakTrigger: string;
  peakTs:      number;
  graduated:   boolean;
  snapshots:   number;
}

// ─── MAIN ────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  // Parse --top N
  let topN = 10;
  const topIdx = argv.indexOf("--top");
  if (topIdx !== -1 && argv[topIdx + 1]) {
    topN = parseInt(argv[topIdx + 1], 10) || 10;
    argv.splice(topIdx, 2);
  }

  // Resolve dataset file
  let datasetFile = "";
  if (argv.length > 0 && !argv[0].startsWith("--")) {
    datasetFile = argv[0];
  } else {
    for (const c of DEFAULT_CANDIDATES) {
      if (fs.existsSync(c)) { datasetFile = c; break; }
    }
  }

  if (!datasetFile || !fs.existsSync(datasetFile)) {
    console.error("❌  No snapshot dataset found.");
    console.error("    Usage: npx ts-node src/top_tokens.ts [path/to/dataset.jsonl] [--top N]");
    process.exit(1);
  }

  const sizeMb = (fs.statSync(datasetFile).size / 1024 / 1024).toFixed(1);
  console.log(`📖  Scanning: ${datasetFile}  (${sizeMb} MB)`);

  // ── Stream the file ───────────────────────────────────────────────────────
  const rl = readline.createInterface({
    input:     fs.createReadStream(datasetFile),
    crlfDelay: Infinity,
  });

  const tokens = new Map<string, TokenPeak>();
  let totalRows = 0;
  let errorRows = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    totalRows++;
    try {
      const snap = JSON.parse(line);
      const mint      = snap.mint as string;
      if (!mint) continue;

      const mcapUsd   = (snap.current_mcap_usd  ?? 0) as number;
      const mcapSol   = (snap.current_mcap_sol   ?? 0) as number;
      const trigger   = (snap.trigger_type       ?? "")as string;
      const ts        = (snap.trigger_timestamp  ?? 0) as number;
      const graduated = !!(snap.graduated);
      const name      = (snap.info?.name   || snap.name   || "Unknown") as string;
      const symbol    = (snap.info?.symbol || snap.symbol || "???")     as string;
      
      const existing = tokens.get(mint);
      if (!existing) {
        tokens.set(mint, {
          mint, name, symbol,
          peakMcapUsd: mcapUsd,
          peakMcapSol: mcapSol,
          peakTrigger: trigger,
          peakTs:      ts,
          graduated,
          snapshots:   1,
        });
      } else {
        existing.snapshots++;
        // Update name/symbol if we now have real values
        if (existing.name   === "Unknown" && name   !== "Unknown") existing.name   = name;
        if (existing.symbol === "???"     && symbol !== "???")     existing.symbol = symbol;
        if (existing.graduated === false  && graduated)            existing.graduated = true;

        if (mcapUsd > existing.peakMcapUsd) {
          existing.peakMcapUsd = mcapUsd;
          existing.peakMcapSol = mcapSol;
          existing.peakTrigger = trigger;
          existing.peakTs      = ts;
        }
      }
    } catch {
      errorRows++;
    }
  }

  rl.close();

  // ── Sort and display ──────────────────────────────────────────────────────
  const sorted = [...tokens.values()]
    .sort((a, b) => b.peakMcapUsd - a.peakMcapUsd)
    .slice(0, topN);

  const colW = { rank: 5, symbol: 10, name: 20, mcapUsd: 18, mcapSol: 14, trigger: 22, grad: 6, snaps: 6 };
  const totalW = Object.values(colW).reduce((a, b) => a + b, 0) + Object.keys(colW).length;

  console.log("\n" + "=".repeat(totalW));
  console.log(`  🏆  TOP ${topN} TOKENS BY PEAK MARKET CAP`);
  console.log("=".repeat(totalW));
  console.log(
    "#".padEnd(colW.rank) +
    "Symbol".padEnd(colW.symbol) +
    "Name".padEnd(colW.name) +
    "Peak MCAP (USD)".padEnd(colW.mcapUsd) +
    "Peak (SOL)".padEnd(colW.mcapSol) +
    "Highest Trigger".padEnd(colW.trigger) +
    "Grad".padEnd(colW.grad) +
    "Snaps"
  );
  console.log("-".repeat(totalW));

  sorted.forEach((t, i) => {
    const usd  = `$${Math.round(t.peakMcapUsd).toLocaleString()}`;
    const sol  = `${t.peakMcapSol.toFixed(1)} SOL`;
    const grad = t.graduated ? "✅" : "❌";
    console.log(
      `${i + 1}`.padEnd(colW.rank) +
      t.symbol.slice(0, 9).padEnd(colW.symbol) +
      t.name.slice(0, 19).padEnd(colW.name) +
      usd.padEnd(colW.mcapUsd) +
      sol.padEnd(colW.mcapSol) +
      t.peakTrigger.padEnd(colW.trigger) +
      grad.padEnd(colW.grad) +
      `${t.snapshots}`
    );
    console.log(`     mint: ${t.mint}`);
  });

  console.log("=".repeat(totalW));
  console.log(`  Total rows parsed:    ${totalRows.toLocaleString()}`);
  console.log(`  Unique tokens found:  ${tokens.size.toLocaleString()}`);
  if (errorRows > 0) console.log(`  Parse errors:         ${errorRows}`);
  console.log("=".repeat(totalW) + "\n");
}

main().catch(err => {
  console.error("Fatal:", err);
  process.exit(1);
});
