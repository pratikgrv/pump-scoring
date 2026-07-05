#!/usr/bin/env python3
"""
train_all_triggers.py
================================================================================
Trains separate XGBoost classifier models for each snapshot trigger type
(e.g., time_1m, time_5m, time_15m, sol_50, sol_100, migration, time_1h_post, etc.)
from a unified snapshots_dataset.jsonl file.

Designed to run in Google Colab (high RAM/CPU, pre-installed ML libs) and output
model binaries to Google Drive (which syncs back to workspace/ml/models/).
================================================================================
"""

import os
import sys
import json
import time
from collections import defaultdict
import numpy as np
import pandas as pd

# Check imports
try:
    import xgboost as xgb
    from sklearn.model_selection import train_test_split
    from sklearn.metrics import roc_auc_score, precision_score, recall_score
except ImportError:
    print("❌ Error: Missing machine learning libraries (xgboost, scikit-learn).")
    print("Please install them or run this script in Google Colab.")
    sys.exit(1)

# ─── FEATURE CONFIGURATION ────────────────────────────────────────────────────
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

# Configure mapping for all 19 target triggers
TRIGGERS_CONFIG = {
    # Time-based triggers (pre-migration)
    "time_1m": {"type": "trigger_type", "val": "time_1m"},
    "time_5m": {"type": "trigger_type", "val": "time_5m"},
    "time_15m": {"type": "trigger_type", "val": "time_15m"},

    # SOL mcap milestones (pre-migration)
    "sol_50": {"type": "mcap_sol_range", "min": 40.0, "max": 75.0, "graduated": False},
    "sol_100": {"type": "mcap_sol_range", "min": 75.0, "max": 125.0, "graduated": False},
    "sol_150": {"type": "mcap_sol_range", "min": 125.0, "max": 175.0, "graduated": False},
    "sol_200": {"type": "mcap_sol_range", "min": 175.0, "max": 225.0, "graduated": False},
    "sol_250": {"type": "mcap_sol_range", "min": 225.0, "max": 275.0, "graduated": False},
    "sol_300": {"type": "mcap_sol_range", "min": 275.0, "max": 325.0, "graduated": False},
    "sol_350": {"type": "mcap_sol_range", "min": 325.0, "max": 375.0, "graduated": False},
    "sol_400": {"type": "mcap_sol_range", "min": 375.0, "max": 450.0, "graduated": False},

    # Migration trigger (exactly at graduation)
    "migration": {"type": "trigger_type", "val": "migration"},

    # SOL mcap milestones (post-migration)
    "sol_post_500": {"type": "mcap_sol_range", "min": 450.0, "max": 750.0, "graduated": True},
    "sol_post_1000": {"type": "mcap_sol_range", "min": 750.0, "max": 1500.0, "graduated": True},
    "sol_post_2500": {"type": "mcap_sol_range", "min": 1500.0, "max": 3500.0, "graduated": True},
    "sol_post_5000": {"type": "mcap_sol_range", "min": 3500.0, "max": 7500.0, "graduated": True},
    "sol_post_10000": {"type": "mcap_sol_range", "min": 7500.0, "max": 15000.0, "graduated": True},
    "sol_post_25000": {"type": "mcap_sol_range", "min": 15000.0, "max": 50000.0, "graduated": True},

    # Time-based trigger (post-migration)
    "time_1h_post": {"type": "trigger_type", "val": "time_1h_post"},
}

def safe_number(val, default=0.0):
    if val is None:
        return default
    try:
        return float(val)
    except (ValueError, TypeError):
        return default

