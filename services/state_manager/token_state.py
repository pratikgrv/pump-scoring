"""
token_state.py
──────────────
In-memory state for a single pump.fun token, tracking everything from
creation through graduation (or death).

Ported and simplified from colab_pipeline.py.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Optional

from config import (
    BUNDLE_WINDOW_MS,
    MIN_TRADE_SOL,
    TOTAL_SUPPLY,
    SOL_QUOTE_MINT,
)


def _safe_float(v, default: float = 0.0) -> float:
    if v is None:
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _safe_str(v, default: str = "") -> str:
    if v is None:
        return default
    return str(v).strip()


# ─── Sub-structures ────────────────────────────────────────────────────────────

@dataclass
class EarlyBuyer:
    wallet:          str
    sol_spent:       float
    token_amount:    float
    is_bundle:       bool
    bundle_id:       Optional[int]   # index of the Jito bundle group
    buy_timestamp:   int             # ms epoch
    current_holding: float = 0.0
    sold_pct:        float = 0.0


@dataclass
class VolumeState:
    total_buys:        int   = 0
    total_sells:       int   = 0
    buy_volume_sol:    float = 0.0
    sell_volume_sol:   float = 0.0
    unique_wallets:    int   = 0
    avg_trade_size_sol:float = 0.0
    current_price_sol: float = 0.0
    current_mcap_sol:  float = 0.0
    current_mcap_usd:  float = 0.0
    total_transfers:   int   = 0
    transfer_volume_pct: float = 0.0


# ─── Main State ────────────────────────────────────────────────────────────────

class TokenState:
    """
    Tracks all state for one token from the moment of its `create` event.
    """

    def __init__(self, create_event: dict, sol_price_usd: float):
        e = create_event

        self.mint:    str = _safe_str(e.get("mint"))
        self.name:    str = _safe_str(e.get("name"))
        self.symbol:  str = _safe_str(e.get("symbol"))

        self.creation_timestamp: int   = int(_safe_float(e.get("timestamp"), time.time() * 1000))
        self.creation_block:     int   = int(_safe_float(e.get("block")))
        self.total_supply:       float = _safe_float(e.get("supply"), TOTAL_SUPPLY)

        # Initial market cap (in SOL)
        raw_mcap = _safe_float(e.get("marketCapSol") or e.get("marketCapQuote"))
        if raw_mcap == 0:
            price = _safe_float(e.get("price"))
            raw_mcap = price * self.total_supply

        self.init_mcap_sol: float = raw_mcap
        self.init_mcap_usd: float = raw_mcap * sol_price_usd
        self.init_price_sol: float = _safe_float(e.get("price"))

        # Current market state
        self.vol = VolumeState(
            current_mcap_sol=raw_mcap,
            current_mcap_usd=raw_mcap * sol_price_usd,
            current_price_sol=self.init_price_sol,
        )

        # Virtual SOL in bonding curve
        v_sol = _safe_float(e.get("vSolInBondingCurve"))
        self.current_virtual_sol_in_pool: float = v_sol if v_sol > 0 else 30.0

        # Creator snipe
        creator_tokens  = _safe_float(e.get("initialBuy"))
        creator_sol     = _safe_float(e.get("solAmount"))
        self.init_creator_buy_pct: float = creator_tokens / self.total_supply if self.total_supply > 0 else 0.0

        # Wallet tracking
        self.wallet_balances:       dict[str, float] = {}   # address → token balance
        self.wallet_transferred_out:dict[str, float] = {}   # address → pct transferred out
        self.unique_wallets_set:    set[str]          = set()

        # Wallet trade history (for SQLite upsert on eviction)
        # { address: { buy_sol, sell_sol, first_buy_ts, last_sell_ts, count } }
        self.wallet_trades: dict[str, dict] = {}

        # First 70 early buyers list
        self.first_70: list[EarlyBuyer] = []
        self.first_70_open: bool = True   # False once we have 70 non-dust buyers

        # Bundle detection state
        self._last_bundle_ts:  int = 0
        self._bundle_index:    int = 0

        # Record creator snipe as first buyer if present
        traders = self._extract_traders(e)
        creator = traders[0] if traders else ""
        if creator and creator_tokens > 0:
            self._record_first70(
                wallet=creator,
                sol_spent=creator_sol,
                token_amount=creator_tokens,
                timestamp=self.creation_timestamp,
            )
            self.wallet_balances[creator] = creator_tokens
            self._record_wallet_trade(creator, creator_sol, 0.0, self.creation_timestamp)

        # Graduation state
        self.graduated:           bool           = False
        self.migration_mcap_sol:  Optional[float] = None
        self.migration_mcap_usd:  Optional[float] = None
        self.migration_timestamp: Optional[int]   = None

        # Trigger tracking (which snapshot triggers have already fired)
        self.snapshot_fired: set[str] = set()

        # Eviction tracking
        self.last_trade_timestamp: int   = self.creation_timestamp
        self.hourly_cycle_start:   int   = self.creation_timestamp
        self.hourly_vol_acc_sol:   float = 0.0

    # ─── Trade Application ─────────────────────────────────────────────────────

    def apply_trade(self, event: dict, sol_price_usd: float) -> str:
        """
        Process a buy or sell event.
        Returns: 'qualified' | 'dust' | 'skip'
        """
        action      = _safe_str(event.get("txType") or event.get("action"))
        pool        = _safe_str(event.get("pool") or event.get("platform"))
        is_buy      = (action == "buy")
        is_pump_pool = pool in ("pump", "pump-amm")

        sol_amount    = _safe_float(event.get("solAmount") or event.get("quoteAmount"))
        token_amount  = _safe_float(event.get("tokenAmount"))
        timestamp     = int(_safe_float(event.get("timestamp"), time.time() * 1000))
        traders       = self._extract_traders(event)
        primary       = traders[0] if traders else ""

        # Always update wallet balances for balance tracking
        if primary:
            prev = self.wallet_balances.get(primary, 0.0)
            if is_buy:
                self.wallet_balances[primary] = prev + token_amount
            else:
                self.wallet_balances[primary] = max(0.0, prev - token_amount)

        # Dust filter (don't count micro-trades as volume)
        if sol_amount < 0.005:
            return "dust"

        # Volume counters
        if is_buy:
            self.vol.total_buys     += 1
            self.vol.buy_volume_sol += sol_amount
        else:
            self.vol.total_sells     += 1
            self.vol.sell_volume_sol += sol_amount

        total_trades = self.vol.total_buys + self.vol.total_sells
        self.vol.avg_trade_size_sol = (
            self.vol.buy_volume_sol + self.vol.sell_volume_sol
        ) / total_trades

        if primary:
            self.unique_wallets_set.add(primary)
            self.vol.unique_wallets = len(self.unique_wallets_set)

        # Market cap update — only from pump pools (never Meteora/Raydium)
        if is_pump_pool:
            raw_mcap = _safe_float(event.get("marketCapSol") or event.get("marketCapQuote"))
            if raw_mcap == 0:
                price = _safe_float(event.get("price"))
                raw_mcap = price * self.total_supply

            # Only update if NOT a USD-quoted event
            is_usd_quote = event.get("quoteMint") == "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
            if is_usd_quote:
                self.vol.current_mcap_usd = raw_mcap
                self.vol.current_mcap_sol = raw_mcap / sol_price_usd if sol_price_usd else 0
                self.vol.current_price_sol = _safe_float(event.get("price")) / sol_price_usd
            else:
                self.vol.current_mcap_sol  = raw_mcap
                self.vol.current_mcap_usd  = raw_mcap * sol_price_usd
                self.vol.current_price_sol = _safe_float(event.get("price"))

            # Virtual SOL pool depth
            v_sol = _safe_float(event.get("vSolInBondingCurve"))
            if v_sol > 0:
                self.current_virtual_sol_in_pool = v_sol

        # First-70 recording
        if is_buy and self.first_70_open and primary:
            self._record_first70(primary, sol_amount, token_amount, timestamp)

        # Wallet trade history for SQLite
        if primary:
            self._record_wallet_trade(primary, sol_amount if is_buy else 0.0,
                                       sol_amount if not is_buy else 0.0, timestamp)

        # Eviction counters
        self.last_trade_timestamp = timestamp
        self.hourly_vol_acc_sol  += sol_amount

        return "qualified"

    def apply_transfer(self, event: dict):
        """Process a token transfer (updates balances + transfer metrics)."""
        from_wallet = _safe_str(event.get("from") or event.get("txSigner"))
        to_wallet   = _safe_str(event.get("to"))
        amount      = _safe_float(event.get("tokenAmount"))

        if from_wallet and amount > 0:
            prev = self.wallet_balances.get(from_wallet, 0.0)
            self.wallet_balances[from_wallet] = max(0.0, prev - amount)
            pct = amount / self.total_supply if self.total_supply > 0 else 0.0
            self.wallet_transferred_out[from_wallet] = (
                self.wallet_transferred_out.get(from_wallet, 0.0) + pct
            )

        if to_wallet and amount > 0:
            self.wallet_balances[to_wallet] = self.wallet_balances.get(to_wallet, 0.0) + amount

        self.vol.total_transfers += 1

    def apply_migration(self, event: dict, sol_price_usd: float):
        """Process a migrate event — token has graduated to PumpSwap."""
        self.graduated = True
        raw_mcap = _safe_float(event.get("marketCapSol") or event.get("marketCapQuote"))
        self.migration_mcap_sol  = raw_mcap
        self.migration_mcap_usd  = raw_mcap * sol_price_usd
        self.migration_timestamp = int(_safe_float(event.get("timestamp"), time.time() * 1000))

    # ─── Helpers ───────────────────────────────────────────────────────────────

    def _extract_traders(self, event: dict) -> list[str]:
        traders = []
        involved = event.get("tradersInvolved") or []
        for w in involved:
            s = _safe_str(w)
            if s:
                traders.append(s)
        if not traders:
            signer = _safe_str(event.get("txSigner"))
            if signer:
                traders.append(signer)
        return traders

    def _record_first70(self, wallet: str, sol_spent: float,
                         token_amount: float, timestamp: int):
        """Add a buyer to the first-70 list if still open."""
        if not self.first_70_open:
            return
        # Skip if already in list
        if any(b.wallet == wallet for b in self.first_70):
            return

        # Bundle detection: trades within BUNDLE_WINDOW_MS of each other
        is_bundle = abs(timestamp - self._last_bundle_ts) <= BUNDLE_WINDOW_MS
        if is_bundle:
            bundle_id = self._bundle_index
        else:
            self._bundle_index += 1
            bundle_id = self._bundle_index
        self._last_bundle_ts = timestamp

        self.first_70.append(EarlyBuyer(
            wallet=wallet,
            sol_spent=sol_spent,
            token_amount=token_amount,
            is_bundle=is_bundle,
            bundle_id=bundle_id,
            buy_timestamp=timestamp,
            current_holding=token_amount,
        ))

        if len(self.first_70) >= 70:
            self.first_70_open = False

    def _record_wallet_trade(self, wallet: str, buy_sol: float,
                              sell_sol: float, timestamp: int):
        if wallet not in self.wallet_trades:
            self.wallet_trades[wallet] = {
                "buy_sol": 0.0, "sell_sol": 0.0,
                "first_buy_ts": timestamp, "last_sell_ts": 0, "count": 0,
            }
        t = self.wallet_trades[wallet]
        t["buy_sol"]  += buy_sol
        t["sell_sol"] += sell_sol
        t["count"]    += 1
        if sell_sol > 0:
            t["last_sell_ts"] = timestamp
