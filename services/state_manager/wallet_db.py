"""
wallet_db.py
────────────
Local SQLite database for chronological wallet performance tracking.
Runs on the local SSD for maximum speed (O(1) RAM footprint).

Tables:
  wallets — cumulative PNL, win/loss counts, hold times per wallet address.
"""
import os
import sqlite3
from typing import Optional


class WalletDB:
    def __init__(self, db_path: str):
        self.db_path = db_path
        self._init_db()

    def _init_db(self):
        """Open connection and create tables if needed."""
        # Integrity check if file already exists
        if os.path.exists(self.db_path):
            try:
                check = sqlite3.connect(self.db_path)
                result = check.execute("PRAGMA integrity_check").fetchone()[0]
                check.close()
                if result != "ok":
                    print(f"⚠️  DB corrupted ({result}), recreating...")
                    self._purge()
            except Exception as e:
                print(f"⚠️  DB check failed: {e}, recreating...")
                self._purge()

        self.conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.execute("PRAGMA synchronous=NORMAL")
        self._create_tables()

    def _create_tables(self):
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS wallets (
                address          TEXT PRIMARY KEY,
                pnl_sol          REAL    DEFAULT 0.0,
                wins             INTEGER DEFAULT 0,
                losses           INTEGER DEFAULT 0,
                total_hold_time  REAL    DEFAULT 0.0,
                hold_time_count  INTEGER DEFAULT 0,
                total_volume_sol REAL    DEFAULT 0.0,
                total_trades     INTEGER DEFAULT 0,
                unique_tokens    INTEGER DEFAULT 0
            )
        """)
        self.conn.commit()

    def _purge(self):
        """Delete corrupt DB files."""
        for suffix in ("", "-wal", "-shm", "-journal"):
            path = self.db_path + suffix
            if os.path.exists(path):
                try:
                    os.remove(path)
                except Exception:
                    pass

    # ─── Write ────────────────────────────────────────────────────────────────

    def upsert_wallets(self, updates: list[tuple]):
        """
        Batch upsert wallet stats.
        Each tuple: (address, pnl_sol, wins, losses, hold_time, hold_time_count,
                     volume_sol, trades, unique_tokens)
        """
        if not updates:
            return
        sql = """
            INSERT INTO wallets
                (address, pnl_sol, wins, losses, total_hold_time, hold_time_count,
                 total_volume_sol, total_trades, unique_tokens)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(address) DO UPDATE SET
                pnl_sol          = pnl_sol          + excluded.pnl_sol,
                wins             = wins             + excluded.wins,
                losses           = losses           + excluded.losses,
                total_hold_time  = total_hold_time  + excluded.total_hold_time,
                hold_time_count  = hold_time_count  + excluded.hold_time_count,
                total_volume_sol = total_volume_sol + excluded.total_volume_sol,
                total_trades     = total_trades     + excluded.total_trades,
                unique_tokens    = unique_tokens    + excluded.unique_tokens
        """
        self.conn.executemany(sql, updates)
        self.conn.commit()

    # ─── Read ─────────────────────────────────────────────────────────────────

    def get_wallet_metrics(self, addresses: list[str]) -> dict[str, dict]:
        """
        Batch fetch metrics for a list of wallet addresses.
        Returns: { address: { pnl_sol, wins, losses, win_rate, avg_hold_sec,
                               avg_trade_sol, total_trades, unique_tokens } }
        """
        if not addresses:
            return {}

        results = {}
        chunk_size = 500
        unique_addrs = list(set(a for a in addresses if a))

        for i in range(0, len(unique_addrs), chunk_size):
            chunk = unique_addrs[i : i + chunk_size]
            placeholders = ",".join(["?"] * len(chunk))
            rows = self.conn.execute(
                f"SELECT address, pnl_sol, wins, losses, total_hold_time, "
                f"hold_time_count, total_volume_sol, total_trades, unique_tokens "
                f"FROM wallets WHERE address IN ({placeholders})",
                chunk,
            ).fetchall()

            for row in rows:
                addr, pnl, wins, losses, hold_time, hold_count, vol, trades, tokens = row
                total = wins + losses
                results[addr] = {
                    "pnl_sol":       pnl,
                    "wins":          wins,
                    "losses":        losses,
                    "win_rate":      wins / total if total > 0 else 0.0,
                    "avg_hold_sec":  hold_time / hold_count if hold_count > 0 else 0.0,
                    "avg_trade_sol": vol / trades if trades > 0 else 0.0,
                    "total_trades":  trades,
                    "unique_tokens": tokens,
                }

        return results

    def close(self):
        self.conn.close()