def extract_features_vector(snap):
    """Parses a snapshot dict into the exact ordered float feature vector."""
    vol = snap.get("volume_activity", {})
    top_holders = snap.get("top_holders", [])
    top_holders = sorted(top_holders, key=lambda x: x.get("rank", 99))
    first_70_wallets = snap.get("first_70_wallets", [])

    # Compute top holders coverage
    top_1_holder_pct = float(top_holders[0]["pct_held"]) if len(top_holders) > 0 else 0.0
    top_5_holder_pct = float(sum(h["pct_held"] for h in top_holders[:5])) if len(top_holders) >= 5 else (float(sum(h["pct_held"] for h in top_holders)) if top_holders else 0.0)
    top_10_holder_pct = float(sum(h["pct_held"] for h in top_holders[:10])) if len(top_holders) >= 10 else (float(sum(h["pct_held"] for h in top_holders)) if top_holders else 0.0)
    top_20_holder_pct = float(sum(h["pct_held"] for h in top_holders[:20])) if len(top_holders) >= 20 else (float(sum(h["pct_held"] for h in top_holders)) if top_holders else 0.0)

    # Volume activity
    total_buys = float(vol.get("total_buys", 0.0))
    total_sells = float(vol.get("total_sells", 0.0))
    buy_volume_sol = float(vol.get("buy_volume_sol", 0.0))
    sell_volume_sol = float(vol.get("sell_volume_sol", 0.0))

    features = [
        float(snap.get("elapsed_seconds", 0.0)),
        float(snap.get("init_mcap_sol", 0.0)),
        float(snap.get("current_mcap_sol", 0.0)),
        float(snap.get("virtual_sol_in_pool", 0.0)),
        float(snap.get("init_creator_buy_pct", 0.0)),
        top_1_holder_pct,
        top_5_holder_pct,
        top_10_holder_pct,
        top_20_holder_pct,
        float(snap.get("total_bundled_pct", 0.0)),
        float(sum(1 for w in first_70_wallets if w.get("bundled"))),
        float(snap.get("bundled_still_holding_pct", 0.0)),
        float(snap.get("non_bundled_still_holding_pct", 0.0)),
        float(snap.get("bundled_transferred_out_pct", 0.0)),
        float(1.0 if snap.get("first_70_completed") else 0.0),
        total_buys,
        total_sells,
        total_buys + total_sells,
        buy_volume_sol,
        sell_volume_sol,
        float(buy_volume_sol / (sell_volume_sol + 1e-6)),
        float(vol.get("avg_trade_size_sol", 0.0)),
        float(vol.get("unique_wallets", 0.0)),
        float(vol.get("total_transfers", 0.0)),
        float(1.0 if snap.get("graduated") else 0.0),
        float(snap.get("migration_mcap_sol") or 0.0),
        float(snap.get("top_holders_avg_win_rate", 0.0)),
        float(snap.get("top_holders_total_pnl_sol", 0.0)),
        float(snap.get("num_smart_money_holders", 0.0)),
        float(snap.get("num_toxic_sniper_holders", 0.0)),
        float(snap.get("first_70_avg_win_rate", 0.0)),
        float(snap.get("first_70_total_pnl_sol", 0.0)),
        float(snap.get("num_smart_money_buyers", 0.0)),
        float(snap.get("num_toxic_sniper_buyers", 0.0)),
    ]
    return features

