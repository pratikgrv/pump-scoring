/**
 * ============================================================================
 * solPrice.ts
 * ============================================================================
 * Maintains a live estimate of the SOL/USD price.
 *
 * WHY WE NEED THIS
 * ────────────────
 * Pump.fun migrates a token when its market cap hits ~$69,000 USD.
 * Our data stream gives us `marketCapSol` (market cap in SOL), not USD.
 * To know whether a token is near graduation, we must convert SOL → USD.
 *
 * HOW WE GET THE PRICE WITHOUT AN EXTERNAL API
 * ─────────────────────────────────────────────
 * The data stream contains trades from ALL pump.fun pools, including the
 * official SOL/USDC pool.  Its pool ID is fixed:
 *   Gf7sXMoP8iRw4iiXmJ1nq4vxcRycbGXy5RL8a8LnTd3v
 *
 * Every trade event from this pool carries:
 *   tokensInPool  = USDC amount in the pool
 *   solInPool     = SOL amount in the pool
 *   price         = USDC per SOL (i.e. the SOL/USD price)
 *
 * So whenever we see an event from that pool, we read the price directly.
 * No external HTTP call needed — the price arrives in the same stream.
 *
 * FALLBACK
 * ────────
 * Before the first USDC/SOL pool event arrives, we use a reasonable default
 * of $150.  You can override this with INITIAL_SOL_PRICE_USD below.
 * ============================================================================
 */

// ─── CONFIGURATION ────────────────────────────────────────────────────────────

/**
 * The official SOL/USDC pool on PumpSwap.
 * Any event with poolId equal to this string gives us the live SOL price.
 */
const SOL_USDC_POOL_ID = "Gf7sXMoP8iRw4iiXmJ1nq4vxcRycbGXy5RL8a8LnTd3v";

/**
 * Starting price before the first real price update arrives.
 * Using $150 as a reasonable middle-ground default.
 * Once the first SOL/USDC trade event comes in, this is overwritten.
 */
const INITIAL_SOL_PRICE_USD = 80;

/**
 * How stale can our price be before we consider it unreliable?
 * If no price update has arrived in 5 minutes, we log a warning.
 * We still use the last known price rather than crashing.
 */
const STALE_PRICE_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes

// ─── PRICE TRACKER CLASS ──────────────────────────────────────────────────────

export class SolPriceTracker {
  private currentPriceUsd: number = INITIAL_SOL_PRICE_USD;
  private lastUpdateTimestamp: number = 0;   // ms; 0 = never updated from stream
  private updateCount: number = 0;
  private lastWarningTimestamp: number = 0;  // ms; throttles stale log flooding

  /**
   * Try to extract a SOL price from an incoming event.
   * Call this on EVERY event before processing it — it's a no-op for
   * irrelevant events, and updates the price when a SOL/USDC trade arrives.
   */
  public tryUpdate(event: { poolId?: string; price?: number; timestamp?: number }): void {
    if (event.poolId !== SOL_USDC_POOL_ID) return;
    const rawPrice = event.price;
    const ts = event.timestamp ?? 0;

    if (typeof rawPrice !== "number" || rawPrice <= 0 || isNaN(rawPrice)) return;

    // The price in the raw event is SOL per USDC (e.g. 0.01125 SOL/USDC).
    // To get the price of SOL in USD (USDC), we must invert it (1 / rawPrice).
    const derivedSolPriceUsd = 1 / rawPrice;

    // Basic sanity check: SOL price shouldn't be below $1 or above $100,000
    if (derivedSolPriceUsd < 1 || derivedSolPriceUsd > 100_000) return;

    this.currentPriceUsd = derivedSolPriceUsd;
    this.lastUpdateTimestamp = ts;
    this.updateCount++;
  }

  /**
   * Get the current SOL/USD price.
   * Logs a warning if the price is stale (only once per stale period).
   */
  public getPrice(currentEventTimestamp?: number): number {
    if (
      currentEventTimestamp !== undefined &&
      this.lastUpdateTimestamp > 0 &&
      currentEventTimestamp - this.lastUpdateTimestamp > STALE_PRICE_THRESHOLD_MS
    ) {
      // Throttle warnings to once every 10 minutes of stream time to prevent console/log flooding.
      if (currentEventTimestamp - this.lastWarningTimestamp > 10 * 60 * 1000) {
        console.warn(
          `[SolPriceTracker] Price is stale. Last update was ` +
          `${Math.round((currentEventTimestamp - this.lastUpdateTimestamp) / 1000)}s ago. ` +
          `Using $${this.currentPriceUsd.toFixed(2)}.`
        );
        this.lastWarningTimestamp = currentEventTimestamp;
      }
    }
    return this.currentPriceUsd;
  }

  /** How many times has the price been updated from stream data? */
  public getUpdateCount(): number {
    return this.updateCount;
  }

  /** Has the price ever been updated from real stream data? */
  public hasRealData(): boolean {
    return this.updateCount > 0;
  }
}
