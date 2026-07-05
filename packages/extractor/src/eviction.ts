/**
 * ============================================================================
 * eviction.ts
 * ============================================================================
 * Decides when to remove a token from RAM.
 *
 * WHY EVICTION MATTERS
 * ─────────────────────
 * At peak hours, pump.fun launches thousands of tokens per hour.
 * If we kept every token in RAM forever, we'd run out of memory quickly.
 * Most tokens die within minutes — we should stop tracking them.
 *
 * EVICTION RULES (evaluated in order — first match wins):
 *
 *   1. HOURLY VOLUME FLOOR
 *      At the end of every 1-hour window, if the token traded less than
 *      1 SOL total, it's not worth tracking. Evict it.
 *      Resets the 1-hour counter if volume was sufficient.
 *
 *   2. ABSOLUTE INACTIVITY
 *      If no qualifying trade has arrived in the last 1 hour, evict.
 *      (Handles tokens that went completely silent.)
 *
 *   3. MAX AGE
 *      Any token older than 4 hours gets evicted regardless.
 *      A token that survives 4 hours without graduating is almost certainly dead.
 *
 *   4. POST-GRADUATION COMPLETION
 *      Once a graduated token has fired either:
 *        - the 1-hour-post-migration snapshot, OR
 *        - the $5M mcap snapshot
 *      we've collected all the data we want. Evict to free RAM.
 *
 * Returns true if the token was evicted (caller should delete it from the map).
 * ============================================================================
 */

import { TokenState } from "./types";
import {
  EVICT_MAX_AGE_HOURS,
  EVICT_INACTIVITY_SECONDS,
  EVICT_MIN_HOURLY_SOL,
  POST_MIGRATION_USD_TRIGGERS,
} from "./constants";
import { triggerNameUsdPost } from "./helpers";

/**
 * Run all eviction checks against the current token state.
 * @param state    The token's in-memory state.
 * @param now      The timestamp (ms) of the most recent event for this token.
 * @returns        true if the token should be evicted (removed from activeTokens map).
 */
export function shouldEvict(state: TokenState, now: number): boolean {
  // ── Rule 1: Hourly volume floor ───────────────────────────────────────────
  const hourElapsedSecs = (now - state.hourlyCycleStart) / 1000;
  if (hourElapsedSecs >= EVICT_INACTIVITY_SECONDS) {
    if (state.hourlyVolAccSol < EVICT_MIN_HOURLY_SOL) {
      // Less than 1 SOL in the past hour → dead token
      return true;
    }
    // Sufficient volume — reset the window for the next hour
    state.hourlyVolAccSol   = 0;
    state.hourlyCycleStart  = now;
  }

  // ── Rule 2: Absolute inactivity ───────────────────────────────────────────
  const inactivitySecs = (now - state.lastTradeTimestamp) / 1000;
  if (inactivitySecs >= EVICT_INACTIVITY_SECONDS) {
    return true;
  }

  // ── Rule 3: Max age ───────────────────────────────────────────────────────
  const ageSecs = (now - state.info.creation_timestamp) / 1000;
  if (ageSecs >= EVICT_MAX_AGE_HOURS * 3_600) {
    return true;
  }

  // ── Rule 4: Post-graduation completion ───────────────────────────────────
  if (state.graduated) {
    const post1hDone    = state.snapshotFired.has("time_1h_post");
    const highestUsd    = POST_MIGRATION_USD_TRIGGERS[POST_MIGRATION_USD_TRIGGERS.length - 1];
    const topTrigger    = triggerNameUsdPost(highestUsd);
    const topMcapDone   = state.snapshotFired.has(topTrigger);

    if (post1hDone || topMcapDone) {
      return true;
    }
  }

  return false;
}
