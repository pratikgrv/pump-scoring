/**
 * ============================================================================
 * types.ts
 * ============================================================================
 * Every data shape (TypeScript interface) used across the pipeline.
 *
 * Think of this file as the "dictionary" for the whole project.
 * If you want to know what a piece of data looks like, it's defined here.
 * ============================================================================
 */

// ─── RAW EVENT SHAPES (what arrives from the WebSocket / JSONL file) ─────────

/**
 * A single token transfer inside a `transfer` event.
 * One transfer event can contain multiple of these (e.g. token + SOL fee).
 */
export interface RawTransferItem {
  from: string;
  to: string;
  amount: number;
  isSolana: boolean;  // true = this is a SOL/WSOL move, not a token move
  mint: string;
}

/**
 * The raw JSON event as it arrives from the data stream.
 * Fields are optional because different event types carry different fields.
 */
export interface RawEvent {
  txType?: string;
  action?: string;                                          // legacy alias for txType
  mint?: string;
  pool?: string;
  platform?: string;
  name?: string;
  symbol?: string;
  txSigner?: string;
  tradersInvolved?: Record<string, unknown> | string[] | string;
  initialBuy?: number;                                      // tokens bought by creator at launch
  solAmount?: number;
  quoteAmount?: number;
  tokenAmount?: number;
  solInPool?: number;
  quoteInPool?: number;
  vSolInBondingCurve?: number;                              // virtual SOL reserve (for progress tracking)
  vQuoteInBondingCurve?: number;
  price?: number;                                           // token price in SOL
  marketCapSol?: number;
  marketCapQuote?: number;
  supply?: number;
  decimals?: number;
  mayhemMode?: boolean;                                     // pump.fun Mayhem Mode (2B supply, 2000 SOL virtual reserve)
  timestamp?: number;                                       // milliseconds since epoch
  block?: number;
  transfers?: RawTransferItem[];
  migrationThreshholds?: { quote?: number };
  [key: string]: unknown;
}

// ─── INTERNAL PIPELINE STATE (what we keep in RAM per token) ─────────────────

/**
 * Static facts about a token — set once at creation, never change.
 */
export interface TokenStaticInfo {
  mint: string;
  name: string;
  symbol: string;
  decimals: number;
  creation_block: number;
  creation_timestamp: number;    // ms
  init_price_sol: number;        // token price in SOL at launch
  init_mcap_sol: number;         // market cap in SOL at launch
  init_mcap_usd: number;         // market cap in USD at launch (init_mcap_sol × sol_price_usd)
  init_creator_buy_pct: number;  // fraction of supply bought by creator at launch (0 if no snipe)
  totalSupply: number;           // actual token supply (1B for normal, 2B for Mayhem Mode)
  mayhemMode: boolean;           // true = pump.fun Mayhem Mode token (2B supply, 2000 SOL reserve)
}

/**
 * One entry in the first-70 early buyer list.
 * Most fields are set when the trade arrives; `current_holding_pct`,
 * `still_holding`, `transferred_out_pct`, and `transfer_out_count`
 * are refreshed every time a snapshot is taken.
 */
export interface EarlyBuyerRecord {
  wallet_addr: string;
  bundled: boolean;              // true = this trade was part of a Jito bundle
  trade_timestamp: number;       // ms when the trade happened
  trade_type: "buy" | "sell";
  pct_of_total_supply: number;   // how much supply this trade moved (e.g. 0.05 = 5%)
  current_holding_pct: number;   // what the wallet holds RIGHT NOW (refreshed at snapshots)
  still_holding: boolean;        // true if wallet still has a meaningful balance
  transferred_out_pct: number;   // cumulative % they transferred out (not sold — wallet splits)
  transfer_out_count: number;    // how many transfer-out events they made
}

/**
 * The aggregate state for the first 70 qualifying trades on this token.
 * "Completed" becomes true once exactly 70 qualifying trades have arrived.
 * Aggregate percentages are refreshed at every snapshot.
 */
export interface First70State {
  completed: boolean;
  trades: EarlyBuyerRecord[];

  // Locked when completed = true; recalculated each snapshot when completed = false
  total_bundled_pct: number;

  // These three are always recalculated fresh at every snapshot
  bundled_still_holding_pct: number;
  non_bundled_still_holding_pct: number;
  bundled_transferred_out_pct: number;
}

/**
 * Running volume and activity counters.
 * Updated on every qualifying trade (≥ MIN_TRADE_SOL).
 */
