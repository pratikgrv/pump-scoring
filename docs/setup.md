# Local Setup Guide

## Prerequisites

| Tool | Version | Purpose |
|---|---|---|
| Python | 3.10+ | State manager + inference service |
| Node.js | 20+ | Web dashboard |
| pnpm | 9+ | JavaScript package manager |
| PostgreSQL | 15+ | Prediction storage for the dashboard |

You can run PostgreSQL locally or via Docker (see below).

---

## 1. Clone the repository

```bash
git clone <your-repo-url> pump-scoring
cd pump-scoring
```

---

## 2. Start PostgreSQL

**Option A — Docker (easiest):**
```bash
docker-compose up postgres -d
```
This starts PostgreSQL on port 5432 with user/password `postgres` and database `pumpscoring`.

**Option B — Local PostgreSQL:**
Create a database called `pumpscoring` and note your connection string.

---

## 3. Set up the web dashboard

```bash
cd apps/web
```

Create your `.env` file. The minimum required variables are:
```
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/pumpscoring
BETTER_AUTH_SECRET=<any-long-random-string>
INGEST_SECRET=<shared-secret-between-web-and-state-manager>
OPENROUTER_API_KEY=<your-openrouter-key-for-the-AI-chat>
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

Then run:
```bash
pnpm install
pnpm exec drizzle-kit push   # creates the DB tables
pnpm dev                     # starts the dashboard on http://localhost:3000
```

Open http://localhost:3000/explore — you should see the explore page (empty until the state manager runs).

---

## 4. Set up the inference service

The inference service loads the trained XGBoost models and serves predictions over HTTP.

```bash
cd services/inference
cp .env.example .env
```

Edit `.env`:
```
MODELS_DIR=C:/Users/MANISH/Desktop/workspace/pump-scoring/ml/models
```
(Use forward slashes even on Windows. Point it at wherever your `.json` model files are.)

Install dependencies and run:
```bash
pip install -r requirements.txt
py main.py
```

Verify it started:
```
GET http://localhost:8001/health
```
Should return `{"status":"ok"}`.

---

## 5. Set up the state manager

The state manager connects to the PumpAPI WebSocket and drives the entire pipeline.

```bash
cd services/state_manager
cp .env.example .env
```

Edit `.env`:
```
PUMPAPI_WS_URL=wss://stream.pumpapi.io/
NEXT_API_URL=http://localhost:3000/api/predictions/ingest
INGEST_SECRET=<same-secret-as-in-web-.env>
INFERENCE_URL=http://localhost:8001/predict
SQLITE_DB_PATH=wallet_profiles.db
```

Install and run:
```bash
pip install -r requirements.txt
py main.py
```

If everything is connected, you should see log lines like:
```
✅ [time_5m] DOGE score=0.823 mcap=47.3 SOL
```

And the explore page at http://localhost:3000/explore will start populating.

---

## 6. Run via Docker (all services)

Make sure to have a `.env` file at the repo root with:
```
PUMPAPI_WS_URL=wss://stream.pumpapi.io/
NEXT_API_URL=http://host.docker.internal:3000/api/predictions/ingest
INGEST_SECRET=<your-secret>
```

Then:
```bash
docker-compose up --build
```

> **Note:** The Next.js app is not containerized — run it locally with `pnpm dev` and set `NEXT_API_URL` to use `host.docker.internal` so Docker containers can reach it.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `ModuleNotFoundError: No module named 'xgboost'` | Run `pip install xgboost` in the service's directory |
| `wallet_profiles.db: Access is denied` | Make sure `SQLITE_DB_PATH` in `.env` is a relative path (`wallet_profiles.db`) not an absolute Unix path |
| Inference returns 500 | Check that `MODELS_DIR` points to a directory with `.json` model files |
| Explore page empty | Check that state manager is running and connected — look for log output |
| `drizzle-kit push` fails | Verify `DATABASE_URL` in `apps/web/.env` is correct and PostgreSQL is running |
