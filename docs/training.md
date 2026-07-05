# ML Training Guide

## Overview

The ML system trains **one XGBoost classifier per trigger type** (e.g., `time_1m`, `sol_100`, `migration`).

Each model is trained on historical snapshots from that specific milestone — so the `time_5m` model only sees data from the "5-minute" snapshot of each token, and learns what patterns at 5 minutes predict graduation.

---

## Step 1 — Generate the Training Dataset

Run the TypeScript extractor against archived Pump.fun event data:

```bash
cd packages/extractor
npm install
npm run extract
```

This reads from `D:\replay\` (or configures via `src/extractor.ts`) and writes `snapshots_dataset.jsonl` to the project root.

**Expected output:**
- ~100,000–200,000 snapshot lines
- ~1–3 GB file size for a full day of data

---

## Step 2 — Upload to Google Drive

Upload `snapshots_dataset.jsonl` to your Google Drive at:
```
My Drive/pump-ml/snapshots_dataset.jsonl
```

(You can change this path in cell 3 of the notebook.)

---

## Step 3 — Open the Colab Notebook

Open `ml/notebooks/train_all_triggers.ipynb` in Google Colab.

You can do this by:
1. Going to [colab.research.google.com](https://colab.research.google.com)
2. File → Open notebook → Google Drive → find the notebook

Or upload it directly from your local machine.

**Recommended runtime:** CPU or T4 GPU (training is CPU-bound, GPU doesn't help much here)

---

## Step 4 — Run All Cells

Run the cells in order:

| Cell | What it does |
|---|---|
| Mount Drive | Gives Colab access to your Google Drive |
| Install deps | Verifies xgboost, scikit-learn are installed |
| Configuration | Set dataset path + model output directory |
| Feature schema | Defines the 34 features and all trigger configs |
| Helper functions | Parses snapshot JSON into feature vectors |
| Pass 1 — Labels | Scans entire dataset to determine final graduation outcome per token |
| Pass 2 — Features | Extracts feature vectors and groups them by trigger |
| Train models | Trains one XGBoost model per trigger, saves `.json` to Drive |
| Verify | Lists all saved model files with sizes |

**Expected training time:** 10–30 minutes depending on dataset size and Colab tier.

---

## Step 5 — Download Models to Local

After training, download the model files from Google Drive:
```
My Drive/pump-ml/models/pump_fun_model_*.json
```

Copy them to:
```
pump-scoring/ml/models/
```

---

## Step 6 — Restart Inference Service

The inference service auto-loads all `.json` files in `MODELS_DIR` at startup:

```bash
cd services/inference
py main.py
```

Check the startup logs — you should see each model loaded:
```
Loaded model for trigger: 'time_1m' (pump_fun_model_time_1m.json)
Loaded model for trigger: 'time_5m' (pump_fun_model_time_5m.json)
...
Successfully loaded 13 models
```

---

## Model Naming Convention

| File name | Trigger name | When it fires |
|---|---|---|
| `pump_fun_model_time_1m.json` | `time_1m` | 1 minute after token creation |
| `pump_fun_model_time_5m.json` | `time_5m` | 5 minutes after creation |
| `pump_fun_model_time_15m.json` | `time_15m` | 15 minutes after creation |
| `pump_fun_model_sol_50.json` | `sol_50` | Market cap reaches 50 SOL |
| `pump_fun_model_sol_100.json` | `sol_100` | Market cap reaches 100 SOL |
| `pump_fun_model_migration.json` | `migration` | Token graduates to PumpSwap |
| ... | ... | ... |

---

## Re-training

To retrain with new data:
1. Run the extractor again on new event data
2. Upload the new `snapshots_dataset.jsonl` to Drive (replace the old one)
3. Re-run all Colab notebook cells
4. Download and replace the model files
5. Restart inference service

Old model files in `ml/models/` are automatically overwritten.

---

## Understanding the 34 Features

See the feature breakdown in any token's detail page (`/token/[mint]`) for a visual explanation of what each feature means and why it matters.

The features are grouped into five categories:
1. **Time & Market Context** — how old the token is, initial and current market cap
2. **Holder Concentration** — how much supply is concentrated in top wallets
3. **Bundle / Early Buyers** — coordinated sniper activity in the first 70 buyers
4. **Trading Activity** — buy/sell volumes, ratios, trade counts
5. **Wallet Reputation** — historical win rates and PNL of current holders
