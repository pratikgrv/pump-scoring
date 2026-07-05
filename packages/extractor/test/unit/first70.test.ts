/**
 * test/unit/first70.test.ts
 * Tests for the first-70 early buyer tracking logic.
 * Uses buildInitialTokenState + applyTrade to drive state, then asserts first70 fields.
 */
import { describe, it, expect } from "vitest";
import { buildInitialTokenState, applyTrade } from "../../src/tokenState";
import { RawEvent } from "../../src/types";
import { MIN_TRADE_SOL, BUNDLE_WINDOW_MS } from "../../src/constants";

const SOL_PRICE = 150;
const MINT      = "FIRST70_TEST_MINT_11111111111111111111111";
const SUPPLY    = 1_000_000_000;

// ─── HELPERS ─────────────────────────────────────────────────────────────────

function makeCreate(overrides: Partial<RawEvent> = {}): RawEvent {
  return {
    txType:              "create",
    mint:                MINT,
    pool:                "pump",
    name:                "Test Token",
    symbol:              "TST",
    timestamp:           1_000_000,
    block:               100,
    price:               0.000000028,
    marketCapSol:        28,
    supply:              SUPPLY,
    decimals:            6,
    initialBuy:          0,
    solAmount:           0,
    mayhemMode:          false,
    vSolInBondingCurve:  30,
    txSigner:            "CREATOR_WALLET_111111111111111111111111",
    ...overrides,
  };
}

function makeBuy(wallet: string, solAmount: number, timestamp: number, tokenAmount = 1_000_000): RawEvent {
  return {
    txType:      "buy",
    mint:        MINT,
    pool:        "pump",
    txSigner:    wallet,
    timestamp,
    block:       Math.floor(timestamp / 1000),
    tokenAmount,
    solAmount,
    price:       0.000000028,
    marketCapSol: 28,
    vSolInBondingCurve: 30,
  };
}

// ─── TESTS ───────────────────────────────────────────────────────────────────

describe("First-70 early buyer tracking", () => {

  it("creator snipe above MIN_TRADE_SOL is entry #1 with bundled=true", () => {
    const event = makeCreate({
      initialBuy:  50_000_000,
      solAmount:   1.4,
      txSigner:    "CREATOR_W_111111111111111111111111111",
    });
    const state = buildInitialTokenState(event, SOL_PRICE);

    expect(state.first70.trades.length).toBe(1);
    expect(state.first70.trades[0].bundled).toBe(true);
    expect(state.first70.trades[0].trade_type).toBe("buy");
    expect(state.first70.trades[0].pct_of_total_supply).toBeCloseTo(0.05, 5);
  });

  it("creator snipe below MIN_TRADE_SOL is NOT added to first70", () => {
    const event = makeCreate({
      initialBuy:  1_000_000,
      solAmount:   0.001,   // < MIN_TRADE_SOL (0.005)
      txSigner:    "CREATOR_W_111111111111111111111111111",
    });
    const state = buildInitialTokenState(event, SOL_PRICE);
    expect(state.first70.trades.length).toBe(0);
    expect(state.vol.total_buys).toBe(0);
  });

  it("trade below MIN_TRADE_SOL (dust) is NOT added to first70", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    const result = applyTrade(state, makeBuy("WALLET_A", MIN_TRADE_SOL - 0.001, 1_001_000), SOL_PRICE);

    expect(result).toBe("dust");
    expect(state.first70.trades.length).toBe(0);
    expect(state.vol.total_buys).toBe(0);
  });

  it("trade at exactly MIN_TRADE_SOL is added to first70", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", MIN_TRADE_SOL, 1_001_000), SOL_PRICE);

    expect(state.first70.trades.length).toBe(1);
    expect(state.vol.total_buys).toBe(1);
  });

  it("trade within BUNDLE_WINDOW_MS of creation is marked bundled=true", () => {
    const creationTs = 1_000_000;
    const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);

    // Trade within 3ms of creation
    applyTrade(state, makeBuy("WALLET_A", 0.1, creationTs + BUNDLE_WINDOW_MS), SOL_PRICE);

    expect(state.first70.trades[0].bundled).toBe(true);
  });

  it("trade just outside BUNDLE_WINDOW_MS is NOT bundled", () => {
    const creationTs = 1_000_000;
    const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);

    // Trade 4ms after creation (> BUNDLE_WINDOW_MS of 3ms)
    applyTrade(state, makeBuy("WALLET_A", 0.1, creationTs + BUNDLE_WINDOW_MS + 1), SOL_PRICE);

    expect(state.first70.trades[0].bundled).toBe(false);
  });

  it("trade N+1 within BUNDLE_WINDOW_MS of trade N retroactively marks trade N bundled", () => {
    const creationTs = 1_000_000;
    const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);

    // Trade A at creationTs + 10ms — not bundled (far from creation)
    applyTrade(state, makeBuy("WALLET_A", 0.1, creationTs + 10), SOL_PRICE);
    expect(state.first70.trades[0].bundled).toBe(false);

    // Trade B at creationTs + 12ms — within 3ms of trade A → both become bundled
    applyTrade(state, makeBuy("WALLET_B", 0.1, creationTs + 12), SOL_PRICE);
    expect(state.first70.trades[0].bundled).toBe(true);   // retroactively marked
    expect(state.first70.trades[1].bundled).toBe(true);
  });

  it("first70 locks at exactly 70 trades — trade 71 doesn't change total_bundled_pct", () => {
    const creationTs = 1_000_000;
    const state = buildInitialTokenState(makeCreate({ timestamp: creationTs }), SOL_PRICE);

    // Add 70 qualifying trades (all non-bundled, each 1% of supply)
    for (let i = 0; i < 70; i++) {
      applyTrade(
        state,
        makeBuy(`WALLET_${i}`, 0.1, creationTs + 10_000 + i * 100, 10_000_000),
        SOL_PRICE,
      );
    }

    expect(state.first70.completed).toBe(true);
    expect(state.first70.trades.length).toBe(70);

    const lockedPct = state.first70.total_bundled_pct;

    // Trade 71 — should not change anything in first70
    applyTrade(state, makeBuy("WALLET_EXTRA", 0.5, creationTs + 20_000, 10_000_000), SOL_PRICE);

    expect(state.first70.trades.length).toBe(70);          // not 71
    expect(state.first70.total_bundled_pct).toBe(lockedPct); // locked
  });

  it("first_70_completed stays false for tokens with < 70 trades", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);

    for (let i = 0; i < 5; i++) {
      applyTrade(state, makeBuy(`WALLET_${i}`, 0.1, 1_001_000 + i * 1000), SOL_PRICE);
    }

    expect(state.first70.completed).toBe(false);
    expect(state.first70.trades.length).toBe(5);
  });
});
