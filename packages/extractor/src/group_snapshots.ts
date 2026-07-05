/**
 * ============================================================================
 * group_snapshots.ts
 * ============================================================================
 * Scans a processed snapshot dataset (.jsonl), groups all snapshots of each
 * token together by their mint address, and writes the grouped output.
 *
 * Usage:
 *   npx ts-node src/group_snapshots.ts                             # default (JSON array output)
 *   npx ts-node src/group_snapshots.ts --format jsonl               # JSON lines output (RAM friendly)
 *   npx ts-node src/group_snapshots.ts <input.jsonl> --out <output>  # explicit paths
 *   npx ts-node src/group_snapshots.ts --sort snaps                # sort by snapshot count
 *   npx ts-node src/group_snapshots.ts --sort time                 # sort by creation time
 * ============================================================================
 */

import * as fs       from "fs";
import * as path     from "path";
import * as readline from "readline";
import { SnapshotData } from "./types";

// ─── CONFIG & DEFAULTS ───────────────────────────────────────────────────────

const DEFAULT_INPUTS = [
  path.join(__dirname, "..", "snapshots_dataset.jsonl"),
  "D:\\pump-ml-outputs\\snapshots_dataset_2026-05-27.jsonl",
];

const DEFAULT_OUTPUT_JSON  = path.join(__dirname, "..", "snapshots_grouped.json");
const DEFAULT_OUTPUT_JSONL = path.join(__dirname, "..", "snapshots_grouped.jsonl");

interface GroupedToken {
  mint:              string;
  name:              string;
  symbol:            string;
  peakMcapUsd:       number;
  graduated:         boolean;
  creationTimestamp: number;
  snapshots:         SnapshotData[];
}

