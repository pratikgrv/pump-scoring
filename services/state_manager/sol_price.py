"""
sol_price.py
────────────
Tracks live SOL/USD price from the stream.
Reads from the SOL/USDC pool events (poolId = Gf7sXMoP8iRw4iiXmJ1nq4vxcRycbGXy5RL8a8LnTd3v).
The `price` field in those events = SOL per USDC, so we invert to get USD per SOL.
Default before first price event: $150.
"""
import time
import logging
from config import SOL_USDC_POOL_ID

log = logging.getLogger(__name__)

DEFAULT_SOL_PRICE_USD = 150.0
STALE_THRESHOLD_SECONDS = 300  # warn if price not updated in 5 min


class SolPriceTracker:
    def __init__(self):
        self._price_usd: float = DEFAULT_SOL_PRICE_USD
        self._last_update: float = 0.0

    def try_update(self, event: dict) -> bool:
        """Check if this event is from the SOL/USDC pool and update price."""
        pool_id = event.get("poolId") or event.get("pool_id") or ""
        if pool_id != SOL_USDC_POOL_ID:
            return False
        raw_price = event.get("price")
        if raw_price is None:
            return False
        try:
            sol_per_usdc = float(raw_price)
            if sol_per_usdc > 0:
                self._price_usd = 1.0 / sol_per_usdc
                self._last_update = time.time()
                return True
        except (TypeError, ValueError):
            pass
        return False

    def get_price(self) -> float:
        """Get current SOL/USD price. Warns if stale."""
        elapsed = time.time() - self._last_update
        if self._last_update > 0 and elapsed > STALE_THRESHOLD_SECONDS:
            log.warning(
                f"SOL price hasn't updated in {elapsed:.0f}s "
                f"(last known: ${self._price_usd:.2f})"
            )
        return self._price_usd
