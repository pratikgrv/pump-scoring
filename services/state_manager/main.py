"""
main.py  —  State Manager Service
──────────────────────────────────
Entry point for Service 1.

Responsibilities:
  1. Connect to PumpAPI WebSocket (wss://stream.pumpapi.io/) with auto-reconnect
  2. Parse every event and route to: on_create / on_trade / on_transfer / on_migrate
  3. Track active tokens in RAM (active_tokens dict)
  4. Evaluate snapshot triggers after every qualified trade
  5. On trigger hit → build features → call inference → publish to Next.js
  6. Evict dead tokens from RAM to keep memory bounded
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
from typing import Optional

import websockets
from websockets.exceptions import ConnectionClosedError, ConnectionClosedOK

import config
from token_state import TokenState
from wallet_db import WalletDB
from sol_price import SolPriceTracker
from feature_builder import build_features
import inference_client
import publisher

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s — %(message)s",
)
log = logging.getLogger("state_manager")


# ─── Trigger Names ─────────────────────────────────────────────────────────────

def trigger_name_sol_pre(n: int) -> str:  return f"sol_{n}"
def trigger_name_sol_post(n: int) -> str: return f"sol_post_{n}"
def trigger_name_time(s: int) -> str:
    if s >= 60 and s % 60 == 0:
        return f"time_{s // 60}m"
    return f"time_{s}s"


# ─── Eviction ──────────────────────────────────────────────────────────────────

def should_evict(state: TokenState, now_ms: int) -> bool:
    """Returns True if this token should be removed from RAM."""
    age_hours = (now_ms - state.creation_timestamp) / 3_600_000
    if age_hours > config.EVICT_MAX_AGE_HOURS:
        return True

    inactive_secs = (now_ms - state.last_trade_timestamp) / 1000
    if inactive_secs > config.EVICT_INACTIVITY_SECONDS:
        return True

    # Hourly volume floor check
    cycle_elapsed = (now_ms - state.hourly_cycle_start) / 3_600_000
    if cycle_elapsed >= 1.0:
        if state.hourly_vol_acc_sol < config.EVICT_MIN_HOURLY_SOL:
            return True
        state.hourly_cycle_start = now_ms
        state.hourly_vol_acc_sol = 0.0

    # Post-graduation: evict once terminal triggers have fired
    if state.graduated:
        terminal = {trigger_name_sol_post(config.POST_MIGRATION_SOL_TRIGGERS[-1]), "time_1h_post"}
        if terminal & state.snapshot_fired:
            return True

    return False


def evict_to_db(state: TokenState, db: WalletDB):
    """Flush wallet trade data for an evicted token to SQLite."""
    updates = []
    for addr, t in state.wallet_trades.items():
        pnl     = t["sell_sol"] - t["buy_sol"]
        won     = 1 if pnl > 0 else 0
        lost    = 1 if pnl <= 0 else 0
        hold_sec = 0.0
        if t["last_sell_ts"] > t["first_buy_ts"] > 0:
            hold_sec = (t["last_sell_ts"] - t["first_buy_ts"]) / 1000
        vol = t["buy_sol"] + t["sell_sol"]
        updates.append((addr, pnl, won, lost, hold_sec,
                         1 if hold_sec > 0 else 0, vol, t["count"], 1))
    db.upsert_wallets(updates)


# ─── Trigger Evaluation ────────────────────────────────────────────────────────

async def evaluate_and_fire(state: TokenState, timestamp: int, db: WalletDB):
    """Check all pending triggers and fire any that are now met."""
    elapsed_secs = (timestamp - state.creation_timestamp) / 1000.0
    mcap_sol     = state.vol.current_mcap_sol

    triggers_to_check: list[tuple[str, bool]] = []

    if not state.graduated:
        # Time-based pre-migration
        for secs in config.PRE_MIGRATION_TIME_TRIGGERS_SECONDS:
            triggers_to_check.append((trigger_name_time(secs), elapsed_secs >= secs))
        # SOL mcap pre-migration
        for target in config.PRE_MIGRATION_SOL_TRIGGERS:
            triggers_to_check.append((trigger_name_sol_pre(target), mcap_sol >= target))
    else:
        # SOL mcap post-migration
        for target in config.POST_MIGRATION_SOL_TRIGGERS:
            triggers_to_check.append((trigger_name_sol_post(target), mcap_sol >= target))
        # 1-hour post-graduation
        if state.migration_timestamp:
            post_secs = (timestamp - state.migration_timestamp) / 1000.0
            triggers_to_check.append(("time_1h_post", post_secs >= config.POST_MIGRATION_TIME_TRIGGER_SECONDS))

    for trigger_name, condition in triggers_to_check:
        if condition and trigger_name not in state.snapshot_fired:
            await fire_trigger(state, trigger_name, timestamp, db)


async def fire_trigger(state: TokenState, trigger: str, timestamp: int, db: WalletDB):
    """Build features, get prediction, publish to Next.js."""
    state.snapshot_fired.add(trigger)

    sol_price = sol_tracker.get_price()

    # Build feature vector
    features = build_features(state, db)

    # Call inference service
    score = await inference_client.predict(features, trigger)

    # Publish to Next.js
    payload = {
        "mint":            state.mint,
        "name":            state.name,
        "symbol":          state.symbol,
        "trigger":         trigger,
        "score":           score,
        "mcap_sol":        state.vol.current_mcap_sol,
        "mcap_usd":        state.vol.current_mcap_usd,
        "graduated":       state.graduated,
        "elapsed_seconds": (timestamp - state.creation_timestamp) / 1000.0,
        "sol_price_usd":   sol_price,
        "features":        features,   # stored raw for retraining
    }
    ok = await publisher.publish(payload)

    status = "✅" if ok else "⚠️ (publish failed)"
    log.info(
        f"{status} [{trigger}] {state.symbol or state.name or state.mint[:8]} "
        f"score={score:.3f} mcap={state.vol.current_mcap_sol:.1f} SOL"
    )


# ─── Event Handlers ────────────────────────────────────────────────────────────

def on_create(event: dict, active_tokens: dict, db: WalletDB):
    mint = str(event.get("mint") or "").strip()
    if not mint or mint in active_tokens:
        return

    pool = str(event.get("pool") or event.get("platform") or "")
    if pool != "pump":
        return

    # Only SOL-quoted tokens
    quote_mint = event.get("quoteMint")
    if quote_mint and quote_mint != config.SOL_QUOTE_MINT:
        return

    if event.get("mayhemMode"):
        return

    sol_price = sol_tracker.get_price()
    active_tokens[mint] = TokenState(event, sol_price)
    log.debug(f"🆕  Created token: {active_tokens[mint].symbol or mint[:8]}")


async def on_trade(event: dict, active_tokens: dict, db: WalletDB):
    mint = str(event.get("mint") or "").strip()
    state: Optional[TokenState] = active_tokens.get(mint)
    if not state:
        return

    sol_price = sol_tracker.get_price()
    result = state.apply_trade(event, sol_price)
    if result == "skip":
        return

    timestamp = int(float(event.get("timestamp") or time.time() * 1000))
    await evaluate_and_fire(state, timestamp, db)

    # Eviction check
    if should_evict(state, timestamp):
        log.debug(f"💀  Evicting {state.symbol or mint[:8]}")
        evict_to_db(state, db)
        del active_tokens[mint]


def on_transfer(event: dict, active_tokens: dict):
    mint = str(event.get("mint") or "").strip()
    state: Optional[TokenState] = active_tokens.get(mint)
    if state:
        state.apply_transfer(event)


async def on_migrate(event: dict, active_tokens: dict, db: WalletDB):
    mint = str(event.get("mint") or "").strip()
    state: Optional[TokenState] = active_tokens.get(mint)
    if not state:
        return

    sol_price = sol_tracker.get_price()
    state.apply_migration(event, sol_price)

    timestamp = int(float(event.get("timestamp") or time.time() * 1000))
    # Fire migration snapshot immediately
    await fire_trigger(state, "migration", timestamp, db)


# ─── Global State ──────────────────────────────────────────────────────────────

sol_tracker   = SolPriceTracker()
active_tokens: dict[str, TokenState] = {}


# ─── WebSocket Loop ────────────────────────────────────────────────────────────

async def run():
    db = WalletDB(config.SQLITE_DB_PATH)
    delay = config.WS_RECONNECT_DELAY_SECONDS

    log.info(f"🚀  State Manager starting")
    log.info(f"    WebSocket : {config.PUMPAPI_WS_URL}")
    log.info(f"    Inference : {config.INFERENCE_URL}")
    log.info(f"    Next.js   : {config.NEXT_API_URL}")

    while True:
        try:
            async with websockets.connect(
                config.PUMPAPI_WS_URL,
                ping_interval=20,
                ping_timeout=10,
            ) as ws:
                log.info("🔗  Connected to PumpAPI stream")
                delay = config.WS_RECONNECT_DELAY_SECONDS  # reset on success

                async for raw_msg in ws:
                    try:
                        event = json.loads(raw_msg)
                    except (json.JSONDecodeError, UnicodeDecodeError):
                        continue

                    # Update SOL price from price pool events
                    sol_tracker.try_update(event)

                    # Route by event type
                    tx_type = str(event.get("txType") or event.get("action") or "")

                    if tx_type == "create":
                        on_create(event, active_tokens, db)
                    elif tx_type in ("buy", "sell"):
                        await on_trade(event, active_tokens, db)
                    elif tx_type == "transfer":
                        on_transfer(event, active_tokens)
                    elif tx_type == "migrate":
                        await on_migrate(event, active_tokens, db)

        except (ConnectionClosedError, ConnectionClosedOK) as e:
            log.warning(f"🔌  WebSocket closed: {e}. Reconnecting in {delay}s...")
        except Exception as e:
            log.error(f"❌  Unexpected error: {e}. Reconnecting in {delay}s...")

        await asyncio.sleep(delay)
        delay = min(delay * 2, config.WS_MAX_RECONNECT_DELAY_SECONDS)


if __name__ == "__main__":
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        log.info("🛑  Shutting down gracefully.")
