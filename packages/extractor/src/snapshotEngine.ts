/**
 * ============================================================================
 * snapshotEngine.ts
 * ============================================================================
 * Decides when to take a snapshot and builds the frozen snapshot record.
 *
 * WHAT IS A SNAPSHOT?
 * A snapshot is a frozen copy of a token's full state at one specific moment.
 * Each snapshot becomes one row in the ML training dataset.
 *
 * WHEN DO SNAPSHOTS FIRE?
 * Pre-migration (while the token is on the bonding curve):
 *   • Time triggers:  1 min, 5 min, 15 min after launch
 *   • USD mcap triggers: $10k, $20k, $30k, $40k, $50k, $60k, $65k
 *     These are absolute USD values, not multiples of init mcap.
 *     This makes them directly comparable across all tokens.
 *
 * At migration:
 *   • "migration" trigger fires immediately when the migrate event arrives.
 *
 * Post-migration (after the token moves to PumpSwap):
 *   • USD mcap triggers: $100k, $250k, $500k, $1M, $5M
 *   • Time trigger: 1 hour after migration
 *
 * Each trigger fires at most once per token (guarded by state.snapshotFired).
 * ============================================================================
 */

import * as fs from "fs";
import {
  TokenState, SnapshotData, HolderRecord, EarlyBuyerRecord,
} from "./types";
import {
  DUST_TOKEN_BALANCE,
  PRE_MIGRATION_USD_TRIGGERS, PRE_MIGRATION_TIME_TRIGGERS_SECONDS,
  POST_MIGRATION_USD_TRIGGERS, POST_MIGRATION_TIME_TRIGGER_SECONDS,
} from "./constants";
import {
  triggerNameUsdPre, triggerNameUsdPost, triggerNameTimePre,
} from "./helpers";

// ─── TRIGGER EVALUATION ───────────────────────────────────────────────────────

/**
 * Called after every qualifying event (buy/sell/transfer/migrate).
 * Evaluates all pending triggers and fires any that are newly satisfied.
 *
 * "Newly satisfied" means: condition is true AND the trigger has not fired yet.
 * We guard with `state.snapshotFired` so each trigger fires at most once.
 */
export function evaluateTriggers(
  state: TokenState,
  timestamp: number,
  block: number,
  solPriceUsd: number,
  outStream: fs.WriteStream,
): void {
  const elapsedSecs = (timestamp - state.info.creation_timestamp) / 1000;
  const currentMcapUsd = state.vol.current_mcap_usd;

  if (!state.graduated) {
    // ── Pre-migration: time-based ──────────────────────────────────────────
    for (const seconds of PRE_MIGRATION_TIME_TRIGGERS_SECONDS) {
      const triggerName = triggerNameTimePre(seconds);
      tryFire(state, triggerName, elapsedSecs >= seconds, timestamp, block, solPriceUsd, outStream);
    }

    // ── Pre-migration: USD mcap milestones ────────────────────────────────
    // We only check these when current_mcap_usd > 0 (i.e. we have a price).
    // They fire as the token climbs toward the $69k graduation threshold.
    if (currentMcapUsd > 0) {
      for (const usdTarget of PRE_MIGRATION_USD_TRIGGERS) {
        const triggerName = triggerNameUsdPre(usdTarget);
        tryFire(state, triggerName, currentMcapUsd >= usdTarget, timestamp, block, solPriceUsd, outStream);
      }
    }
  }

  // ── Post-migration: USD mcap milestones ───────────────────────────────────
  // Anchored to absolute USD values, not multiples of migration mcap.
  // See constants.ts for the reasoning.
  if (state.graduated && currentMcapUsd > 0) {
    for (const usdTarget of POST_MIGRATION_USD_TRIGGERS) {
      const triggerName = triggerNameUsdPost(usdTarget);
      tryFire(state, triggerName, currentMcapUsd >= usdTarget, timestamp, block, solPriceUsd, outStream);
    }

    // ── Post-migration: 1-hour time trigger ─────────────────────────────
    const postMigElapsed = (timestamp - state.migrationTimestamp) / 1000;
    tryFire(
      state, "time_1h_post",
      postMigElapsed >= POST_MIGRATION_TIME_TRIGGER_SECONDS,
      timestamp, block, solPriceUsd, outStream,
    );
  }
}

