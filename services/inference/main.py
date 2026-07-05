"""
main.py  —  Inference Service (Service 2)
──────────────────────────────────────────
FastAPI server that loads the trained XGBoost models and serves predictions.

Endpoint:
  POST /predict
  Body:  { "trigger": "time_5m", "features": { "elapsed_seconds": 300, ... } }
  Returns: { "score": 0.962, "label": "bullish" }
"""
from __future__ import annotations

import os
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from model_loader import load_all_models, predict_score, DEFAULT_MODELS_DIR

log = logging.getLogger("inference")
logging.basicConfig(level=logging.INFO)


# ─── Schemas ───────────────────────────────────────────────────────────────────

class PredictRequest(BaseModel):
    features: dict        # { feature_name: float, ... }
    trigger: str = "time_15m"  # trigger type, defaults to "time_15m"


class PredictResponse(BaseModel):
    score: float    # graduation probability 0.0 – 1.0
    label: str      # "strong_buy" | "watch" | "avoid"


# ─── App Lifecycle ─────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    models_dir = DEFAULT_MODELS_DIR
    load_all_models(models_dir)
    log.info(f"✅  All models loaded from: {models_dir}")
    yield
    log.info("🛑  Inference service shutting down.")


app = FastAPI(
    title="Pump Scoring — Inference Service",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["POST"],
    allow_headers=["*"],
)


# ─── Routes ────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok"}


@app.post("/predict", response_model=PredictResponse)
async def predict(req: PredictRequest):
    try:
        score = predict_score(req.features, req.trigger)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

    if score >= 0.90:
        label = "strong_buy"
    elif score >= 0.70:
        label = "watch"
    else:
        label = "avoid"

    return PredictResponse(score=score, label=label)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8001, reload=False)
