/**
 * test/unit/snapshots.test.ts
 * Tests for evaluateTriggers() and fireMigrationSnapshot().
 * Verifies trigger fire-once semantics, correct USD mcap thresholds, and
 * post-migration trigger isolation.
 */
import { describe, it, expect } from "vitest";
import * as fs from "fs";
import { buildInitialTokenState, applyTrade, applyMigration } from "../../src/tokenState";
import { evaluateTriggers, fireMigrationSnapshot } from "../../src/snapshotEngine";
import { RawEvent, SnapshotData, TokenState } from "../../src/types";
import {
  PRE_MIGRATION_TIME_TRIGGERS_SECONDS,
  PRE_MIGRATION_USD_TRIGGERS,
  POST_MIGRATION_USD_TRIGGERS,
} from "../../src/constants";

const SOL_PRICE = 150;
const MINT      = "SNAPSHOT_TEST_MINT_1111111111111111111";

// ─── HELPERS ─────────────────────────────────────────────────────────────────

function makeCreate(overrides: Partial<RawEvent> = {}): RawEvent {
  return {
    txType: "create", mint: MINT, pool: "pump",
    name: "T", symbol: "T", timestamp: 1_000_000, block: 1,
    price: 0.000000028, marketCapSol: 28, supply: 1_000_000_000,
    decimals: 6, initialBuy: 0, solAmount: 0,
    mayhemMode: false, vSolInBondingCurve: 30, txSigner: "CREATOR",
    ...overrides,
  };
}

/** Capture snapshots written to a fake WriteStream */
function makeFakeStream(): { stream: fs.WriteStream; snapshots: SnapshotData[] } {
  const snapshots: SnapshotData[] = [];
  const stream = {
    write(data: string) {
      snapshots.push(JSON.parse(data.trim()) as SnapshotData);
      return true;
    },
  } as unknown as fs.WriteStream;
  return { stream, snapshots };
}

function callTriggers(state: TokenState, ts: number, block = 1): {
  stream: fs.WriteStream;
  snapshots: SnapshotData[];
} {
  const { stream, snapshots } = makeFakeStream();
  evaluateTriggers(state, ts, block, SOL_PRICE, stream);
  return { stream, snapshots };
}

// ─── TESTS ───────────────────────────────────────────────────────────────────