/**
 * Fire the "migration" snapshot immediately when a migrate event arrives.
 * This is called directly from the event handler — not from evaluateTriggers.
 */
export function fireMigrationSnapshot(
  state: TokenState,
  timestamp: number,
  block: number,
  solPriceUsd: number,
  outStream: fs.WriteStream,
): void {
  buildAndWriteSnapshot(state, "migration", timestamp, block, solPriceUsd, outStream);
}

// ─── PRIVATE: TRIGGER GUARD ───────────────────────────────────────────────────

function tryFire(
  state: TokenState,
  trigger: string,
  condition: boolean,
  timestamp: number,
  block: number,
  solPriceUsd: number,
  outStream: fs.WriteStream,
): void {
  if (!state.snapshotFired.has(trigger) && condition) {
    buildAndWriteSnapshot(state, trigger, timestamp, block, solPriceUsd, outStream);
  }
}

// ─── SNAPSHOT BUILDER ─────────────────────────────────────────────────────────

/**
 * Freeze the current state and write one JSONL row to disk.
 *
 * This function:
 *   1. Marks the trigger as fired.
 *   2. Refreshes the "live" fields in first70 (current holdings, splits).
 *   3. Builds the top-20 holder list from the current balance map.
 *   4. Assembles everything into a SnapshotData object.
 *   5. Writes it as a single JSON line to the output stream.
 *
 * We intentionally recompute first70 live fields here rather than
 * maintaining them continuously — it's cheaper to compute at snapshot time
 * (rare) than to update on every trade (very frequent).
 */
function buildAndWriteSnapshot(
  state: TokenState,
  trigger: string,
  timestamp: number,
  block: number,
  solPriceUsd: number,
  outStream: fs.WriteStream,
): void {
  state.snapshotFired.add(trigger);

  // ── Step 1: Refresh first-70 live fields ─────────────────────────────────
  const refreshedFirst70 = refreshFirst70(state);

  // ── Step 2: Build top-20 holder list ─────────────────────────────────────
  const topHolders = buildTopHolders(state);

  // ── Step 3: Assemble snapshot ─────────────────────────────────────────────
  const snap: SnapshotData = {
    snapshot_id:           `${state.info.mint}_${trigger}`,
    mint:                  state.info.mint,
    trigger_type:          trigger,
    trigger_timestamp:     timestamp,
    trigger_block:         block,
    elapsed_seconds:       Math.round((timestamp - state.info.creation_timestamp) / 1000),

    // ── Static token identity ─────────────────────────────────────────────
    info: {
      name:    state.info.name,
      symbol:  state.info.symbol,
    },

    decimals:              state.info.decimals,
    creation_block:        state.info.creation_block,
    creation_timestamp:    state.info.creation_timestamp,
    init_price_sol:        state.info.init_price_sol,
    init_mcap_sol:         state.info.init_mcap_sol,
    init_mcap_usd:         state.info.init_mcap_usd,
    init_creator_buy_pct:  state.info.init_creator_buy_pct,

    current_mcap_sol:           state.vol.current_mcap_sol,
    current_mcap_usd:           state.vol.current_mcap_usd,
    virtual_sol_in_pool:        state.currentVirtualSolInPool,
    sol_price_usd_at_snapshot:  solPriceUsd,

    graduated:             state.graduated,
    migration_mcap_sol:    state.graduated ? state.migrationMcapSol : null,
    migration_mcap_usd:    state.graduated ? state.migrationMcapUsd : null,
    migration_timestamp:   state.graduated ? state.migrationTimestamp : null,

    first_70_completed:             refreshedFirst70.completed,
    total_bundled_pct:              refreshedFirst70.total_bundled_pct,
    bundled_still_holding_pct:      refreshedFirst70.bundled_still_holding_pct,
    non_bundled_still_holding_pct:  refreshedFirst70.non_bundled_still_holding_pct,
    bundled_transferred_out_pct:    refreshedFirst70.bundled_transferred_out_pct,
    first_70_wallets:               refreshedFirst70.trades.map(t => ({ ...t })), // deep copy

    top_holders:           topHolders,
    volume_activity:       { ...state.vol },
  };

  outStream.write(JSON.stringify(snap) + "\n");
}

