/**
 * ============================================================================
 * tokenState.ts
 * ============================================================================
 * All functions that CREATE or MUTATE a single TokenState object.
 *
 * This module answers the question: "given this event, how does the token's
 * in-memory state change?"
 *
 * These functions do NOT decide when to take snapshots or when to evict —
 * that logic lives in snapshotEngine.ts and eviction.ts respectively.
 * ============================================================================
 */

import {
  TokenState, TokenStaticInfo, First70State, VolumeState,
  RawEvent, RawTransferItem, EarlyBuyerRecord,
} from "./types";
import {
  safeNumber, safeString, extractTraders, solToUsd, usdToSol,
} from "./helpers";
import {
  TOTAL_SUPPLY, BUNDLE_WINDOW_MS, MIN_TRADE_SOL, DUST_TOKEN_BALANCE,
} from "./constants";

// ─── TOKEN CREATION ───────────────────────────────────────────────────────────

/**
 * Build the initial TokenState when a `create` event arrives.
 *
 * What happens at token creation on pump.fun:
 *   1. The creator deploys the bonding curve pool.
 *   2. Optionally, the creator buys tokens IN THE SAME TRANSACTION (the "snipe").
 *   3. The `create` event in our stream carries both the pool setup AND
 *      the creator's initial buy (if any) via the `initialBuy` field.
 *
 * We treat the creator's initial buy as the first entry in the first-70 list
 * and mark it bundled=true, because it is literally in the same transaction
 * as pool creation — the ultimate bundle.
 */
export function buildInitialTokenState(
  event: RawEvent,
  solPriceUsd: number,
): TokenState {
  const mint         = safeString(event.mint);
  const creationTs   = safeNumber(event.timestamp);
  const creationBlock = safeNumber(event.block);

  // Actual token supply — 1B for normal pump.fun, 2B for Mayhem Mode.
  // CRITICAL: Must be read from the event, not hard-coded, because Mayhem Mode
  // tokens have double the supply and all percentage calculations will be wrong
  // (doubled) if we use the 1B constant.
  const tokenSupply  = safeNumber(event.supply) || TOTAL_SUPPLY;
  const isMayhemMode = !!(event.mayhemMode);

  let rawMcap = safeNumber(event.marketCapSol ?? event.marketCapQuote);
  if (rawMcap === 0) {
    const price = safeNumber(event.price);
    rawMcap = price * tokenSupply;
  }

  const isUsdQuote = event.quoteMint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

  let initPriceSol = 0;
  let initMcapSol = 0;
  let initMcapUsd = 0;

  if (isUsdQuote) {
    initMcapUsd = rawMcap;
    initMcapSol = usdToSol(initMcapUsd, solPriceUsd);
    initPriceSol = usdToSol(safeNumber(event.price), solPriceUsd);
  } else {
    initMcapSol = rawMcap;
    initMcapUsd = solToUsd(initMcapSol, solPriceUsd);
    initPriceSol = safeNumber(event.price);
  }

  // Virtual SOL in bonding curve:
  //   Normal pump.fun: starts at 30 SOL virtual
  //   Mayhem Mode:     starts at 2000 SOL virtual
  const initVirtualSol = safeNumber(event.vSolInBondingCurve ?? event.vQuoteInBondingCurve)
    || (isMayhemMode ? 2000.0 : 30.0);

  const creatorTokens = safeNumber(event.initialBuy);
  const creatorSol    = safeNumber(event.solAmount);
  const creatorBuyPct = creatorTokens / tokenSupply;   // use actual supply, not hard-coded 1B
  const traders       = extractTraders(event);
  const creator       = traders[0] ?? "";

  const info: TokenStaticInfo = {
    mint,
    name:                   safeString(event.name)   || "Unknown",
    symbol:                 safeString(event.symbol) || "???",
    decimals:               safeNumber(event.decimals) || 6,
    creation_block:         creationBlock,
    creation_timestamp:     creationTs,
    init_price_sol:         initPriceSol,
    init_mcap_sol:          initMcapSol,
    init_mcap_usd:          initMcapUsd,
    init_creator_buy_pct:   creatorBuyPct,
    totalSupply:            tokenSupply,
    mayhemMode:             isMayhemMode,
  };

  const vol: VolumeState = {
    total_buys:              0,
    total_sells:             0,
    buy_volume_sol:          0,
    sell_volume_sol:         0,
    unique_wallets:          0,
    avg_trade_size_sol:      0,
    current_price_sol:       initPriceSol,
    current_mcap_sol:        initMcapSol,
    current_mcap_usd:        initMcapUsd,
    total_transfers:         0,
    transfer_volume_pct:     0,
    transfer_to_trade_ratio: 0,
  };

  const walletBalances     = new Map<string, number>();
  const uniqueWalletsSet   = new Set<string>();
  const first70Trades: EarlyBuyerRecord[] = [];

  // ── Credit the creator's initial snipe ───────────────────────────────────
  if (creator && creatorTokens > 0) {
    walletBalances.set(creator, creatorTokens);
    uniqueWalletsSet.add(creator);

    // Only add to first-70 if the snipe was above the dust threshold.
    // A 0.001 SOL "snipe" is likely a test or a mistake — not meaningful.
    if (creatorSol >= MIN_TRADE_SOL) {
      first70Trades.push({
        wallet_addr:          creator,
        bundled:              true,   // creation + snipe = same tx = always bundled
        trade_timestamp:      creationTs,
        trade_type:           "buy",
        pct_of_total_supply:  creatorBuyPct,
        current_holding_pct:  creatorBuyPct,  // refreshed at each snapshot
        still_holding:        true,
        transferred_out_pct:  0,
        transfer_out_count:   0,
      });

      vol.total_buys       = 1;
      vol.buy_volume_sol   = creatorSol;
      vol.unique_wallets   = 1;
    }
  }

  const first70: First70State = {
    completed:                    first70Trades.length >= 70,
    trades:                       first70Trades,
    total_bundled_pct:            creatorSol >= MIN_TRADE_SOL ? creatorBuyPct : 0,
    bundled_still_holding_pct:    creatorSol >= MIN_TRADE_SOL ? creatorBuyPct : 0,
    non_bundled_still_holding_pct: 0,
    bundled_transferred_out_pct:  0,
  };

  return {
    info,
    first70,
    vol,
    walletBalances,
    walletTransferredOut:     new Map(),
    uniqueWalletsSet,
    snapshotFired:            new Set(),
    currentVirtualSolInPool:  initVirtualSol,
    graduated:                false,
    migrationMcapSol:         0,
    migrationMcapUsd:         0,
    migrationTimestamp:       0,
    lastTradeTimestamp:       creationTs,
    hourlyCycleStart:         creationTs,
    hourlyVolAccSol:          0,
  };
}

