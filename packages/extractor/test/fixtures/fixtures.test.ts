/**
 * ============================================================================
 * test/fixtures/fixtures.test.ts
 * ============================================================================
 * Vitest integration tests driven by the fixture JSON files in this directory.
 *
 * Each fixture file defines:
 *   - scenario:  human-readable description
 *   - expect:    what the pipeline should produce
 *   - events:    the raw event stream to feed in
 *
 * This runner feeds each fixture's events through the EXACT same pipeline
 * code as the main extractor (no special test paths), then asserts the
 * `expect` block.
 * ============================================================================
 */

import * as fs   from "fs";
import * as path from "path";
import { describe, it, expect, beforeEach } from "vitest";

import { RawEvent, TokenState, SnapshotData } from "../../src/types";
import { safeString, safeNumber }             from "../../src/helpers";
import { SolPriceTracker }                    from "../../src/solPrice";
import {
  buildInitialTokenState,
  applyTrade,
  applyTransfer,
  applyMigration,
}                                              from "../../src/tokenState";
import { evaluateTriggers, fireMigrationSnapshot } from "../../src/snapshotEngine";
import { shouldEvict }                         from "../../src/eviction";

// ─── TYPES ───────────────────────────────────────────────────────────────────

interface FixtureExpect {
  snapshotTriggers?:     string[];
  snapshotCount?:        number;
  evicted?:              boolean;
  graduated?:            boolean;
  activeTokensCount?:    number;
  firstSnapshot?:        Record<string, unknown>;
  mcapNotCorruptedByExternalPool?: boolean;
}

interface FixtureFile {
  scenario:    string;
  expect:      FixtureExpect;
  solPriceUsd?: number;
  events:      RawEvent[];
}

// ─── PIPELINE RUNNER ─────────────────────────────────────────────────────────

function runFixture(fixture: FixtureFile): {
  snapshots:          SnapshotData[];
  activeTokens:       Map<string, TokenState>;
  evictedMints:       Set<string>;
} {
  const activeTokens = new Map<string, TokenState>();
  const evictedMints = new Set<string>();
  const snapshots:    SnapshotData[] = [];

  // Fixed SOL price — use fixture override or 150 USD
  const fixedSolPrice = fixture.solPriceUsd ?? 150;
  const solPrice = new SolPriceTracker();
  // Override: monkey-patch getPrice to return the fixed value
  (solPrice as any).getPrice = () => fixedSolPrice;

  // Fake write stream that captures snapshots
  const outStream = {
    write(data: string): boolean {
      snapshots.push(JSON.parse(data.trim()) as SnapshotData);
      return true;
    },
  } as unknown as fs.WriteStream;

  for (const event of fixture.events) {
    // Skip _comment fields
    const txType = safeString(event.txType ?? event.action);

    if (txType === "create") {
      const mint = safeString(event.mint);
      if (!mint) continue;
      const pool = safeString(event.pool ?? event.platform);
      if (pool !== "pump") continue;
      if (event.mayhemMode) continue;   // ← the filter under test in mayhem fixture
      if (activeTokens.has(mint)) continue;  // duplicate create
      const state = buildInitialTokenState(event, fixedSolPrice);
      activeTokens.set(mint, state);

    } else if (txType === "buy" || txType === "sell") {
      const mint  = safeString(event.mint);
      const state = activeTokens.get(mint);
      if (!state) continue;
      const ts    = safeNumber(event.timestamp);
      const block = safeNumber(event.block);
      const result = applyTrade(state, event, fixedSolPrice);
      if (result === "qualified") {
        evaluateTriggers(state, ts, block, fixedSolPrice, outStream);
      }
      if (shouldEvict(state, ts)) {
        activeTokens.delete(mint);
        evictedMints.add(mint);
      }

    } else if (txType === "transfer") {
      const transfers = event.transfers;
      if (!Array.isArray(transfers)) continue;
      const ts    = safeNumber(event.timestamp);
      const block = safeNumber(event.block);
      for (const t of transfers) {
        const mint  = safeString(t.mint);
        const state = activeTokens.get(mint);
        if (!state) continue;
        const applied = applyTransfer(state, t);
        if (!applied) continue;
        evaluateTriggers(state, ts, block, fixedSolPrice, outStream);
        if (shouldEvict(state, ts)) {
          activeTokens.delete(mint);
          evictedMints.add(mint);
        }
      }

    } else if (txType === "migrate") {
      const mint  = safeString(event.mint);
      const state = activeTokens.get(mint);
      if (!state) continue;
      const ts    = safeNumber(event.timestamp);
      const block = safeNumber(event.block);
      applyMigration(state, event, fixedSolPrice);
      fireMigrationSnapshot(state, ts, block, fixedSolPrice, outStream);
      evaluateTriggers(state, ts, block, fixedSolPrice, outStream);
      if (shouldEvict(state, ts)) {
        activeTokens.delete(mint);
        evictedMints.add(mint);
      }
    }
  }

  return { snapshots, activeTokens, evictedMints };
}

