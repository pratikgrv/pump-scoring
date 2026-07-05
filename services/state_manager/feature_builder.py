"""
feature_builder.py
──────────────────
Compiles the 36-feature vector from a TokenState and wallet DB metrics.
This is what gets sent to the XGBoost inference service.

Features are kept identical to the training dataset to avoid schema drift.
"""
from __future__ import annotations

from token_state import TokenState
from wallet_db import WalletDB


def build_features(state: TokenState, db: WalletDB) -> dict:
    """
    Build a feature dict from current token state + historical wallet metrics.
    All keys match the training CSV column names (without the 'feature_' prefix).
    """
    vol = state.vol

    # ─── Time ─────────────────────────────────────────────────────────────────
    elapsed_seconds = (state.last_trade_timestamp - state.creation_timestamp) / 1000.0

    # ─── Holder Concentration ─────────────────────────────────────────────────
    # Sort wallet balances descending to compute top-N holder percentages
    sorted_holders = sorted(
        [(addr, bal) for addr, bal in state.wallet_balances.items() if bal > 0],
        key=lambda x: x[1],
        reverse=True,
    )
    total_supply = state.total_supply or 1

    def holder_pct(n: int) -> float:
        top_n = sorted_holders[:n]
        return sum(bal for _, bal in top_n) / total_supply

    top_1_pct  = holder_pct(1)
    top_5_pct  = holder_pct(5)
    top_10_pct = holder_pct(10)
    top_20_pct = holder_pct(20)

    # ─── First-70 Bundle Stats ─────────────────────────────────────────────────
    first_70 = state.first_70
    bundled_wallets    = {b.wallet for b in first_70 if b.is_bundle}
    num_bundled_buyers = len(bundled_wallets)
    total_bundled_pct  = sum(
        b.token_amount for b in first_70 if b.is_bundle
    ) / total_supply

    # How much are bundled wallets still holding?
    bundled_still_holding = sum(
        state.wallet_balances.get(b.wallet, 0.0)
        for b in first_70 if b.is_bundle
    ) / total_supply

    non_bundled_still_holding = sum(
        state.wallet_balances.get(b.wallet, 0.0)
        for b in first_70 if not b.is_bundle
    ) / total_supply

    bundled_transferred_out = sum(
        state.wallet_transferred_out.get(b.wallet, 0.0)
        for b in first_70 if b.is_bundle
    )

    # ─── Volume ───────────────────────────────────────────────────────────────
    total_trades   = vol.total_buys + vol.total_sells
    buy_sell_ratio = vol.buy_volume_sol / (vol.sell_volume_sol + 1e-6)

    # ─── Wallet DB Metrics ────────────────────────────────────────────────────
    # Collect addresses: top-20 holders + first-70 buyers
    top_20_addrs  = [addr for addr, _ in sorted_holders[:20]]
    first_70_addrs = [b.wallet for b in first_70]
    all_addrs = list(set(top_20_addrs + first_70_addrs))

    wallet_metrics = db.get_wallet_metrics(all_addrs) if all_addrs else {}

    def avg_win_rate(addrs: list[str]) -> float:
        rates = [wallet_metrics[a]["win_rate"] for a in addrs if a in wallet_metrics]
        return sum(rates) / len(rates) if rates else 0.0

    def total_pnl(addrs: list[str]) -> float:
        return sum(wallet_metrics[a]["pnl_sol"] for a in addrs if a in wallet_metrics)

    def count_category(addrs: list[str], category: str) -> int:
        count = 0
        for addr in addrs:
            m = wallet_metrics.get(addr)
            if not m:
                continue
            win_rate    = m["win_rate"]
            pnl         = m["pnl_sol"]
            hold_sec    = m["avg_hold_sec"]
            trade_size  = m["avg_trade_sol"]
            unique_toks = m["unique_tokens"]
            total_tr    = m["total_trades"]
            total_vol   = m["avg_trade_sol"] * total_tr

            if category == "smart_money":
                if pnl >= 15.0 and win_rate >= 0.50 and unique_toks >= 5:
                    count += 1
            elif category == "toxic_sniper":
                if 0 < hold_sec < 90 and total_tr >= 10 and win_rate < 0.40:
                    count += 1
        return count

    # ─── Assemble Feature Dict ────────────────────────────────────────────────
    features = {
        # Time
        "elapsed_seconds":            elapsed_seconds,

        # Market state
        "init_mcap_sol":              state.init_mcap_sol,
        "current_mcap_sol":           vol.current_mcap_sol,
        "virtual_sol_in_pool":        state.current_virtual_sol_in_pool,
        "init_creator_buy_pct":       state.init_creator_buy_pct,

        # Holder concentration
        "top_1_holder_pct":           top_1_pct,
        "top_5_holder_pct":           top_5_pct,
        "top_10_holder_pct":          top_10_pct,
        "top_20_holder_pct":          top_20_pct,

        # Bundle / early buyer stats
        "total_bundled_pct":             total_bundled_pct,
        "num_bundled_buyers":            num_bundled_buyers,
        "bundled_still_holding_pct":     bundled_still_holding,
        "non_bundled_still_holding_pct": non_bundled_still_holding,
        "bundled_transferred_out_pct":   bundled_transferred_out,
        "first_70_completed":            int(not state.first_70_open),

        # Volume / activity
        "total_buys":                 vol.total_buys,
        "total_sells":                vol.total_sells,
        "total_trades":               total_trades,
        "buy_volume_sol":             vol.buy_volume_sol,
        "sell_volume_sol":            vol.sell_volume_sol,
        "buy_vol_to_sell_vol_ratio":  buy_sell_ratio,
        "avg_trade_size_sol":         vol.avg_trade_size_sol,
        "unique_wallets_trading":     vol.unique_wallets,
        "total_transfers":            vol.total_transfers,

        # Graduation state
        "graduated":                  int(state.graduated),
        "migration_mcap_sol":         state.migration_mcap_sol or 0.0,

        # Wallet DB: top-20 holders
        "top_holders_avg_win_rate":   avg_win_rate(top_20_addrs),
        "top_holders_total_pnl_sol":  total_pnl(top_20_addrs),
        "num_smart_money_holders":    count_category(top_20_addrs, "smart_money"),
        "num_toxic_sniper_holders":   count_category(top_20_addrs, "toxic_sniper"),

        # Wallet DB: first-70 buyers
        "first_70_avg_win_rate":      avg_win_rate(first_70_addrs),
        "first_70_total_pnl_sol":     total_pnl(first_70_addrs),
        "num_smart_money_buyers":     count_category(first_70_addrs, "smart_money"),
        "num_toxic_sniper_buyers":    count_category(first_70_addrs, "toxic_sniper"),
    }

    return features