export interface VolumeState {
  total_buys: number;
  total_sells: number;
  buy_volume_sol: number;
  sell_volume_sol: number;
  unique_wallets: number;
  avg_trade_size_sol: number;

  // Current market metrics (updated from the most recent event)
  current_price_sol: number;
  current_mcap_sol: number;
  current_mcap_usd: number;        // current_mcap_sol × live sol_price_usd

  // Transfer activity (separate from trades — off-market wallet splits)
  total_transfers: number;
  transfer_volume_pct: number;     // cumulative % of supply moved via transfers
  transfer_to_trade_ratio: number; // total_transfers / (total_buys + total_sells)
}

/**
 * The full in-RAM state for one active token.
 * Created when a `create` event arrives, mutated on every subsequent event,
 * read (not mutated) when a snapshot fires, deleted when eviction rules trigger.
 */
export interface TokenState {
  info: TokenStaticInfo;
  first70: First70State;
  vol: VolumeState;

  // The source-of-truth balance ledger: wallet address → raw token balance
  walletBalances: Map<string, number>;

  // Tracks wallets that have transferred tokens OUT (not sold — actual transfers)
  // Map: wallet address → { count of transfer-out events, cumulative % of supply moved }
  walletTransferredOut: Map<string, { count: number; pct: number }>;

  // Every wallet that has ever bought or sold (used for sybil detection in holders)
  uniqueWalletsSet: Set<string>;

  // Which snapshot triggers have already fired (we fire each trigger at most once)
  snapshotFired: Set<string>;

  // Best estimate of virtual SOL in the bonding curve (for progress display)
  currentVirtualSolInPool: number;

  // Graduation / migration data
  graduated: boolean;
  migrationMcapSol: number;        // SOL mcap at the moment of migration
  migrationMcapUsd: number;        // USD mcap at the moment of migration
  migrationTimestamp: number;      // ms

  // Eviction housekeeping
  lastTradeTimestamp: number;      // ms — when we last saw a qualifying trade
  hourlyCycleStart: number;        // ms — start of the current hourly volume window
  hourlyVolAccSol: number;         // SOL volume accumulated this hour
}

// ─── SNAPSHOT OUTPUT (what gets written to disk / sent to visualiser) ─────────

/**
 * A snapshot record is a frozen cross-section of a token's state at a
 * specific moment in time.  One JSONL line per snapshot.
 *
 * Snapshots are the final ML training rows.  Every field here becomes
 * a potential feature or label in a model.
 */
export interface HolderRecord {
  rank: number;
  wallet_addr: string;
  balance_tokens: number;
  pct_held: number;
  is_bundle_member: boolean;      // this wallet appears in the first-70 bundle list
  received_via_transfer: boolean; // holds tokens but was never a direct buyer/seller
}

export interface SnapshotData {
  // ── Identity ──────────────────────────────────────────────────────────────
  snapshot_id: string;             // unique: "mint_triggerType"
  mint: string;
  trigger_type: string;            // e.g. "usd_30k", "time_5m", "migration", "usd_post_250k"
  trigger_timestamp: number;       // ms when the trigger fired
  trigger_block: number;
  elapsed_seconds: number;         // seconds since token creation

  // ── Token identity (name + symbol) ───────────────────────────────────────
  info: {
    name: string;
    symbol: string;
  };

  // ── Token static facts ────────────────────────────────────────────────────
  decimals: number;
  creation_block: number;
  creation_timestamp: number;
  init_price_sol: number;
  init_mcap_sol: number;
  init_mcap_usd: number;
  init_creator_buy_pct: number;

  // ── Market state at snapshot ──────────────────────────────────────────────
  current_mcap_sol: number;
  current_mcap_usd: number;
  virtual_sol_in_pool: number;
  sol_price_usd_at_snapshot: number;

  // ── Graduation state ──────────────────────────────────────────────────────
  graduated: boolean;
  migration_mcap_sol: number | null;
  migration_mcap_usd: number | null;
  migration_timestamp: number | null;

  // ── State A: First 70 early buyers ───────────────────────────────────────
  first_70_completed: boolean;
  total_bundled_pct: number;
  bundled_still_holding_pct: number;
  non_bundled_still_holding_pct: number;
  bundled_transferred_out_pct: number;
  first_70_wallets: EarlyBuyerRecord[];  // full list of up-to-70 records

  // ── State B: Top 20 holders ───────────────────────────────────────────────
  top_holders: HolderRecord[];

  // ── State C: Volume and activity ─────────────────────────────────────────
  volume_activity: VolumeState;
}