// ─── FIXTURE LOADER ──────────────────────────────────────────────────────────

const FIXTURE_DIR = path.join(__dirname);

function loadFixtures(): Array<{ name: string; fixture: FixtureFile }> {
  return fs
    .readdirSync(FIXTURE_DIR)
    .filter(f => f.endsWith(".json"))   // only .json — skip fixtures.test.ts itself
    .map(f => ({
      name: f.replace(".json", ""),
      fixture: JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, f), "utf-8")) as FixtureFile,
    }));
}

// ─── TESTS ───────────────────────────────────────────────────────────────────

const fixtures = loadFixtures();

describe("Fixture integration tests", () => {
  for (const { name, fixture } of fixtures) {
    describe(name, () => {
      let result: ReturnType<typeof runFixture>;

      beforeEach(() => {
        result = runFixture(fixture);
      });

      it(`scenario: ${fixture.scenario}`, () => {
        // ── Snapshot count ───────────────────────────────────────────────────
        if (fixture.expect.snapshotCount !== undefined) {
          expect(result.snapshots.length, "snapshot count").toBe(fixture.expect.snapshotCount);
        }

        // ── Exact trigger set ────────────────────────────────────────────────
        if (fixture.expect.snapshotTriggers !== undefined) {
          const actualTriggers = result.snapshots.map(s => s.trigger_type);
          expect(actualTriggers, "snapshot triggers").toEqual(fixture.expect.snapshotTriggers);
        }

        // ── Eviction ─────────────────────────────────────────────────────────
        if (fixture.expect.evicted !== undefined) {
          const anyEvicted = result.evictedMints.size > 0;
          expect(anyEvicted, "evicted").toBe(fixture.expect.evicted);
        }

        // ── activeTokens count ───────────────────────────────────────────────
        if (fixture.expect.activeTokensCount !== undefined) {
          expect(result.activeTokens.size, "activeTokens count").toBe(fixture.expect.activeTokensCount);
        }

        // ── Graduated flag ───────────────────────────────────────────────────
        if (fixture.expect.graduated !== undefined) {
          const anyGraduated = [...result.activeTokens.values()].some(s => s.graduated);
          expect(anyGraduated, "any token graduated").toBe(fixture.expect.graduated);
        }

        // ── First snapshot assertions ─────────────────────────────────────────
        if (fixture.expect.firstSnapshot && result.snapshots.length > 0) {
          const snap = result.snapshots[0];
          const fe = fixture.expect.firstSnapshot;

          if (fe.first_70_completed !== undefined)
            expect(snap.first_70_completed, "first_70_completed").toBe(fe.first_70_completed);

          if (typeof fe.first70Length === "number")
            expect(snap.first_70_wallets.length, "first70 length").toBe(fe.first70Length);

          if (typeof fe.total_buys === "number")
            expect(snap.volume_activity.total_buys, "total_buys").toBe(fe.total_buys);

          if (typeof fe.total_sells === "number")
            expect(snap.volume_activity.total_sells, "total_sells").toBe(fe.total_sells);

          if (typeof fe.buy_volume_sol === "number")
            expect(snap.volume_activity.buy_volume_sol, "buy_volume_sol").toBe(fe.buy_volume_sol);

          if (typeof fe.creation_block === "number")
            expect(snap.creation_block, "creation_block").toBe(fe.creation_block);

          if (typeof fe.bundledWallets === "number") {
            const bundledCount = snap.first_70_wallets.filter(w => w.bundled).length;
            expect(bundledCount, "bundled wallet count").toBe(fe.bundledWallets);
          }

          if (fe.allBundled === true) {
            const allBundled = snap.first_70_wallets.every(w => w.bundled);
            expect(allBundled, "all wallets bundled").toBe(true);
          }

          if (fe.senderTransferredOut === true) {
            const sender = snap.first_70_wallets.find(
              w => w.wallet_addr === "SPLITTER_WALLET_7777777777777777777777777"
            );
            if (sender) {
              expect(sender.transferred_out_pct, "sender transferred_out_pct").toBeGreaterThan(0);
            }
          }

          if (fe.receiversViaTransfer === true) {
            const subWallets = snap.top_holders.filter(h =>
              h.wallet_addr.startsWith("SUB_WALLET_")
            );
            expect(subWallets.length, "sub wallet count in top_holders").toBeGreaterThan(0);
            const allViaTransfer = subWallets.every(h => h.received_via_transfer);
            expect(allViaTransfer, "receivers via transfer").toBe(true);
          }
        }

        // ── External pool must not corrupt mcap ──────────────────────────────
        if (fixture.expect.mcapNotCorruptedByExternalPool) {
          const postMigSnap = result.snapshots.find(s => s.trigger_type === "usd_post_100k");
          if (postMigSnap) {
            // mcap at usd_post_100k should be ~$100k, NOT the raydium garbage value of 9999000 SOL
            expect(postMigSnap.current_mcap_usd, "mcap not corrupted by external pool")
              .toBeLessThan(1_000_000); // should be ~$100k, not $1.5B
          }
        }
      });
    });
  }
});
