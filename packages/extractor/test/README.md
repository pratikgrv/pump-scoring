# test/ — Single-Token Verification Harness

This folder lets you **isolate and re-run the full pipeline for any one token** across all 23 hourly raw files, then compare its snapshots field-by-field against the main production dataset.  This is the tool to use whenever you want to verify that:

- The right snapshot triggers fired (time_1m, usd_30k, migration, etc.)
- Market cap values are correct (no SOL/USD double-multiplication)
- Bundle detection, holder tracking, and first-70 data are consistent

---

## Files

| File | Purpose |
|---|---|
| `verify_token.ts` | Re-runs the pipeline for ONE mint, writes `test/output/<mint>_snapshots.jsonl` |
| `compare.ts` | Field-by-field diff between test run and main dataset |
| `run_test.ps1` | One-shot PowerShell wrapper (runs both steps) |
| `output/` | Auto-created output directory |

---

## Quick Start

### Option A — PowerShell (recommended, does both steps)

```powershell
# From the project root:
.\test\run_test.ps1 HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump

# With explicit main dataset path:
.\test\run_test.ps1 i8Hf3LQ1KmHXZkDqwpBKG123 `
    -MainDataset "D:\pump-ml-outputs\snapshots_dataset_2026-05-27.jsonl"
```

### Option B — Run each step manually

```powershell
# Step 1: generate isolated snapshots (auto-finds D:\01.jsonl ... D:\23.jsonl)
npx ts-node test/verify_token.ts HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump

# Step 2: compare against main dataset
npx ts-node test/compare.ts HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump `
    D:\pump-ml-outputs\snapshots_dataset_2026-05-27.jsonl
```

### Option C — Point at specific input files

```powershell
npx ts-node test/verify_token.ts HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump `
    D:\01.jsonl D:\02.jsonl D:\03.jsonl
```

---

## Output Files (in `test/output/`)

| File | Description |
|---|---|
| `<mint>_snapshots.jsonl` | Snapshots from the isolated test run |
| `<mint>_raw_events.jsonl` | Every raw event (create/buy/sell/transfer/migrate) seen for this mint |
| `<mint>_diff_report.txt` | Text diff report (copy of what compare.ts printed to console) |

---

## Reading the Diff Report

`compare.ts` prints one of these markers per trigger:

- `✅  trigger_name — EXACT MATCH` — both runs agree on every field
- `❌  trigger_name — N DIFFERENCE(S):` — followed by the specific diffs
- `⚠️  Triggers ONLY in TEST/MAIN` — a trigger fired in one run but not the other

### Diff line format

```
  DIFF  usd_10k.current_mcap_usd: 10482.3 → 10481.9  (delta: -4.000e-1)
  LEN   usd_10k.top_holders[]: 20 → 18
  TYPE  migration.migration_mcap_sol: typeof number → typeof null
```

---

## Adding More Test Tokens

Just run the command with a different mint — each token gets its own set of output files in `test/output/`. There's no limit to how many tokens you can test.

```powershell
# Test token 1
.\test\run_test.ps1 HmqANGiqQdoSxabqzBMGkbmRxR3PaCzes5c2vTvapump

# Test token 2
.\test\run_test.ps1 Dw5pFVA1nkdX2yMqgHYsCXpfkhTHJj9qiFDEn4kR5Kpump
```

---

## How the Verifier Works

`verify_token.ts` uses **the exact same modules** as `src/extractor.ts`:

- `src/tokenState.ts` — `buildInitialTokenState`, `applyTrade`, `applyTransfer`, `applyMigration`
- `src/snapshotEngine.ts` — `evaluateTriggers`, `fireMigrationSnapshot`
- `src/eviction.ts` — `shouldEvict`
- `src/solPrice.ts` — `SolPriceTracker`

The only difference is that events for all other mints are filtered out before they reach these functions.  The SOL price tracker still updates from price-feed events regardless of mint, ensuring the same price is used as in the main run.

---

> **Note**: The test run scans ALL input files from start to finish even though most events are irrelevant. Expect roughly the same wall-clock time as the main extractor for small per-file overhead, but usually faster since there's no snapshot output for thousands of other tokens.
