#!/usr/bin/env python3
"""
wallet_profiler.py
================================================================================
Processes Solana replay event streams to build a global profile directory of
wallet performance (PnL, hold times, win rates, and behavioral categories).

Optimized for O(1) Memory Usage:
Uses Token-based Eviction and RAM Aggregation. Instead of keeping all detailed
trades in RAM, we process and aggregate wallet stats immediately whenever a
token is evicted (due to 1 hour of inactivity or max age 12 hours) and wipe the
token's details from RAM.
================================================================================
"""

import os
import sys
import glob
import time
import io
from collections import defaultdict

# Use orjson if available for high-speed json serialization/deserialization
try:
    import orjson as json
except ImportError:
    import json

try:
    import zstandard as zstd
except ImportError:
    print("❌ Error: 'zstandard' library is required to process raw stream files.")
    print("Please install it: pip install zstandard")
    sys.exit(1)

# ─── PIPELINE CONSTANTS ───────────────────────────────────────────────────────
TOTAL_SUPPLY = 1_000_000_000
MIN_TRADE_SOL = 0.005
DUST_TOKEN_BALANCE = 1.0

EVICT_INACTIVITY_SECONDS = 3_600  # 1 hour of silence
EVICT_MAX_AGE_SECONDS = 12 * 3_600  # 12 hours max age

# ─── DATA DISCOVERY ───────────────────────────────────────────────────────────
RAW_STREAM_FILES = "/content/drive/MyDrive/pump-ml/raw"
OUTPUT_PROFILES_JSON = "/content/drive/MyDrive/pump-ml/wallet_profiles.json"

# ─── UTILITY FUNCTIONS ─────────────────────────────────────────────────────────
def safe_number(val, default=0.0):
    if val is None:
        return default
    try:
        return float(val)
    except (ValueError, TypeError):
        return default

def safe_string(val, default=""):
    if val is None:
        return default
    return str(val).strip()

def extract_traders(event):
    traders = []
    involved = event.get("tradersInvolved")
    if isinstance(involved, list):
        for t in involved:
            s = safe_string(t)
            if s:
                traders.append(s)
    elif isinstance(involved, dict):
        for key in involved.keys():
            s = safe_string(key)
            if s:
                traders.append(s)
    elif isinstance(involved, str):
        s = safe_string(involved)
        if s:
            traders.append(s)
            
    if not traders:
        signer = safe_string(event.get("txSigner"))
        if signer:
            traders.append(signer)
    return traders

def stream_zst_fast(filepath: str, buffer_size: int = 1024 * 1024):
    dctx = zstd.ZstdDecompressor()
    
    # Raw byte tags for matching pump.fun tokens + SOL/USDC price pool
    pump_byte_tag = b'"pool":"pump"'
    amm_byte_tag = b'"pool":"pump-amm"'
    price_pool_byte_tag = b'Gf7sXMoP8iRw4iiXmJ1nq4vxcRycbGXy5RL8a8LnTd3v'

    with open(filepath, "rb") as fh:
        with dctx.stream_reader(fh) as reader:
            buffered_reader = io.BufferedReader(reader, buffer_size=buffer_size)
            for line_bytes in buffered_reader:
                if (pump_byte_tag in line_bytes or 
                    amm_byte_tag in line_bytes or 
                    price_pool_byte_tag in line_bytes):
                    try:
                        yield json.loads(line_bytes)
                    except (UnicodeDecodeError, json.JSONDecodeError):
                        continue