describe("Snapshot trigger logic", () => {

  // ── Time triggers ───────────────────────────────────────────────────────────

  describe("Pre-migration time triggers", () => {
    it("time_1m_pre fires when elapsed >= 60s", () => {
      const creationTs = 1_000_000;
      const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);
      const { snapshots } = callTriggers(state, creationTs + 60_001);

      const fired = snapshots.map(s => s.trigger_type);
      // Actual trigger name from triggerNameTimePre(60) = "time_1m"
      expect(fired).toContain("time_1m");
    });

    it("time_1m_pre does NOT fire before 60s", () => {
      const creationTs = 1_000_000;
      const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);
      const { snapshots } = callTriggers(state, creationTs + 59_999);

      const fired = snapshots.map(s => s.trigger_type);
      expect(fired).not.toContain("time_1m");
    });

    it("each time trigger fires exactly once even if evaluateTriggers called many times", () => {
      const creationTs = 1_000_000;
      const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);

      const allSnaps: SnapshotData[] = [];
      const fakeStream = {
        write(data: string) { allSnaps.push(JSON.parse(data.trim()) as SnapshotData); return true; },
      } as unknown as fs.WriteStream;

      // Call 10 times at 16min (past all 3 time triggers: time_1m, time_5m, time_15m)
      for (let i = 0; i < 10; i++) {
        evaluateTriggers(state, creationTs + 960_000, 1, SOL_PRICE, fakeStream);
      }

      const timeTriggers = allSnaps.filter(s => s.trigger_type.startsWith("time_"));
      // Should have fired 3 time triggers exactly once each
      expect(timeTriggers.length).toBe(PRE_MIGRATION_TIME_TRIGGERS_SECONDS.length);
    });
  });

  // ── USD mcap triggers (pre-migration) ────────────────────────────────────────

  describe("Pre-migration USD mcap triggers", () => {
    it("usd_10k_pre fires when mcap crosses $10k", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      // Push mcap to $10,001 (66.67 SOL × $150)
      state.vol.current_mcap_usd = 10_001;

      const { snapshots } = callTriggers(state, 1_100_000);
      // Actual trigger name from triggerNameUsdPre(10000) = "usd_10k"
      expect(snapshots.map(s => s.trigger_type)).toContain("usd_10k");
    });

    it("usd_10k_pre does NOT fire when mcap is $9,999", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      state.vol.current_mcap_usd = 9_999;

      const { snapshots } = callTriggers(state, 1_100_000);
      expect(snapshots.map(s => s.trigger_type)).not.toContain("usd_10k");
    });

    it("mcap trigger fires at first crossing only — not again if called twice", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      state.vol.current_mcap_usd = 10_001;

      const { stream, snapshots } = makeFakeStream();
      evaluateTriggers(state, 1_100_000, 1, SOL_PRICE, stream);
      evaluateTriggers(state, 1_100_001, 1, SOL_PRICE, stream);  // again

      const count = snapshots.filter(s => s.trigger_type === "usd_10k").length;
      expect(count).toBe(1);  // exactly once
    });

    it("pre-migration triggers do NOT fire after token graduates", () => {
      const creationTs = 1_000_000;
      const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);

      // Graduate the token
      state.graduated = true;
      state.vol.current_mcap_usd = 70_000;  // crossing graduation threshold

      const { snapshots } = callTriggers(state, creationTs + 61_000);
      const preSnapshots = snapshots.filter(s => s.trigger_type.endsWith("_pre"));
      expect(preSnapshots.length).toBe(0);
    });
  });

  // ── Post-migration triggers ──────────────────────────────────────────────────

  describe("Post-migration triggers", () => {
    it("usd_post_100k fires when graduated and mcap >= $100k", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      state.graduated = true;
      state.migrationTimestamp = 1_000_000;
      state.vol.current_mcap_usd = 100_001;

      const { snapshots } = callTriggers(state, 1_100_000);
      expect(snapshots.map(s => s.trigger_type)).toContain("usd_post_100k");
    });

    it("usd_post_100k does NOT fire for non-graduated token at $100k mcap", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      state.graduated = false;
      state.vol.current_mcap_usd = 100_001;

      const { snapshots } = callTriggers(state, 1_100_000);
      expect(snapshots.map(s => s.trigger_type)).not.toContain("usd_post_100k");
    });

    it("time_1h_post fires 1 hour after migration", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      state.graduated = true;
      state.migrationTimestamp = 1_000_000;
      state.vol.current_mcap_usd = 75_000;  // above 69k but below 100k

      // 1 hour after migration
      const { snapshots } = callTriggers(state, 1_000_000 + 3_601_000);
      expect(snapshots.map(s => s.trigger_type)).toContain("time_1h_post");
    });
  });

  // ── Migration snapshot ────────────────────────────────────────────────────────

  describe("fireMigrationSnapshot()", () => {
    it("fires the migration snapshot and marks trigger as fired", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      state.graduated = true;
      state.migrationTimestamp = 1_100_000;

      const { stream, snapshots } = makeFakeStream();
      fireMigrationSnapshot(state, 1_100_000, 200, SOL_PRICE, stream);

      expect(snapshots.length).toBe(1);
      expect(snapshots[0].trigger_type).toBe("migration");
      expect(state.snapshotFired.has("migration")).toBe(true);
    });

    it("migration trigger cannot be fired twice via evaluateTriggers after fireMigrationSnapshot", () => {
      const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
      state.graduated = true;
      state.migrationTimestamp = 1_100_000;
      state.vol.current_mcap_usd = 69_001;

      const allSnaps: SnapshotData[] = [];
      const stream = {
        write(d: string) { allSnaps.push(JSON.parse(d.trim()) as SnapshotData); return true; },
      } as unknown as fs.WriteStream;

      fireMigrationSnapshot(state, 1_100_000, 200, SOL_PRICE, stream);
      // Now call evaluateTriggers — migration should not fire again
      evaluateTriggers(state, 1_100_001, 201, SOL_PRICE, stream);

      const migrationSnaps = allSnaps.filter(s => s.trigger_type === "migration");
      expect(migrationSnaps.length).toBe(1);
    });
  });
});
