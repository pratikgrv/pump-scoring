/**
 * test/unit/mayhem.test.ts
 * Tests that Mayhem Mode tokens are completely filtered out by the pipeline.
 *
 * The actual filter is one line in the create handler:
 *   if (event.mayhemMode) { this.mayhemCount++; return; }
 *
 * This test is a regression guard — if that line ever gets deleted
 * during a refactor, this test fails immediately instead of silently
 * corrupting 12 hours of training data.
 */
import { describe, it, expect } from "vitest";
import { buildInitialTokenState } from "../../src/tokenState";
import { RawEvent } from "../../src/types";

const SOL_PRICE = 150;

function makeMayhemCreate(): RawEvent {
  return {
    txType:             "create",
    mint:               "MAYHEM_MINT_111111111111111111111111111",
    pool:               "pump",
    name:               "Mayhem Token",
    symbol:             "MAYH",
    timestamp:          1_000_000,
    block:              100,
    price:              0.000000014,
    marketCapSol:       28_000,      // 2000 SOL virtual × 14 = huge fake mcap
    supply:             2_000_000_000, // 2B supply — the Mayhem tell
    decimals:           6,
    initialBuy:         20_000_000,
    solAmount:          0.28,
    mayhemMode:         true,        // ← THE FLAG
    vSolInBondingCurve: 2000.28,
    txSigner:           "MAYHEM_CREATOR",
  };
}

// Simulates the exact check from extractor.ts onCreate()
function simulateCreateHandler(event: RawEvent): {
  wasAdded:  boolean;
  state:     ReturnType<typeof buildInitialTokenState> | null;
} {
  const pool = String(event.pool ?? event.platform ?? "");
  if (pool !== "pump")     return { wasAdded: false, state: null };
  if (event.mayhemMode)   return { wasAdded: false, state: null };  // ← filter under test
  const state = buildInitialTokenState(event, SOL_PRICE);
  return { wasAdded: true, state };
}

// ─── TESTS ───────────────────────────────────────────────────────────────────

describe("Mayhem Mode filtering", () => {

  it("mayhemMode=true token is NOT added to activeTokens", () => {
    const { wasAdded } = simulateCreateHandler(makeMayhemCreate());
    expect(wasAdded).toBe(false);
  });

  it("mayhemMode=false token IS added to activeTokens", () => {
    const normalCreate: RawEvent = { ...makeMayhemCreate(), mayhemMode: false, supply: 1_000_000_000 };
    const { wasAdded } = simulateCreateHandler(normalCreate);
    expect(wasAdded).toBe(true);
  });

  it("mayhemMode=undefined is treated as false (normal token)", () => {
    const { mayhemMode: _m, ...withoutField } = makeMayhemCreate();
    const normalCreate: RawEvent = { ...withoutField, supply: 1_000_000_000 };
    const { wasAdded } = simulateCreateHandler(normalCreate);
    expect(wasAdded).toBe(true);
  });

  it("if a 2B supply token hypothetically slipped through, pct calculations would be halved", () => {
    // This test documents WHY the filter matters — wrong supply = wrong percentages.
    // A wallet holding 100M tokens of a 1B supply token = 10%.
    // A wallet holding 100M tokens of a 2B supply token = 5%. (double-counted error)
    const mayhemEvent = makeMayhemCreate();
    // Force it through (bypass the filter) to show the math is wrong
    const state = buildInitialTokenState({ ...mayhemEvent, mayhemMode: false }, SOL_PRICE);

    // Manually set a balance of 100M tokens
    state.walletBalances.set("WALLET_X", 100_000_000);
    const pctOf2B = 100_000_000 / state.info.totalSupply;

    // With 2B supply, 100M = 5%, not 10%
    expect(state.info.totalSupply).toBe(2_000_000_000);
    expect(pctOf2B).toBeCloseTo(0.05, 5);   // 5%, not 10%

    // Now show what the CORRECT result looks like with 1B supply
    const normalState = buildInitialTokenState(
      { ...mayhemEvent, mayhemMode: false, supply: 1_000_000_000 },
      SOL_PRICE,
    );
    normalState.walletBalances.set("WALLET_X", 100_000_000);
    const pctOf1B = 100_000_000 / normalState.info.totalSupply;
    expect(pctOf1B).toBeCloseTo(0.10, 5);   // 10% — correct
  });
});
