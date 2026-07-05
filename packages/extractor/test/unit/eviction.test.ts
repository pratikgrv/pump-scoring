/**
 * test/unit/eviction.test.ts
 * Tests for shouldEvict() in isolation.
 * Uses synthetic TokenState objects — no file I/O, no real events.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { shouldEvict } from "../../src/eviction";
import { TokenState }  from "../../src/types";
import {
  EVICT_INACTIVITY_SECONDS,
  EVICT_MAX_AGE_HOURS,
  EVICT_MIN_HOURLY_SOL,
} from "../../src/constants";

// ─── HELPERS ─────────────────────────────────────────────────────────────────

/** Build a minimal TokenState for eviction testing. */
function makeState(overrides: Partial<{
  creationTs:       number;
  lastTradeTs:      number;
  hourlyCycleStart: number;
  hourlyVolAccSol:  number;
  graduated:        boolean;
  snapshotFired:    string[];
}>): TokenState {
  const now = 1_000_000; // base timestamp (ms)
  return {
    info: {
      mint:                 "TEST",
      name:                 "Test",
      symbol:               "TST",
      decimals:             6,
      creation_block:       1,
      creation_timestamp:   overrides.creationTs ?? now,
      init_price_sol:       0,
      init_mcap_sol:        0,
      init_mcap_usd:        0,
      init_creator_buy_pct: 0,
      totalSupply:          1_000_000_000,
      mayhemMode:           false,
    },
    first70: {
      completed:                    false,
      trades:                       [],
      total_bundled_pct:            0,
      bundled_still_holding_pct:    0,
      non_bundled_still_holding_pct: 0,
      bundled_transferred_out_pct:  0,
    },
    vol: {
      total_buys:              0,
      total_sells:             0,
      buy_volume_sol:          0,
      sell_volume_sol:         0,
      unique_wallets:          0,
      avg_trade_size_sol:      0,
      current_price_sol:       0,
      current_mcap_sol:        0,
      current_mcap_usd:        0,
      total_transfers:         0,
      transfer_volume_pct:     0,
      transfer_to_trade_ratio: 0,
    },
    walletBalances:       new Map(),
    walletTransferredOut: new Map(),
    uniqueWalletsSet:     new Set(),
    snapshotFired:        new Set(overrides.snapshotFired ?? []),
    currentVirtualSolInPool: 30,
    graduated:            overrides.graduated ?? false,
    migrationMcapSol:     0,
    migrationMcapUsd:     0,
    migrationTimestamp:   0,
    lastTradeTimestamp:   overrides.lastTradeTs      ?? now,
    hourlyCycleStart:     overrides.hourlyCycleStart ?? now,
    hourlyVolAccSol:      overrides.hourlyVolAccSol  ?? 0,
  };
}

const SEC = 1000; // ms per second

// ─── TESTS ───────────────────────────────────────────────────────────────────

