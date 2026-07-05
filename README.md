# Pump.fun Live Scoring System

A real-time ML scoring pipeline for Pump.fun tokens on Solana. It watches the live event stream, scores every new token at key milestones using trained XGBoost models, and displays graduation probability scores on a live dashboard.

---

## Repository Structure

```
pump-scoring/
├── apps/
│   └── web/                    ← Next.js dashboard (live predictions UI)
├── packages/
│   └── extractor/              ← TypeScript offline event stream extractor
├── services/
│   ├── state_manager/          ← Python: WebSocket listener + feature builder
│   └── inference/              ← Python: FastAPI XGBoost model server
├── ml/
│   ├── models/                 ← Trained XGBoost .json model files
│   ├── notebooks/              ← Google Colab training notebook
│   └── scripts/                ← Canonical Python training scripts
└── docs/                       ← Documentation
```

---

## Quick Start

See **[docs/setup.md](docs/setup.md)** for full step-by-step setup.

### Prerequisites
- Python 3.10+
- Node.js 20+
- pnpm 9+
- PostgreSQL (or Docker)

### Minimal local run (3 terminals)

**Terminal 1 — Inference service:**
```bash
cd services/inference
cp .env.example .env   # edit MODELS_DIR to point at ml/models
pip install -r requirements.txt
py main.py
```

**Terminal 2 — State manager:**
```bash
cd services/state_manager
cp .env.example .env   # edit PUMPAPI_WS_URL, NEXT_API_URL, INGEST_SECRET
pip install -r requirements.txt
py main.py
```

**Terminal 3 — Web dashboard:**
```bash
cd apps/web
pnpm install
pnpm dev
```

Open http://localhost:3000/explore

---

## How the System Works

See **[docs/architecture_and_flow.md](docs/architecture_and_flow.md)** for detailed visual flow diagrams, state machine specifications, and internal data piping.

**In brief:**
1. `state_manager` connects to the PumpAPI WebSocket stream
2. Every token is tracked in memory as a live state object
3. At specific milestones (1 min, 5 min, 50 SOL, 100 SOL, etc.), features are extracted
4. Features are sent to the `inference` service → returns a graduation probability (0–1)
5. The score is POSTed to the Next.js `/api/predictions/ingest` endpoint
6. The `/explore` dashboard shows the scored tokens in real time

---

## Training New Models

1. Run the extractor to generate `snapshots_dataset.jsonl`
2. Upload to Google Drive
3. Open `ml/notebooks/train_all_triggers.ipynb` in Google Colab and run all cells
4. Download the output `pump_fun_model_*.json` files to `ml/models/`
5. Restart the inference service

---

## License

Private / research use.
