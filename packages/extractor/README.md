# Event Stream Extractor

Reads archived Pump.fun blockchain event files (JSONL format) and produces a `snapshots_dataset.jsonl` training dataset.

---

## How it works

1. Opens hourly event files (e.g. `D:\replay\2026-05-27\00.jsonl` … `22.jsonl`)
2. Processes every event chronologically:
   - `create` → initialises a new `TokenState` in memory
   - `buy` / `sell` → updates wallet balances, volume, market cap
   - `transfer` → updates wallet balance ledger
   - `migrate` → marks the token as graduated
3. After each qualifying trade, checks if a snapshot trigger is met
4. When a trigger fires, builds a snapshot and writes one JSON line to the output file
5. Evicts dead/old tokens from memory to keep RAM bounded

---

## Running the extractor

```bash
cd packages/extractor
npm install
npm run extract         # auto-discovers D:\replay files
```

Output: `snapshots_dataset.jsonl` in the current directory

---

## Other useful commands

```bash
# Show top 10 tokens by peak market cap
npm run top

# Inspect all snapshots for one specific mint address
npm run inspect -- <mint>

# Verify/replay all events for a specific token
npm run verify -- <mint>
```

---

## Input file discovery

The extractor looks for input files in this order:
1. `D:\replay\` — scans recursively for all `.jsonl` files
2. `D:\01.jsonl`, `D:\02.jsonl`, `D:\03.jsonl` — fallback single-day files

To use a different source, edit `src/extractor.ts` → `discoverInputFiles()`.

---

## Output format

Each line in the output is one snapshot JSON. See `src/types.ts` → `SnapshotData` for the full schema.

Key fields:
- `mint` — token identifier
- `trigger_type` — what caused this snapshot (`time_1m`, `sol_100`, `migration`, etc.)
- `graduated` — whether this token eventually graduated
- `current_mcap_sol` / `current_mcap_usd` — market cap at snapshot moment
- `volume_activity` — buy/sell counts, volumes, unique wallets
- `top_holders` — top 20 holder list
- `first_70_wallets` — first 70 buyer records with bundle detection

---

## Snapshot triggers

| Pre-graduation | Post-graduation |
|---|---|
| `time_1m`, `time_5m`, `time_15m` | `migration` |
| `usd_10k` … `usd_65k` | `usd_post_100k` … `usd_post_5m` |
|  | `time_1h_post` |

Each trigger fires **at most once per token**.