// ─── APPLY BUY / SELL ─────────────────────────────────────────────────────────

/**
 * Apply a buy or sell trade event to the token state.
 *
 * Returns:
 *   "qualified"    — trade was above MIN_TRADE_SOL; all counters updated
 *   "dust"         — trade was below MIN_TRADE_SOL; only balance updated
 *   "skip"         — event had no usable data
 */
export function applyTrade(
  state: TokenState,
  event: RawEvent,
  solPriceUsd: number,
): "qualified" | "dust" | "skip" {
  const traders = extractTraders(event);
  if (traders.length === 0) return "skip";

  const primaryTrader = traders[0];
  const isBuy         = safeString(event.txType ?? event.action) === "buy";
  const tokenAmount   = safeNumber(event.tokenAmount);
  const solAmount     = safeNumber(event.solAmount ?? event.quoteAmount);
  const timestamp     = safeNumber(event.timestamp);

  // ── Step 1: Update balance ledger (ALL trades, even dust) ────────────────
  // We track all trades for balances because a whale who buys 1 SOL then
  // makes 1000 tiny sells must still show the correct balance.
  applyBalanceChange(state.walletBalances, primaryTrader, isBuy, tokenAmount);

  if (solAmount < MIN_TRADE_SOL) return "dust";

  // ── Step 2: Update volume counters ───────────────────────────────────────
  const vol = state.vol;
  if (isBuy) {
    vol.total_buys++;
    vol.buy_volume_sol += solAmount;
  } else {
    vol.total_sells++;
    vol.sell_volume_sol += solAmount;
  }

  state.uniqueWalletsSet.add(primaryTrader);
  vol.unique_wallets       = state.uniqueWalletsSet.size;

  // ── Step 3: Update market cap and price ──────────────────────────────────
  // IMPORTANT: Only update mcap/price from pump ecosystem pools.
  // External pools (meteora-damm-v2, raydium, orca, etc.) use non-SOL
  // quote tokens with incompatible price formats — their marketCapQuote and
  // price fields are NOT comparable to our SOL-denominated tracking.
  // We keep the last valid mcap from pump/pump-amm rather than corrupting
  // it with external pool values.
  const pool = safeString(event.pool ?? event.platform);
  const isPumpPool = pool === "pump" || pool === "pump-amm";

  if (isPumpPool) {
    let rawMcap = safeNumber(event.marketCapSol ?? event.marketCapQuote);
    if (rawMcap === 0) {
      const price = safeNumber(event.price);
      rawMcap = price * state.info.totalSupply;   // use actual supply, not hard-coded 1B
    }

    const isUsdQuote = event.quoteMint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

    if (isUsdQuote) {
      vol.current_mcap_usd  = rawMcap;
      vol.current_mcap_sol  = usdToSol(vol.current_mcap_usd, solPriceUsd);
      vol.current_price_sol = usdToSol(safeNumber(event.price), solPriceUsd);
    } else {
      vol.current_mcap_sol  = rawMcap;
      vol.current_mcap_usd  = solToUsd(vol.current_mcap_sol, solPriceUsd);
      vol.current_price_sol = safeNumber(event.price);
    }
  }
  // else: external pool event — mcap/price stay at last known pump value

  const totalTrades        = vol.total_buys + vol.total_sells;
  vol.avg_trade_size_sol   = totalTrades > 0
    ? (vol.buy_volume_sol + vol.sell_volume_sol) / totalTrades
    : 0;

  // ── Step 4: Update virtual SOL estimate (pump pools only) ────────────────
  // vSolInBondingCurve is the most accurate field; fall back to solInPool + offset.
  // IMPORTANT: only apply from pump/pump-amm — external pools (Meteora, Raydium
  // etc.) have their own quoteInPool values that are unrelated to the bonding
  // curve depth and would corrupt the graduation tracking.
  //
  // Virtual offset: pre-graduation pump.fun curves add 30 SOL (normal) or
  // 2000 SOL (Mayhem Mode) virtual reserve. Post-graduation PumpSwap has NO
  // virtual offset — solInPool is the real reserve directly.
  if (isPumpPool) {
    const vSol = safeNumber(event.vSolInBondingCurve ?? event.vQuoteInBondingCurve);
    if (vSol > 0) {
      state.currentVirtualSolInPool = vSol;
    } else {
      const realSol = safeNumber(event.solInPool ?? event.quoteInPool);
      if (realSol > 0) {
        // Only add the virtual offset when still on the bonding curve.
        // PumpSwap (pump-amm) is a real AMM with no virtual offset.
        const offset = state.graduated ? 0 : (state.info.mayhemMode ? 2000.0 : 30.0);
        state.currentVirtualSolInPool = realSol + offset;
      }
      // If neither is available, leave unchanged — last known is better than 0.
    }
  }


  // ── Step 4: Eviction housekeeping ────────────────────────────────────────
  state.hourlyVolAccSol    += solAmount;
  state.lastTradeTimestamp  = timestamp;

  // ── Step 5: First-70 recording ───────────────────────────────────────────
  recordInFirst70IfOpen(state, primaryTrader, isBuy, tokenAmount, solAmount, timestamp);

  return "qualified";
}

