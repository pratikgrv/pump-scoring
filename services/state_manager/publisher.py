"""
publisher.py
────────────
POSTs a scored prediction to the Next.js API route so it can be
upserted into Postgres and displayed on the /explore page.

Payload shape (must match Next.js API route schema):
  {
    "mint":       "AbCd...pump",
    "name":       "My Token",
    "symbol":     "MTK",
    "trigger":    "time_15m",          ← unique key with mint
    "score":      0.962,               ← 0.0 to 1.0
    "mcap_sol":   312.5,
    "mcap_usd":   26250.0,
    "graduated":  false,
    "elapsed_seconds": 901,
    "secret":     "..."                ← INGEST_SECRET header
  }
"""
from __future__ import annotations

import aiohttp
import asyncio
import logging

from config import NEXT_API_URL, INGEST_SECRET

log = logging.getLogger(__name__)

_session: aiohttp.ClientSession | None = None


async def get_session() -> aiohttp.ClientSession:
    global _session
    if _session is None or _session.closed:
        timeout = aiohttp.ClientTimeout(total=5.0)
        _session = aiohttp.ClientSession(
            headers={"x-ingest-secret": INGEST_SECRET}
        )
    return _session


async def publish(payload: dict) -> bool:
    """
    POST the prediction payload to Next.js.
    Returns True on success, False on any failure.
    """
    try:
        session = await get_session()
        async with session.post(NEXT_API_URL, json=payload) as resp:
            if resp.status in (200, 201):
                return True
            body = await resp.text()
            log.warning(f"Next.js ingest returned {resp.status}: {body[:200]}")
            return False
    except asyncio.TimeoutError:
        log.warning(f"Timeout posting prediction for {payload.get('mint', '?')}")
        return False
    except Exception as e:
        log.error(f"Publisher error: {e}")
        return False


async def close():
    global _session
    if _session and not _session.closed:
        await _session.close()