describe("shouldEvict()", () => {

  // ── Rule 1: Hourly volume floor ─────────────────────────────────────────────

  describe("Rule 1 — Hourly volume floor", () => {
    it("evicts when 1h elapsed and volume < 1 SOL", () => {
      const creationTs = 1_000_000;
      const state = makeState({ creationTs, hourlyCycleStart: creationTs, hourlyVolAccSol: 0.04 });
      const now = creationTs + (EVICT_INACTIVITY_SECONDS * SEC);

      expect(shouldEvict(state, now)).toBe(true);
    });

    it("does NOT evict when 1h elapsed but volume >= 1 SOL — resets cycle", () => {
      const creationTs = 1_000_000;
      const state = makeState({
        creationTs,
        hourlyCycleStart:  creationTs,
        lastTradeTs:       creationTs + (EVICT_INACTIVITY_SECONDS * SEC),
        hourlyVolAccSol:   1.5,
      });
      const now = creationTs + (EVICT_INACTIVITY_SECONDS * SEC);

      expect(shouldEvict(state, now)).toBe(false);
      // Verify cycle was reset
      expect(state.hourlyVolAccSol).toBe(0);
      expect(state.hourlyCycleStart).toBe(now);
    });

    it("evicts in second hour when volume was sufficient in hour 1 but not hour 2", () => {
      const creationTs = 1_000_000;
      const hour = EVICT_INACTIVITY_SECONDS * SEC;

      const state = makeState({
        creationTs,
        hourlyCycleStart:  creationTs,
        lastTradeTs:       creationTs + hour,
        hourlyVolAccSol:   1.5,   // hour 1 was fine
      });

      // End of hour 1 — volume ok, cycle resets
      const endHour1 = creationTs + hour;
      expect(shouldEvict(state, endHour1)).toBe(false);
      // Now simulate hour 2 with low volume
      state.hourlyVolAccSol = 0.3;
      state.lastTradeTimestamp = endHour1 + hour;
      const endHour2 = endHour1 + hour;
      expect(shouldEvict(state, endHour2)).toBe(true);
    });
  });

  // ── Rule 2: Absolute inactivity ─────────────────────────────────────────────

  describe("Rule 2 — Absolute inactivity", () => {
    it("evicts when no trade for >= 1 hour", () => {
      const creationTs = 1_000_000;
      // Give enough volume that Rule 1 doesn't trigger
      const state = makeState({
        creationTs,
        hourlyCycleStart:  creationTs,
        lastTradeTs:       creationTs,       // last trade = creation
        hourlyVolAccSol:   999,              // massive volume — Rule 1 won't fire
      });
      const now = creationTs + (EVICT_INACTIVITY_SECONDS * SEC);

      // Rule 1: 1h elapsed AND volume 999 >= 1 SOL → resets cycle
      // Rule 2: inactivity = (now - creationTs) = exactly 3600s → evict
      expect(shouldEvict(state, now)).toBe(true);
    });

    it("does NOT evict when last trade was 59 minutes ago", () => {
      const creationTs = 1_000_000;
      const state = makeState({
        creationTs,
        hourlyCycleStart:  creationTs,
        lastTradeTs:       creationTs + ((EVICT_INACTIVITY_SECONDS - 60) * SEC),
        hourlyVolAccSol:   0.5,
      });
      // Only 59 minutes elapsed since creation — both rules should NOT fire
      const now = creationTs + ((EVICT_INACTIVITY_SECONDS - 1) * SEC);
      expect(shouldEvict(state, now)).toBe(false);
    });
  });

  // ── Rule 3: Max age ─────────────────────────────────────────────────────────

  describe("Rule 3 — Max age", () => {
    it("evicts when token is older than EVICT_MAX_AGE_HOURS", () => {
      const creationTs = 1_000_000;
      const state = makeState({
        creationTs,
        hourlyCycleStart: 1_000_000 + ((EVICT_MAX_AGE_HOURS - 1) * 3_600 * SEC), // recent cycle
        lastTradeTs:      1_000_000 + ((EVICT_MAX_AGE_HOURS - 1) * 3_600 * SEC), // recent trade
        hourlyVolAccSol:  999,   // massive volume so Rules 1+2 don't fire
      });
      const now = creationTs + (EVICT_MAX_AGE_HOURS * 3_600 * SEC);

      expect(shouldEvict(state, now)).toBe(true);
    });

    it("does NOT evict at exactly (max_age - 1) hours", () => {
      const creationTs = 1_000_000;
      const almostOld  = (EVICT_MAX_AGE_HOURS - 1) * 3_600 * SEC;
      const state = makeState({
        creationTs,
        hourlyCycleStart: creationTs + almostOld,
        lastTradeTs:      creationTs + almostOld,
        hourlyVolAccSol:  999,
      });
      const now = creationTs + almostOld;
      expect(shouldEvict(state, now)).toBe(false);
    });
  });

  // ── Rule 4: Post-graduation done ─────────────────────────────────────────────

  describe("Rule 4 — Post-graduation completion", () => {
    it("evicts graduated token that fired time_1h_post", () => {
      const creationTs = 1_000_000;
      const state = makeState({
        creationTs,
        hourlyCycleStart: creationTs,
        lastTradeTs:      creationTs,
        hourlyVolAccSol:  999,
        graduated:        true,
        snapshotFired:    ["time_1h_post"],
      });
      expect(shouldEvict(state, creationTs + 10)).toBe(true);
    });

    it("evicts graduated token that fired the top USD post trigger", () => {
      const creationTs = 1_000_000;
      const state = makeState({
        creationTs,
        hourlyCycleStart: creationTs,
        lastTradeTs:      creationTs,
        hourlyVolAccSol:  999,
        graduated:        true,
      // Actual name from triggerNameUsdPost(5_000_000) = "usd_post_5m"
        snapshotFired:    ["usd_post_5m"],
      });
      expect(shouldEvict(state, creationTs + 10)).toBe(true);
    });

    it("does NOT evict graduated token that hasn't fired completion triggers yet", () => {
      const creationTs = 1_000_000;
      const state = makeState({
        creationTs,
        hourlyCycleStart: creationTs,
        lastTradeTs:      creationTs,
        hourlyVolAccSol:  999,
        graduated:        true,
        snapshotFired:    ["migration", "usd_post_100k"],  // not done yet
      });
      expect(shouldEvict(state, creationTs + 10)).toBe(false);
    });
  });
});