export function applyTransfer(
  state: TokenState,
  transfer: RawTransferItem,
): boolean {
  if (transfer.isSolana) return false; // SOL fee movements — ignore

  const from   = safeString(transfer.from);
  const to     = safeString(transfer.to);
  const amount = safeNumber(transfer.amount);

  if (!from || !to || amount <= 0) return false;

  // Move tokens in the balance ledger
  applyBalanceChange(state.walletBalances, from, false, amount);  // deduct from sender
  applyBalanceChange(state.walletBalances, to,   true,  amount);  // add to receiver

  // Record the outgoing transfer for sender (used to detect wallet splits)
  let split = state.walletTransferredOut.get(from);
  if (!split) { split = { count: 0, pct: 0 }; state.walletTransferredOut.set(from, split); }
  split.count++;
  split.pct += amount / state.info.totalSupply;

  // Update global transfer metrics
  const vol             = state.vol;
  vol.total_transfers++;
  vol.transfer_volume_pct += amount / state.info.totalSupply;
  const totalSwaps      = vol.total_buys + vol.total_sells;
  vol.transfer_to_trade_ratio = totalSwaps > 0 ? vol.total_transfers / totalSwaps : 0;

  return true;
}

/**
 * Apply a migration event.
 * Marks the token as graduated and records the migration mcap for use
 * as the anchor for post-migration USD triggers.
 */
