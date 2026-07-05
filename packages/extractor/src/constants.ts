/**
 * ============================================================================
 * constants.ts
 * ============================================================================
 * Every number that controls pipeline behaviour lives here.
 * Change a number here → it changes everywhere automatically.
 * Nothing else in the codebase has raw magic numbers.
 * ============================================================================
 */

// ─── TOKEN SUPPLY ─────────────────────────────────────────────────────────────

/**
 * Every pump.fun token is minted with exactly 1,000,000,000 (one billion) tokens.
 * We use this to convert raw token amounts into percentages.
 * Example: a wallet holding 50,000,000 tokens holds 5% of the supply.
 */
export const TOTAL_SUPPLY = 1_000_000_000;

// ─── GRADUATION / MIGRATION ───────────────────────────────────────────────────

/**
 * Pump.fun graduates (migrates) a token to PumpSwap once its market cap
 * reaches approximately $69,000 USD.
 *
 * WHY USD, NOT SOL?
 * The $69k threshold is fixed in dollars.  Because SOL's USD price changes
 * every second, the number of SOL required to hit $69k changes too.
 *   • When SOL = $100  →  graduation needs ~690 SOL mcap
 *   • When SOL = $200  →  graduation needs ~345 SOL mcap
 *
 * So we can't hard-code a SOL number.  Instead we:
 *   1. Receive the SOL price from a price feed (or derive it from a known pool).
 *   2. Convert the token's SOL mcap to USD mcap at runtime.
 *   3. Graduate when USD mcap ≥ $69,000.
 *
 * The data stream gives us `marketCapSol` on every event.  We convert:
 *   USD mcap = marketCapSol × sol_price_usd
 */
const GRADUATION_MCAP_USD = 69_000;

/**
 * Pre-migration USD mcap snapshot thresholds.
 * These are fixed dollar amounts — not multipliers — so they are always
 * comparable across tokens regardless of when they launched or how big
 * the creator snipe was.
 *
 * Journey from $0 → $69k split into 7 even checkpoints:
 *   $10k = ~14% of the way to graduation
 *   $20k = ~29%
 *   $30k = ~43%
 *   $40k = ~58%
 *   $50k = ~72%
 *   $60k = ~87%
 *   $65k = ~94%  (one close-to-grad snapshot)
 *
 * WHY USD NOT SOL MILESTONES?
 * Previous version used "40 SOL / 50 SOL / 60 SOL…" which seemed logical
 * because pump.fun migrates at ~85 virtual SOL.  But the problem:
 *   - Virtual SOL in the curve is NOT the same as real SOL deposited.
 *   - The virtual SOL starts at 30 (empty pool) and doesn't translate to
 *     a consistent market-cap signal.
 *   - Two tokens at "50 SOL virtual" can have wildly different USD valuations
 *     depending on when they launched (different SOL/USD price at that time).
 *
 * USD milestones mean: "at this dollar valuation, what did the token look like?"
 * That question has the same answer regardless of SOL price, making ML
 * features directly comparable across tokens and training runs.
 */
export const PRE_MIGRATION_USD_TRIGGERS: number[] = [
  10_000,   // $10k mcap
  20_000,   // $20k mcap
  30_000,   // $30k mcap
  40_000,   // $40k mcap
  50_000,   // $50k mcap
  60_000,   // $60k mcap
  65_000,   // $65k mcap — one last snapshot just before the $69k graduation
];

/**
 * Post-migration USD mcap thresholds (absolute dollar values, not multipliers).
 * Anchored to the GRADUATION mcap (~$69k), so these are absolute post-grad levels.
 *
 * WHY ABSOLUTE USD, NOT MULTIPLIERS OF MIGRATION MCAP?
 * "2× migration mcap" sounds clean but is unstable:
 *   - A token that graduated at exactly $69k needs to reach $138k for 2×.
 *   - A token that somehow graduated late at $80k needs to reach $160k for 2×.
 *   - So the "2× trigger" fires at different absolute valuations for each token.
 *
 * Absolute USD post-migration thresholds mean every token's post-grad snapshot
 * at "$150k" captures the same real-world situation: "this token is worth $150k."
 * That's directly comparable in ML training.
 */
export const POST_MIGRATION_USD_TRIGGERS: number[] = [
  100_000,    // $100k  (~1.4× graduation)
  250_000,    // $250k
  500_000,    // $500k
  1_000_000,  // $1M
  5_000_000,  // $5M
];

// ─── TIME-BASED SNAPSHOT TRIGGERS ─────────────────────────────────────────────

/**
 * We always take time-based snapshots regardless of price.
 * These capture "what does the token look like N minutes after launch?"
 * even for tokens that die early without hitting any USD milestone.
 *
 * PRE-MIGRATION only (we stop time triggers once the token graduates, because
 * post-migration the USD triggers take over).
 */
export const PRE_MIGRATION_TIME_TRIGGERS_SECONDS: number[] = [
  60,    // 1 minute after launch
  300,   // 5 minutes
  900,   // 15 minutes
];

/**
 * One post-migration time snapshot: 1 hour after graduation.
 * Captures the "cooled-down" state after the initial PumpSwap listing frenzy.
 */
export const POST_MIGRATION_TIME_TRIGGER_SECONDS = 3_600; // 1 hour

// ─── JITO BUNDLE DETECTION ────────────────────────────────────────────────────

/**
 * Jito bundles are groups of transactions that execute simultaneously on Solana.
 * Snipers use them to buy a token in the same instant it's created.
 *
 * HOW WE DETECT BUNDLES:
 * Bundled transactions have nearly identical timestamps (within a few milliseconds)
 * AND they interact with the same token.
 *
 * If two trades arrive within BUNDLE_WINDOW_MS of each other for the same token,
 * we treat them as part of the same bundle.
 */
export const BUNDLE_WINDOW_MS = 3; // milliseconds

// ─── NOISE FILTERING ──────────────────────────────────────────────────────────

/**
 * Trades smaller than this SOL amount are "dust" — usually bots testing
 * connections, failed transactions, or micro-arb attempts.
 * We still track them for wallet balance accuracy, but we exclude them from:
 *   - The first-70 early buyer list
 *   - Volume counters
 */
export const MIN_TRADE_SOL = 0.005;

/**
 * A wallet holding fewer than this many tokens is considered "empty."
 * We delete it from the balance map to save memory.
 * At 1 token out of 1B, the wallet holds 0.0000001% — economically irrelevant.
 */
export const DUST_TOKEN_BALANCE = 1.0;

// ─── MEMORY EVICTION ──────────────────────────────────────────────────────────

/**
 * We track tokens in RAM while they're "alive and interesting."
 * These rules decide when to throw a token out of memory.
 *
 * RULE 1 — MAX AGE:
 * Any token older than 4 hours gets evicted, graduated or not.
 * A pump.fun token that doesn't graduate within 4 hours is almost certainly dead.
 */
export const EVICT_MAX_AGE_HOURS = 12;

/**
 * RULE 2 — ABSOLUTE INACTIVITY:
 * If we haven't seen a single trade for this token in 1 hour, evict it.
 * A dead token wastes RAM that could be used for active tokens.
 */
export const EVICT_INACTIVITY_SECONDS = 3_600; // 1 hour

/**
 * RULE 3 — HOURLY VOLUME FLOOR:
 * At the end of every 1-hour window, if total volume was less than 1 SOL,
 * the token is not interesting enough to keep tracking.
 * 1 SOL ≈ ~$130-200 depending on SOL price — an extremely low bar.
 */
export const EVICT_MIN_HOURLY_SOL = 1.0;
