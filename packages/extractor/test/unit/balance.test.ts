/**
 * test/unit/balance.test.ts
 * Tests for wallet balance ledger accuracy via applyTrade() and applyTransfer().
 */
import { describe, it, expect } from "vitest";
import { buildInitialTokenState, applyTrade, applyTransfer } from "../../src/tokenState";
import { RawEvent, RawTransferItem } from "../../src/types";
import { DUST_TOKEN_BALANCE } from "../../src/constants";

const SOL_PRICE = 150;
const MINT      = "BALANCE_TEST_MINT_111111111111111111111";

function makeCreate(): RawEvent {
  return {
    txType: "create", mint: MINT, pool: "pump",
    name: "T", symbol: "T", timestamp: 1_000_000, block: 1,
    price: 0.000000028, marketCapSol: 28, supply: 1_000_000_000,
    decimals: 6, initialBuy: 0, solAmount: 0,
    mayhemMode: false, vSolInBondingCurve: 30,
    txSigner: "CREATOR",
  };
}

function makeBuy(wallet: string, tokens: number, sol: number, ts = 1_001_000): RawEvent {
  return {
    txType: "buy", mint: MINT, pool: "pump", txSigner: wallet,
    timestamp: ts, block: 2, tokenAmount: tokens, solAmount: sol,
    price: 0.000000028, marketCapSol: 28, vSolInBondingCurve: 30,
  };
}

function makeSell(wallet: string, tokens: number, sol: number, ts = 1_002_000): RawEvent {
  return {
    txType: "sell", mint: MINT, pool: "pump", txSigner: wallet,
    timestamp: ts, block: 3, tokenAmount: tokens, solAmount: sol,
    price: 0.000000028, marketCapSol: 28, vSolInBondingCurve: 30,
  };
}

function makeTransfer(from: string, to: string, amount: number): RawTransferItem {
  return { from, to, amount, isSolana: false, mint: MINT };
}

// ─── TESTS ───────────────────────────────────────────────────────────────────

describe("Wallet balance ledger", () => {

  it("buy increases wallet balance", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 1_000_000, 0.03), SOL_PRICE);

    expect(state.walletBalances.get("WALLET_A")).toBe(1_000_000);
  });

  it("sell decreases wallet balance", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 1_000_000, 0.03), SOL_PRICE);
    applyTrade(state, makeSell("WALLET_A", 400_000, 0.01), SOL_PRICE);

    expect(state.walletBalances.get("WALLET_A")).toBe(600_000);
  });

  it("wallet removed from map when balance falls to zero", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 1_000_000, 0.03), SOL_PRICE);
    // Sell all 1_000_000 tokens → balance = 0 < DUST_TOKEN_BALANCE → deleted
    applyTrade(state, makeSell("WALLET_A", 1_000_000, 0.03), SOL_PRICE);

    expect(state.walletBalances.has("WALLET_A")).toBe(false);
  });

  it("wallet is NOT removed when balance stays at exactly DUST_TOKEN_BALANCE", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 1_000_000, 0.03), SOL_PRICE);
    applyTrade(state, makeSell("WALLET_A", 1_000_000 - DUST_TOKEN_BALANCE, 0.03), SOL_PRICE);

    expect(state.walletBalances.get("WALLET_A")).toBe(DUST_TOKEN_BALANCE);
  });

  it("sell cannot produce negative balance — floors at 0 then removes entry", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 500_000, 0.01), SOL_PRICE);
    // Try to sell more than wallet has
    applyTrade(state, makeSell("WALLET_A", 999_999, 0.01), SOL_PRICE);

    // Should be deleted (floored to 0, which is below dust threshold)
    expect(state.walletBalances.has("WALLET_A")).toBe(false);
  });

  it("transfer correctly moves tokens from sender to receiver", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 1_000_000, 0.03), SOL_PRICE);

    applyTransfer(state, makeTransfer("WALLET_A", "WALLET_B", 400_000));

    expect(state.walletBalances.get("WALLET_A")).toBe(600_000);
    expect(state.walletBalances.get("WALLET_B")).toBe(400_000);
  });

  it("transfer records transferred_out_pct on the sender", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 100_000_000, 3.0), SOL_PRICE);

    applyTransfer(state, makeTransfer("WALLET_A", "WALLET_B", 10_000_000));  // 1% of supply

    const split = state.walletTransferredOut.get("WALLET_A");
    expect(split).toBeDefined();
    expect(split!.count).toBe(1);
    expect(split!.pct).toBeCloseTo(0.01, 5);   // 10M / 1B = 1%
  });

  it("SOL transfer (isSolana=true) is ignored", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 1_000_000, 0.03), SOL_PRICE);

    applyTransfer(state, { from: "WALLET_A", to: "WALLET_B", amount: 500_000, isSolana: true, mint: MINT });

    // Balance unchanged — SOL transfer should be skipped
    expect(state.walletBalances.get("WALLET_A")).toBe(1_000_000);
    expect(state.walletBalances.has("WALLET_B")).toBe(false);
  });

  it("unique_wallets tracks all distinct trading wallets", () => {
    const state = buildInitialTokenState(makeCreate(), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 1_000_000, 0.03, 1_001_000), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_B", 1_000_000, 0.03, 1_002_000), SOL_PRICE);
    applyTrade(state, makeBuy("WALLET_A", 500_000, 0.015, 1_003_000), SOL_PRICE);  // repeat wallet

    expect(state.vol.unique_wallets).toBe(2);  // A and B, not 3
  });
});