function printHelp(): void {
  console.log(`
🔍  PUMP-ML SNAPSHOT GROUPER
================================================================================
Groups individual snapshot rows by token mint address into a single structured output.

Usage:
  npx ts-node src/group_snapshots.ts [input_path] [options]

Options:
  --out <path>         Path to write the grouped output (default: snapshots_grouped.json)
  --format <json|jsonl> Output format:
                        - json: A single JSON array containing all grouped tokens (default)
                        - jsonl: Newline-delimited JSON objects (one token per line)
  --sort <type>        Sort the output list by:
                        - mcap:  Peak USD market cap descending (default)
                        - snaps: Number of snapshots descending
                        - time:  Creation timestamp ascending
                        - none:  Natural discovery order
  --help, -h           Show this help message
`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  if (argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    process.exit(0);
  }

  // ─── PARSE ARGUMENTS ───────────────────────────────────────────────────────
  
  // Format option
  let format: "json" | "jsonl" = "json";
  const formatIdx = argv.indexOf("--format");
  if (formatIdx !== -1 && argv[formatIdx + 1]) {
    const val = argv[formatIdx + 1].toLowerCase();
    if (val === "jsonl" || val === "json") {
      format = val as "json" | "jsonl";
    } else {
      console.warn(`⚠️  Unknown format '${val}', falling back to 'json'`);
    }
    argv.splice(formatIdx, 2);
  }

  // Sort option
  let sortBy: "mcap" | "snaps" | "time" | "none" = "mcap";
  const sortIdx = argv.indexOf("--sort");
  if (sortIdx !== -1 && argv[sortIdx + 1]) {
    const val = argv[sortIdx + 1].toLowerCase();
    if (["mcap", "snaps", "time", "none"].includes(val)) {
      sortBy = val as "mcap" | "snaps" | "time" | "none";
    } else {
      console.warn(`⚠️  Unknown sort option '${val}', falling back to 'mcap'`);
    }
    argv.splice(sortIdx, 2);
  }

  // Explicit output path
  let outputPath = "";
  const outIdx = argv.indexOf("--out");
  if (outIdx !== -1 && argv[outIdx + 1]) {
    outputPath = argv[outIdx + 1];
    argv.splice(outIdx, 2);
  }

  // Explicit input path
  let inputPath = "";
  if (argv.length > 0 && !argv[0].startsWith("-")) {
    inputPath = argv[0];
  } else {
    for (const c of DEFAULT_INPUTS) {
      if (fs.existsSync(c)) {
        inputPath = c;
        break;
      }
    }
  }

  // Validation
  if (!inputPath || !fs.existsSync(inputPath)) {
    console.error("❌  Error: No input snapshot dataset found.");
    console.error("    Please run the extractor first to generate snapshots_dataset.jsonl,");
    console.error("    or pass the file path explicitly: npx ts-node src/group_snapshots.ts <path>");
    process.exit(1);
  }

  if (!outputPath) {
    outputPath = format === "json" ? DEFAULT_OUTPUT_JSON : DEFAULT_OUTPUT_JSONL;
  }

  const inputSizeMb = (fs.statSync(inputPath).size / 1024 / 1024).toFixed(1);
  console.log(`📖  Reading Snapshot Dataset: ${path.basename(inputPath)} (${inputSizeMb} MB)`);

  // ─── STREAM AND GROUP ──────────────────────────────────────────────────────
  const rl = readline.createInterface({
    input:     fs.createReadStream(inputPath),
    crlfDelay: Infinity,
  });

  const tokens = new Map<string, GroupedToken>();
  let totalRows = 0;
  let errorRows = 0;

  for await (const line of rl) {
    if (!line.trim()) continue;
    totalRows++;

    try {
      const snap = JSON.parse(line) as SnapshotData;
      const mint = snap.mint;
      if (!mint) continue;

      const mcapUsd = snap.current_mcap_usd ?? 0;
      const graduated = !!snap.graduated;
      const name = snap.info?.name || "Unknown";
      const symbol = snap.info?.symbol || "???";
      const ts = snap.creation_timestamp || snap.trigger_timestamp || 0;

      const existing = tokens.get(mint);
      if (!existing) {
        tokens.set(mint, {
          mint,
          name,
          symbol,
          peakMcapUsd: mcapUsd,
          graduated,
          creationTimestamp: ts,
          snapshots: [snap],
        });
      } else {
        existing.snapshots.push(snap);
        if (mcapUsd > existing.peakMcapUsd) {
          existing.peakMcapUsd = mcapUsd;
        }
        if (graduated) {
          existing.graduated = true;
        }
        if (ts && (!existing.creationTimestamp || ts < existing.creationTimestamp)) {
          existing.creationTimestamp = ts;
        }
      }
    } catch {
      errorRows++;
    }

    if (totalRows % 50000 === 0) {
      console.log(`⏳  Parsed ${totalRows.toLocaleString()} snapshot rows... (${tokens.size.toLocaleString()} unique tokens)`);
    }
  }

  rl.close();

  console.log(`✅  Scan complete! Loaded ${totalRows.toLocaleString()} snapshots from ${tokens.size.toLocaleString()} unique tokens.`);
  if (errorRows > 0) {
    console.warn(`⚠️  Skipped ${errorRows} corrupted/malformed rows.`);
  }

  // ─── SORTING ───────────────────────────────────────────────────────────────
  let groupedList = [...tokens.values()];

  if (sortBy === "mcap") {
    groupedList.sort((a, b) => b.peakMcapUsd - a.peakMcapUsd);
  } else if (sortBy === "snaps") {
    groupedList.sort((a, b) => b.snapshots.length - a.snapshots.length);
  } else if (sortBy === "time") {
    groupedList.sort((a, b) => a.creationTimestamp - b.creationTimestamp);
  }

  // ─── DISPLAY SUMMARY TABLE ─────────────────────────────────────────────────
  const limit = 10;
  const colW = { rank: 5, symbol: 10, name: 20, snaps: 8, peakMcap: 18, grad: 6, mint: 45 };
  const tableWidth = Object.values(colW).reduce((a, b) => a + b, 0) + Object.keys(colW).length;

  console.log("\n" + "=".repeat(tableWidth));
  console.log(`  🏆  TOP ${limit} GROUPED TOKENS (Sorted by Peak USD Mcap)`);
  console.log("=".repeat(tableWidth));
  console.log(
    "#".padEnd(colW.rank) +
    "Symbol".padEnd(colW.symbol) +
    "Name".padEnd(colW.name) +
    "Snaps".padEnd(colW.snaps) +
    "Peak MCAP (USD)".padEnd(colW.peakMcap) +
    "Grad".padEnd(colW.grad) +
    "Mint Address"
  );
  console.log("-".repeat(tableWidth));

  // Visualise the top items (always showing peak mcap sorting for the printed dashboard)
  const displayList = [...groupedList]
    .sort((a, b) => b.peakMcapUsd - a.peakMcapUsd)
    .slice(0, limit);

  displayList.forEach((t, i) => {
    const usd = `$${Math.round(t.peakMcapUsd).toLocaleString()}`;
    const grad = t.graduated ? "✅" : "❌";
    console.log(
      `${i + 1}`.padEnd(colW.rank) +
      t.symbol.slice(0, 9).padEnd(colW.symbol) +
      t.name.slice(0, 19).padEnd(colW.name) +
      `${t.snapshots.length}`.padEnd(colW.snaps) +
      usd.padEnd(colW.peakMcap) +
      grad.padEnd(colW.grad) +
      t.mint
    );
  });
  console.log("=".repeat(tableWidth) + "\n");

  // ─── WRITE OUTPUT ──────────────────────────────────────────────────────────
  console.log(`💾  Writing grouped dataset to: ${outputPath}  (Format: ${format.toUpperCase()}, Sort: ${sortBy.toUpperCase()})`);

  if (format === "json") {
    // Write as one massive JSON array of grouped tokens
    // We clean up fields to save space/RAM if needed, or output full objects.
    // Let's output clean object format containing: { mint, name, symbol, peakMcapUsd, graduated, snapshots }
    const outData = groupedList.map(t => ({
      mint: t.mint,
      name: t.name,
      symbol: t.symbol,
      peakMcapUsd: t.peakMcapUsd,
      graduated: t.graduated,
      creationTimestamp: t.creationTimestamp,
      snapshots: t.snapshots,
    }));
    fs.writeFileSync(outputPath, JSON.stringify(outData, null, 2), "utf8");
  } else {
    // Write as JSONL: each line is a JSON object of one token
    const writeStream = fs.createWriteStream(outputPath, "utf8");
    for (const t of groupedList) {
      const lineData = {
        mint: t.mint,
        name: t.name,
        symbol: t.symbol,
        peakMcapUsd: t.peakMcapUsd,
        graduated: t.graduated,
        creationTimestamp: t.creationTimestamp,
        snapshots: t.snapshots,
      };
      writeStream.write(JSON.stringify(lineData) + "\n");
    }
    await new Promise<void>((resolve, reject) => {
      writeStream.end((err: any) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  const outputSizeMb = (fs.statSync(outputPath).size / 1024 / 1024).toFixed(1);
  console.log(`🎉  Success! Grouped file saved successfully (${outputSizeMb} MB).`);
}

main().catch(err => {
  console.error("❌  Fatal error during grouping:", err);
  process.exit(1);
});