# ─── OPTIMIZED PROFILER CLASS ─────────────────────────────────────────────────
class OptimizedWalletProfiler:
    def __init__(self, input_paths, output_path):
        self.input_paths = input_paths
        self.output_path = output_path
        
        # 1. Active Token States (only holds active tokens in RAM)
        # mint -> wallet -> trade_data
        self.token_ledger = defaultdict(lambda: defaultdict(lambda: {
            "buy_sol": 0.0,
            "sell_sol": 0.0,
            "balance": 0.0,
            "first_buy_ts": 0,
            "last_sell_ts": 0,
            "trades_count": 0
        }))
        
        # Metadata per active token: mint -> {"creation_ts": int, "last_trade_ts": int}
        self.token_metadata = {}

        # 2. Token Price Cache: mint -> last seen SOL price
        self.token_prices = {}

        # 3. Global Aggregated Wallet Stats (Flat, extremely small RAM footprint)
        # wallet -> stats dict
        self.wallet_totals = defaultdict(lambda: {
            "pnl_sol": 0.0,
            "wins": 0,
            "losses": 0,
            "total_hold_time": 0.0,
            "hold_time_count": 0,
            "total_volume_sol": 0.0,
            "total_trades": 0,
            "unique_tokens": 0
        })

        self.total_events = 0
        self.last_seen_timestamp = 0
        self.evicted_tokens_count = 0

    def run(self):
        print("=" * 80)
        print("📋  STARTING SOLANA WALLET PERFORMANCE PROFILER (O(1) MEMORY)")
        print("=" * 80)
        print(f"  Inputs      : {len(self.input_paths)} files")
        print(f"  Output path : {self.output_path}")
        print("-" * 80)

        start_time = time.time()

        for idx, filepath in enumerate(self.input_paths):
            if not os.path.exists(filepath):
                print(f"❌ File not found: {filepath}")
                continue

            print(f"📖 [{idx + 1}/{len(self.input_paths)}] Parsing: {os.path.basename(filepath)}")
            
            for event in stream_zst_fast(filepath):
                self.total_events += 1
                self.handle_event(event)

                # Periodic sweeps to evict silent tokens and free RAM
                if self.total_events % 200_000 == 0:
                    self.sweep_dead_tokens()

                if self.total_events % 1_000_000 == 0:
                    elapsed = time.time() - start_time
                    rate = self.total_events / elapsed
                    print(f"  ✓  {self.total_events:,} events"
                          f"  |  active tokens: {len(self.token_ledger)}"
                          f"  |  tracked wallets: {len(self.wallet_totals):,}"
                          f"  |  evicted: {self.evicted_tokens_count}"
                          f"  |  rate: {rate:,.0f} ev/sec")

        # Process any remaining active tokens at the end of the run
        print("\n📋 Finalizing remaining active tokens...")
        remaining_mints = list(self.token_ledger.keys())
        for mint in remaining_mints:
            self.aggregate_and_evict_token(mint)

        # Categorize wallets
        self.export_wallet_profiles(start_time)

    def handle_event(self, event):
        tx_type = safe_string(event.get("txType") or event.get("action"))
        mint = safe_string(event.get("mint"))
        timestamp = safe_number(event.get("timestamp"))

        if timestamp > self.last_seen_timestamp:
            self.last_seen_timestamp = timestamp

        if not mint:
            return

        # ─── CASE A: CREATE EVENT ─────────────────────────────────────────────
        # Initialize token metadata
        if tx_type == "create":
            # Only track pump.fun bonding curve tokens
            pool = safe_string(event.get("pool") or event.get("platform"))
            if pool != "pump":
                return
            if mint not in self.token_metadata:
                self.token_metadata[mint] = {
                    "creation_ts": timestamp,
                    "last_trade_ts": timestamp
                }
            return

        # ─── CASE B: BUY/SELL EVENT ───────────────────────────────────────────
        if tx_type in ("buy", "sell"):
            pool = safe_string(event.get("pool") or event.get("platform"))
            # Only track pump ecosystem pools (pump/pump-amm)
            if pool not in ("pump", "pump-amm"):
                return

            traders = extract_traders(event)
            if not traders:
                return
            wallet = traders[0]

            sol_amount = safe_number(event.get("solAmount") or event.get("quoteAmount"))
            token_amount = safe_number(event.get("tokenAmount"))
            price_sol = safe_number(event.get("price"))

            # Track last seen price for this token
            if price_sol > 0:
                self.token_prices[mint] = price_sol

            # If we missed the create event, initialize metadata anyway
            if mint not in self.token_metadata:
                self.token_metadata[mint] = {
                    "creation_ts": timestamp,
                    "last_trade_ts": timestamp
                }
            self.token_metadata[mint]["last_trade_ts"] = timestamp

            # Record detailed trade in memory
            data = self.token_ledger[mint][wallet]
            data["trades_count"] += 1

            if tx_type == "buy":
                data["buy_sol"] += sol_amount
                data["balance"] += token_amount
                if data["first_buy_ts"] == 0:
                    data["first_buy_ts"] = timestamp
            else:
                data["sell_sol"] += sol_amount
                data["balance"] = max(0.0, data["balance"] - token_amount)
                data["last_sell_ts"] = timestamp

        # ─── CASE C: TRANSFER EVENT ───────────────────────────────────────────
        elif tx_type == "transfer":
            transfers = event.get("transfers")
            if not isinstance(transfers, list):
                return
            for transfer in transfers:
                if transfer.get("isSolana"):
                    continue
                t_mint = safe_string(transfer.get("mint"))
                
                # Check if we are actively tracking this token
                if t_mint not in self.token_ledger:
                    continue

                from_addr = safe_string(transfer.get("from"))
                to_addr = safe_string(transfer.get("to"))
                amount = safe_number(transfer.get("amount"))

                if from_addr and to_addr and amount > 0:
                    # Deduct balance from sender (if they exist in our ledger)
                    if from_addr in self.token_ledger[t_mint]:
                        self.token_ledger[t_mint][from_addr]["balance"] = max(0.0, self.token_ledger[t_mint][from_addr]["balance"] - amount)
                    
                    # Add balance to receiver (creates receiver entry if not exists)
                    self.token_ledger[t_mint][to_addr]["balance"] += amount

    def aggregate_and_evict_token(self, mint):
        """Calculates final PnL for all wallets on this token, adds to totals, and deletes from RAM."""
        wallets_data = self.token_ledger.get(mint)
        if not wallets_data:
            return

        price_sol = self.token_prices.get(mint, 0.0)

        for wallet, data in wallets_data.items():
            buy_sol = data["buy_sol"]
            sell_sol = data["sell_sol"]
            balance = data["balance"]
            first_buy = data["first_buy_ts"]
            last_sell = data["last_sell_ts"]
            trades = data["trades_count"]

            if trades == 0 and balance == 0.0:
                continue

            # Value unrealized balance
            unrealized_sol = balance * price_sol

            # PnL = Sells - Buys + Unrealized Value
            pnl = sell_sol - buy_sol + unrealized_sol

            # Calculate hold time for this token
            hold_sec = 0.0
            has_hold_time = False
            if first_buy > 0 and last_sell > 0:
                hold_sec = (last_sell - first_buy) / 1000.0
                if hold_sec > 0:
                    has_hold_time = True

            # Add to global totals
            totals = self.wallet_totals[wallet]
            totals["pnl_sol"] += pnl
            totals["total_trades"] += trades
            totals["total_volume_sol"] += (buy_sol + sell_sol)
            totals["unique_tokens"] += 1

            if pnl > 0.005:
                totals["wins"] += 1
            elif pnl < -0.005:
                totals["losses"] += 1

            if has_hold_time:
                totals["total_hold_time"] += hold_sec
                totals["hold_time_count"] += 1

        # Delete token details from RAM
        del self.token_ledger[mint]
        if mint in self.token_metadata:
            del self.token_metadata[mint]
        self.evicted_tokens_count += 1

    def sweep_dead_tokens(self):
        """Scans active tokens and evicts any that have hit inactivity or max age limits."""
        now = self.last_seen_timestamp
        if now == 0:
            return

        dead_mints = []
        for mint, meta in self.token_metadata.items():
            creation_ts = meta["creation_ts"]
            last_trade_ts = meta["last_trade_ts"]

            inactivity_sec = (now - last_trade_ts) / 1000.0
            age_sec = (now - creation_ts) / 1000.0

            if inactivity_sec >= EVICT_INACTIVITY_SECONDS or age_sec >= EVICT_MAX_AGE_SECONDS:
                dead_mints.append(mint)

        for mint in dead_mints:
            self.aggregate_and_evict_token(mint)

    def export_wallet_profiles(self, start_time):
        print(f"🧬 Profile Registry size: {len(self.wallet_totals):,} unique wallets. Categorizing...")
        
        wallet_profiles = {}
        category_counts = defaultdict(int)

        for wallet, totals in self.wallet_totals.items():
            total_pnl = totals["pnl_sol"]
            wins = totals["wins"]
            losses = totals["losses"]
            total_completed = wins + losses
            win_rate = wins / total_completed if total_completed > 0 else 0.0
            
            avg_hold_sec = totals["total_hold_time"] / totals["hold_time_count"] if totals["hold_time_count"] > 0 else 0.0
            avg_trade_size = totals["total_volume_sol"] / totals["total_trades"] if totals["total_trades"] > 0 else 0.0

            # --- CATEGORY DECISION TREE ---
            category = "retail"
            
            if total_pnl >= 15.0 and win_rate >= 0.50 and totals["unique_tokens"] >= 5:
                category = "smart_money"
            elif avg_hold_sec > 0 and avg_hold_sec < 90 and totals["total_trades"] >= 10 and win_rate < 0.40:
                category = "toxic_sniper"
            elif avg_trade_size >= 5.0 or totals["total_volume_sol"] >= 100.0:
                category = "whale"
            elif avg_hold_sec >= 7200 and totals["unique_tokens"] >= 3:
                category = "diamond_hands"
            elif avg_hold_sec > 0 and avg_hold_sec < 300 and avg_trade_size < 0.2 and win_rate < 0.35:
                category = "paper_hands"

            category_counts[category] += 1

            wallet_profiles[wallet] = {
                "pnl_sol": round(total_pnl, 4),
                "win_rate": round(win_rate, 4),
                "avg_hold_sec": round(avg_hold_sec, 1),
                "total_trades": totals["total_trades"],
                "category": category
            }

        print("\n📊 Wallet Profile Distribution:")
        for cat, count in category_counts.items():
            print(f"  • {cat:<15} : {count:,} wallets ({count/len(wallet_profiles):.2%})")

        # Save to disk
        print(f"\n💾 Saving profiles database to: '{self.output_path}'...")
        out_dir = os.path.dirname(self.output_path)
        if out_dir and not os.path.exists(out_dir):
            os.makedirs(out_dir)
            
        with open(self.output_path, "wb") as f:
            if hasattr(json, "dumps") and isinstance(json.dumps({}), bytes):
                f.write(json.dumps(wallet_profiles))
            else:
                f.write(json.dumps(wallet_profiles).encode("utf-8"))

        elapsed_total = time.time() - start_time
        print(f"🎉 Success! Wallet profiling completed in {elapsed_total/60:.2f} minutes.")


if __name__ == "__main__":
    search_path = os.path.join(RAW_STREAM_FILES, "**", "*.jsonl.zst")
    ll_files = sorted(glob.glob(search_path, recursive=True))

    if not ll_files:
        search_path = os.path.join(os.getcwd(), "*.jsonl.zst")
        ll_files = sorted(glob.glob(search_path))

    if not ll_files:
        print(f"❌ No .jsonl.zst files found to process.")
        sys.exit(1)

    profiler = OptimizedWalletProfiler(ll_files, OUTPUT_PROFILES_JSON)
    profiler.run()