def main():
    # ─── PATH RESOLUTION ──────────────────────────────────────────────────────
    if os.path.exists("/content"):
        # Google Colab Paths
        dataset_path = "/content/drive/MyDrive/pump-ml/snapshots_dataset.jsonl"
        models_out_dir = "/content/drive/MyDrive/pump-ml/models"
    else:
        # Local paths for testing/development
        dataset_path = r"G:\My Drive\pump-ml\snapshots_dataset.jsonl"
        if not os.path.exists(dataset_path):
            dataset_path = "snapshots_dataset.jsonl"
        models_out_dir = r"C:\Users\MANISH\Desktop\workspace\pump-scoring\ml\models"

    os.makedirs(models_out_dir, exist_ok=True)

    if not os.path.exists(dataset_path):
        print(f"❌ Error: Dataset file '{dataset_path}' not found.")
        sys.exit(1)

    print(f"📖  Step 1: Parsing tokens to construct final labels from: {dataset_path}")
    token_labels = {}
    total_lines = 0

    # Pass 1: Chronological outcome determination
    with open(dataset_path, "r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            try:
                snap = json.loads(line)
                mint = snap.get("mint")
                if not mint:
                    continue
                
                graduated = snap.get("graduated") is True or snap.get("trigger_type") == "migration"
                current_mcap = safe_number(snap.get("current_mcap_usd"))
                mig_mcap = safe_number(snap.get("migration_mcap_usd"))
                peak_mcap = max(current_mcap, mig_mcap)
                
                if mint not in token_labels:
                    token_labels[mint] = {"graduated": graduated, "peak_mcap": peak_mcap}
                else:
                    if graduated:
                        token_labels[mint]["graduated"] = True
                    if peak_mcap > token_labels[mint]["peak_mcap"]:
                        token_labels[mint]["peak_mcap"] = peak_mcap
            except Exception:
                pass
            total_lines += 1
            if total_lines % 500000 == 0:
                print(f"  Processed {total_lines:,} lines... ({len(token_labels):,} unique tokens)")

    print(f"✅ Pass 1 Complete! Found {len(token_labels):,} unique tokens.")

    # ─── PASS 2: GROUP SNAPSHOTS BY TARGET MODEL ──────────────────────────────
    print("\n📖  Step 2: Extracting features and grouping by target trigger...")
    
    # Store features and labels per trigger
    # key: trigger_name -> value: {"X": [], "y": [], "mints": set()}
    trigger_datasets = defaultdict(lambda: {"X": [], "y": [], "mints": set()})
    processed_lines = 0

    with open(dataset_path, "r", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            processed_lines += 1
            try:
                snap = json.loads(line)
                mint = snap.get("mint")
                if not mint or mint not in token_labels:
                    continue

                # Get final label (does it eventually graduate?)
                label = 1 if token_labels[mint]["graduated"] else 0

                # Extract feature values
                features = extract_features_vector(snap)
                
                # Check which triggers this snapshot satisfies
                trigger_type = snap.get("trigger_type")
                current_mcap_sol = safe_number(snap.get("current_mcap_sol"))
                graduated_now = snap.get("graduated") is True

                for trig_name, cfg in TRIGGERS_CONFIG.items():
                    # Deduplicate tokens per trigger (keeps first instance only)
                    if mint in trigger_datasets[trig_name]["mints"]:
                        continue

                    matched = False
                    if cfg["type"] == "trigger_type":
                        # Match by explicit snapshot trigger
                        if trigger_type == cfg["val"]:
                            matched = True
                    elif cfg["type"] == "mcap_sol_range":
                        # Match by current market cap in SOL
                        if cfg["graduated"] == graduated_now:
                            if cfg["min"] <= current_mcap_sol < cfg["max"]:
                                matched = True

                    if matched:
                        trigger_datasets[trig_name]["X"].append(features)
                        trigger_datasets[trig_name]["y"].append(label)
                        trigger_datasets[trig_name]["mints"].add(mint)

            except Exception:
                pass

            if processed_lines % 500000 == 0:
                print(f"  Processed {processed_lines:,} lines...")

    # ─── STEP 3: TRAIN SEPARATE MODELS ──────────────────────────────────────────
    print("\n🚀  Step 3: Training XGBoost Classifier per trigger...")
    summary = []

    for trig_name in sorted(TRIGGERS_CONFIG.keys()):
        data = trigger_datasets[trig_name]
        X = np.array(data["X"])
        y = np.array(data["y"])
        
        num_samples = len(y)
        num_pos = int(np.sum(y))
        
        print(f"\n────────────────── Trigger: {trig_name} ──────────────────")
        print(f"📊 Samples: {num_samples:,} | Graduated (Class 1): {num_pos:,} ({num_pos/max(1, num_samples):.2%})")

        # Validation checks
        if num_samples < 200:
            print(f"⚠️ Skipped: Too few samples ({num_samples}) to train a stable model.")
            continue
        if num_pos < 5:
            print(f"⚠️ Skipped: Too few positive samples ({num_pos}) in dataset.")
            continue

        # Check if target variable contains both classes (needed for classification)
        unique_classes = np.unique(y)
        if len(unique_classes) <= 1:
            print(f"⚠️ Skipped: Target variable contains only one class {list(unique_classes)}. Cannot train classifier.")
            continue

        try:
            # Stratified Train-Test Split (80/20)
            X_train, X_test, y_train, y_test = train_test_split(
                X, y, test_size=0.2, random_state=42, stratify=y
            )

            # Scale pos weight for class imbalance
            scale_pos_weight = (len(y_train) - np.sum(y_train)) / np.sum(y_train)

            # Initialize XGBoost Classifier
            model = xgb.XGBClassifier(
                n_estimators=300,
                max_depth=5,
                learning_rate=0.05,
                scale_pos_weight=scale_pos_weight,
                subsample=0.8,
                colsample_bytree=0.8,
                random_state=42,
                eval_metric="auc",
                early_stopping_rounds=20
            )

            # Fit model
            model.fit(
                X_train, y_train,
                eval_set=[(X_test, y_test)],
                verbose=False
            )

            # Evaluate performance on test set
            y_pred = model.predict(X_test)
            y_pred_proba = model.predict_proba(X_test)[:, 1]

            test_auc = roc_auc_score(y_test, y_pred_proba)
            test_prec = precision_score(y_test, y_pred, zero_division=0)
            test_rec = recall_score(y_test, y_pred, zero_division=0)

            print(f"📈 Test Set ROC-AUC : {test_auc:.4f}")
            print(f"🎯 Test Precision   : {test_prec:.2%}")
            print(f"🎯 Test Recall      : {test_rec:.2%}")

            # Save model file
            out_path = os.path.join(models_out_dir, f"pump_fun_model_{trig_name}.json")
            model.save_model(out_path)
            print(f"💾 Model saved to: {out_path}")

            summary.append({
                "trigger": trig_name,
                "samples": num_samples,
                "graduated": num_pos,
                "auc": test_auc,
                "precision": test_prec,
                "recall": test_rec
            })
        except Exception as e:
            print(f"❌ Failed to train model for {trig_name}: {e}")

    # Output Summary Table
    print("\n================== TRAINING SUMMARY ==================")
    print(f"{'Trigger':<16} | {'Samples':<8} | {'Grads':<6} | {'ROC-AUC':<8} | {'Precision':<10} | {'Recall':<8}")
    print("-" * 65)
    for s in summary:
        print(f"{s['trigger']:<16} | {s['samples']:<8,} | {s['graduated']:<6,} | {s['auc']:<8.4f} | {s['precision']:<10.2%} | {s['recall']:<8.2%}")
    print("======================================================")

if __name__ == "__main__":
    main()