// ─── PRIVATE: FIRST-70 REFRESH ────────────────────────────────────────────────

/**
 * For every trade in first70.trades, update the "as of right now" fields:
 *   - current_holding_pct: what fraction of supply does this wallet hold now?
 *   - still_holding: does the wallet still have a meaningful balance?
 *   - transferred_out_pct / transfer_out_count: how much did they split out?
 *
 * Also recalculates the three aggregate percentages on the First70State object.
 *
 * NOTE: We mutate state.first70 in place (updating the live fields on each
 * trade record).  The snapshot then takes a deep copy, so future snapshots
 * won't be contaminated by later mutations.
 */
function refreshFirst70(state: TokenState) {
  const early = state.first70;
  let bundledStillHolding    = 0;
  let nonBundledStillHolding = 0;
  let bundledTransferredOut  = 0;

  for (const trade of early.trades) {
    const balance = state.walletBalances.get(trade.wallet_addr) ?? 0;
    trade.current_holding_pct = balance / state.info.totalSupply;
    trade.still_holding       = balance >= DUST_TOKEN_BALANCE;

    const split = state.walletTransferredOut.get(trade.wallet_addr);
    trade.transfer_out_count  = split?.count ?? 0;
    trade.transferred_out_pct = split?.pct   ?? 0;

    if (trade.bundled && trade.trade_type === "buy") {
      bundledStillHolding   += trade.current_holding_pct;
      bundledTransferredOut += trade.transferred_out_pct;
    } else if (!trade.bundled && trade.trade_type === "buy") {
      nonBundledStillHolding += trade.current_holding_pct;
    }
  }

  // If first70 is still incomplete, recalculate total_bundled_pct from
  // current data.  (When completed=true it was locked at the 70th trade.)
  if (!early.completed) {
    early.total_bundled_pct = early.trades
      .filter(t => t.bundled && t.trade_type === "buy")
      .reduce((sum, t) => sum + t.pct_of_total_supply, 0);
  }

  early.bundled_still_holding_pct     = bundledStillHolding;
  early.non_bundled_still_holding_pct = nonBundledStillHolding;
  early.bundled_transferred_out_pct   = bundledTransferredOut;

  return early;
}

// ─── PRIVATE: TOP-20 HOLDERS ──────────────────────────────────────────────────

/**
 * Build the top-20 holder list from the current wallet balance map.
 *
 * Annotates each holder with:
 *   is_bundle_member:      this wallet was part of a Jito snipe bundle
 *   received_via_transfer: holds tokens but never directly bought/sold
 *                          (suggests wallet splitting / Sybil behaviour)
 */
function buildTopHolders(state: TokenState): HolderRecord[] {
  // O(1) lookup sets for annotations
  const bundleWallets = new Set(
    state.first70.trades
      .filter(t => t.bundled)
      .map(t => t.wallet_addr)
  );
  const tradedWallets = state.uniqueWalletsSet;

  return [...state.walletBalances.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 20)
    .map(([addr, balance], index) => ({
      rank:                  index + 1,
      wallet_addr:           addr,
      balance_tokens:        balance,
      pct_held:              balance / state.info.totalSupply,
      is_bundle_member:      bundleWallets.has(addr),
      received_via_transfer: !tradedWallets.has(addr) && balance >= DUST_TOKEN_BALANCE,
    }));
}
