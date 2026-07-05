"""
config.py
─────────
Loads all environment variables for the state_manager service.
"""
import os
from dotenv import load_dotenv

load_dotenv()

# PumpAPI WebSocket endpoint
PUMPAPI_WS_URL: str = os.getenv("PUMPAPI_WS_URL", "wss://stream.pumpapi.io/")

# Next.js ingest API route
NEXT_API_URL: str = os.getenv("NEXT_API_URL", "http://localhost:3000/api/predictions/ingest")
INGEST_SECRET: str = os.getenv("INGEST_SECRET", "")

# FastAPI inference service
INFERENCE_URL: str = os.getenv("INFERENCE_URL", "http://localhost:8001/predict")

# Local SQLite wallet performance database
SQLITE_DB_PATH: str = os.getenv("SQLITE_DB_PATH", "wallet_profiles.db")

# Pump.fun constants
TOTAL_SUPPLY: int = 1_000_000_000
SOL_QUOTE_MINT: str = "So11111111111111111111111111111111111111112"
SOL_USDC_POOL_ID: str = "Gf7sXMoP8iRw4iiXmJ1nq4vxcRycbGXy5RL8a8LnTd3v"

# Trigger thresholds (SOL market cap)
PRE_MIGRATION_SOL_TRIGGERS: list[int] = [50, 100, 150, 200, 250, 300, 350, 400]
POST_MIGRATION_SOL_TRIGGERS: list[int] = [500, 1000, 2500, 5000, 10000, 25000]

# Trigger thresholds (time since creation, in seconds)
PRE_MIGRATION_TIME_TRIGGERS_SECONDS: list[int] = [60, 300, 900]   # 1m, 5m, 15m
POST_MIGRATION_TIME_TRIGGER_SECONDS: int = 3_600                   # 1h

# Trade filtering
MIN_TRADE_SOL: float = 0.005
BUNDLE_WINDOW_MS: int = 3

# Eviction rules
EVICT_MAX_AGE_HOURS: int = 12
EVICT_INACTIVITY_SECONDS: int = 3_600
EVICT_MIN_HOURLY_SOL: float = 1.0

# Reconnect settings
WS_RECONNECT_DELAY_SECONDS: float = 3.0
WS_MAX_RECONNECT_DELAY_SECONDS: float = 60.0
