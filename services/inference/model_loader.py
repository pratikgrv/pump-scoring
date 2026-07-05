"""
model_loader.py
───────────────
Loads all trigger-specific XGBoost model binaries (.json) from the models directory
at startup and exposes a predict_score(features, trigger) function.

Feature ordering must exactly match the training column order.
"""
from __future__ import annotations

import os
import glob
import logging
import xgboost as xgb
import numpy as np
from dotenv import load_dotenv

load_dotenv()

log = logging.getLogger("model_loader")

# Resolved at import time from .env or environment variable
DEFAULT_MODELS_DIR = os.getenv(
    "MODELS_DIR",
    "C:/Users/MANISH/Desktop/workspace/pump-scoring/ml/models",
)

# Global models directory handle
_models: dict[str, xgb.XGBClassifier] = {}

# The EXACT feature order used during training (must not change)
FEATURE_ORDER = [
    "elapsed_seconds",
    "init_mcap_sol",
    "current_mcap_sol",
    "virtual_sol_in_pool",
    "init_creator_buy_pct",
    "top_1_holder_pct",
    "top_5_holder_pct",
    "top_10_holder_pct",
    "top_20_holder_pct",
    "total_bundled_pct",
    "num_bundled_buyers",
    "bundled_still_holding_pct",
    "non_bundled_still_holding_pct",
    "bundled_transferred_out_pct",
    "first_70_completed",
    "total_buys",
    "total_sells",
    "total_trades",
    "buy_volume_sol",
    "sell_volume_sol",
    "buy_vol_to_sell_vol_ratio",
    "avg_trade_size_sol",
    "unique_wallets_trading",
    "total_transfers",
    "graduated",
    "migration_mcap_sol",
    "top_holders_avg_win_rate",
    "top_holders_total_pnl_sol",
    "num_smart_money_holders",
    "num_toxic_sniper_holders",
    "first_70_avg_win_rate",
    "first_70_total_pnl_sol",
    "num_smart_money_buyers",
    "num_toxic_sniper_buyers",
]


def load_all_models(models_dir: str):
    """
    Scans the models_dir and loads all files matching:
      - pump_fun_model_{trigger}.json -> load as {trigger}
      - pump_fun_model_15m.json -> load as time_15m (legacy/fallback)
    """
    global _models
    _models.clear()

    if not os.path.exists(models_dir):
        log.warning(f"Models directory not found: {models_dir}")
        return

    # Look for all .json files in models_dir
    search_path = os.path.join(models_dir, "*.json")
    model_files = glob.glob(search_path)

    for file_path in model_files:
        base_name = os.path.basename(file_path)
        # Parse trigger name from filename
        # Pattern: pump_fun_model_{trigger}.json
        if base_name.startswith("pump_fun_model_"):
            trigger = base_name[len("pump_fun_model_"):-len(".json")]
            
            # Map legacy filename to trigger name if needed
            if trigger == "15m":
                trigger = "time_15m"

            try:
                model = xgb.XGBClassifier()
                model.load_model(file_path)
                _models[trigger] = model
                log.info(f"Loaded model for trigger: '{trigger}' ({base_name})")
            except Exception as e:
                log.error(f"Failed to load model {base_name}: {e}")

    log.info(f"Successfully loaded {len(_models)} models from {models_dir}. Triggers: {list(_models.keys())}")


def predict_score(features: dict, trigger: str) -> float:
    """
    Convert features dict → numpy row → XGBoost probability using model for target trigger.
    Missing features default to 0.0.
    """
    if not _models:
        raise RuntimeError("No models loaded. Call load_all_models() first.")

    # Select the model based on trigger type (fallback to time_15m if trigger not found)
    model = _models.get(trigger)
    if model is None:
        fallback_trigger = "time_15m"
        model = _models.get(fallback_trigger)
        if model is None:
            # Fall back to any available model
            model = list(_models.values())[0]
            fallback_trigger = list(_models.keys())[0]
        log.warning(f"Model for trigger '{trigger}' not found. Falling back to '{fallback_trigger}' model.")

    row = np.array(
        [float(features.get(f, 0.0)) for f in FEATURE_ORDER],
        dtype=np.float32,
    ).reshape(1, -1)

    proba = model.predict_proba(row)[0][1]   # probability of class 1 (graduated)
    return float(proba)
