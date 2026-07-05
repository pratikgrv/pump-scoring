"""
inference_client.py
───────────────────
Async HTTP client that POSTs a feature vector to the FastAPI inference
service and returns a graduation probability score (0.0 – 1.0).

Returns 0.5 as a stub if the inference service is not yet running.
"""
from __future__ import annotations

import aiohttp
import asyncio
import logging

from config import INFERENCE_URL

log = logging.getLogger(__name__)

# Shared session — created once, reused across all requests
_session: aiohttp.ClientSession | None = None


async def get_session() -> aiohttp.ClientSession:
    global _session
    if _session is None or _session.closed:
        timeout = aiohttp.ClientTimeout(total=2.0)  # 2s max per prediction
        _session = aiohttp.ClientSession(timeout=timeout)
    return _session


async def predict(features: dict, trigger: str) -> float:
    """
    Send features and trigger to FastAPI inference service.
    Returns probability score between 0.0 and 1.0.
    Falls back to 0.5 if service is unavailable.
    """
    try:
        session = await get_session()
        payload = {"features": features, "trigger": trigger}
        async with session.post(INFERENCE_URL, json=payload) as resp:
            if resp.status == 200:
                data = await resp.json()
                return float(data.get("score", 0.5))
            else:
                log.warning(f"Inference service returned {resp.status}")
                return 0.5
    except asyncio.TimeoutError:
        log.warning("Inference service timed out — using fallback score 0.5")
        return 0.5
    except aiohttp.ClientConnectorError:
        log.warning("Inference service not reachable — using fallback score 0.5")
        return 0.5
    except Exception as e:
        log.error(f"Inference error: {e}")
        return 0.5


async def close():
    global _session
    if _session and not _session.closed:
        await _session.close()