export function applyMigration(
  state: TokenState,
  event: RawEvent,
  solPriceUsd: number,
): void {
  let rawMcap = safeNumber(event.marketCapSol ?? event.marketCapQuote);
  if (rawMcap === 0) {
    const price = safeNumber(event.price);
    const supply = safeNumber(event.supply) || state.info.totalSupply;
    rawMcap = price * supply;
  }

  const isUsdQuote = event.quoteMint === "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

  state.graduated = true;
  if (isUsdQuote) {
    state.migrationMcapUsd = rawMcap;
    state.migrationMcapSol = usdToSol(state.migrationMcapUsd, solPriceUsd);
  } else {
    state.migrationMcapSol = rawMcap;
    state.migrationMcapUsd = solToUsd(state.migrationMcapSol, solPriceUsd);
  }
  state.migrationTimestamp = safeNumber(event.timestamp);
}

// ─── PRIVATE HELPERS ─────────────────────────────────────────────────────────

/**
 * Add or subtract tokens from a wallet's balance.
 * Deletes the wallet from the map when balance falls below DUST_TOKEN_BALANCE
 * to prevent the map from filling up with zero-balance entries.
 */
function applyBalanceChange(
  balances: Map<string, number>,
  wallet: string,
  isAdd: boolean,
  amount: number,
): void {
  const current = balances.get(wallet) ?? 0;
  const next    = isAdd ? current + amount : Math.max(0, current - amount);
  if (next < DUST_TOKEN_BALANCE) {
    balances.delete(wallet);
  } else {
    balances.set(wallet, next);
  }
}

/**
 * Record a qualifying trade in the first-70 list if the list isn't full yet.
 * Also detects Jito bundle membership using the timestamp heuristic.
 */
function recordInFirst70IfOpen(
  state: TokenState,
  wallet: string,
  isBuy: boolean,
  tokenAmount: number,
  solAmount: number,
  timestamp: number,
): void {
  const early = state.first70;
  if (early.completed) return; // already have 70 trades — nothing to do

  // ── Bundle detection ─────────────────────────────────────────────────────
  // A trade is bundled if its timestamp is within BUNDLE_WINDOW_MS of the
  // creation timestamp (it arrived in the same Jito bundle as pool creation),
  // OR within BUNDLE_WINDOW_MS of the previous first-70 trade (same bundle
  // as another early buyer).
  const diffFromCreate = Math.abs(timestamp - state.info.creation_timestamp);
  let bundled = diffFromCreate <= BUNDLE_WINDOW_MS;

  if (!bundled && early.trades.length > 0) {
    const prev = early.trades[early.trades.length - 1];
    const diffFromPrev = Math.abs(timestamp - prev.trade_timestamp);
    if (diffFromPrev <= BUNDLE_WINDOW_MS) {
      bundled = true;
      // Retroactively mark the previous trade as bundled too.
      // If trade N and trade N+1 are within 3ms, they're in the same bundle —
      // so trade N should also be marked even though we didn't know at the time.
      prev.bundled = true;
    }
  }

  early.trades.push({
    wallet_addr:          wallet,
    bundled,
    trade_timestamp:      timestamp,
    trade_type:           isBuy ? "buy" : "sell",
    pct_of_total_supply:  tokenAmount / state.info.totalSupply,
    current_holding_pct:  0,   // recalculated at every snapshot
    still_holding:        false,
    transferred_out_pct:  0,
    transfer_out_count:   0,
  });

  // Lock the list when we hit 70 entries
  if (early.trades.length >= 70) {
    early.completed = true;
    // Calculate and lock total_bundled_pct at the instant of completion
    early.total_bundled_pct = early.trades
      .filter(t => t.bundled && t.trade_type === "buy")
      .reduce((sum, t) => sum + t.pct_of_total_supply, 0);
  }
}
