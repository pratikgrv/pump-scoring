/**
 * ============================================================================
 * helpers.ts
 * ============================================================================
 * Pure utility functions with no side effects.
 * Each function does exactly one thing and is fully documented.
 * None of these functions modify any state — they only compute and return.
 * ============================================================================
 */

import type { RawEvent } from "./types";

// ─── SAFE TYPE COERCION ───────────────────────────────────────────────────────

/**
 * Safely convert any value to a number.
 * Returns 0 for null, undefined, empty string, or unparseable values.
 * Handles scientific notation (e.g. "3.38e-8") correctly.
 */
export function safeNumber(value: unknown): number {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") return isNaN(value) ? 0 : value;
  const parsed = parseFloat(String(value).replace(/[^0-9.eE+\-]/g, ""));
  return isNaN(parsed) ? 0 : parsed;
}

/**
 * Safely convert any value to a trimmed string.
 * Returns empty string for null or undefined.
 */
export function safeString(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

// ─── TRADER EXTRACTION ────────────────────────────────────────────────────────

/**
 * Extract every wallet address that actually executed trades in this event.
 *
 * WHY NOT JUST USE txSigner?
 * `txSigner` is the wallet that PAID for the transaction (the fee payer).
 * In bot setups, the fee-payer wallet and the trading wallet are often different.
 * `tradersInvolved` contains the wallets that actually moved tokens/SOL —
 * these are the wallets we want to track for copy-trading and holder analysis.
 *
 * Returns an array because one transaction can involve multiple trading wallets.
 * Falls back to txSigner if tradersInvolved is missing or empty.
 */
export function extractTraders(event: RawEvent): string[] {
  const ti = event.tradersInvolved;

  if (ti) {
    // Format 1: array of wallet strings
    if (Array.isArray(ti)) {
      const valid = ti.filter((t): t is string => typeof t === "string" && t.trim().length > 0);
      if (valid.length > 0) return valid;
    }
    // Format 2: object where keys are wallet addresses (most common format)
    else if (typeof ti === "object") {
      const keys = Object.keys(ti as Record<string, unknown>).filter(k => k.length > 0);
      if (keys.length > 0) return keys;
    }
    // Format 3: plain string
    else if (typeof ti === "string" && ti.trim().length > 0) {
      return [ti.trim()];
    }
  }

  // Fallback: use the transaction signer
  const signer = safeString(event.txSigner);
  return signer ? [signer] : [];
}

// ─── USD / SOL PRICE CONVERSION ───────────────────────────────────────────────

/**
 * Convert a SOL amount to USD using the provided SOL/USD price.
 *
 * Example: solToUsd(100, 180) → $18,000
 */
export function solToUsd(amountSol: number, solPriceUsd: number): number {
  return amountSol * solPriceUsd;
}

/**
 * Convert a USD amount to SOL using the provided SOL/USD price.
 * Safely returns 0 if solPriceUsd is 0 (avoid divide-by-zero).
 *
 * Example: usdToSol(18000, 180) → 100 SOL
 */
export function usdToSol(amountUsd: number, solPriceUsd: number): number {
  if (solPriceUsd <= 0) return 0;
  return amountUsd / solPriceUsd;
}

// ─── TRIGGER NAME BUILDERS ────────────────────────────────────────────────────

/**
 * Build the trigger name string for a pre-migration USD mcap threshold.
 * Example: triggerNameUsdPre(30000) → "usd_30k"
 */
export function triggerNameUsdPre(usdThreshold: number): string {
  return `usd_${Math.round(usdThreshold / 1000)}k`;
}

/**
 * Build the trigger name string for a post-migration USD mcap threshold.
 * Example: triggerNameUsdPost(250000) → "usd_post_250k"
 */
export function triggerNameUsdPost(usdThreshold: number): string {
  if (usdThreshold >= 1_000_000) {
    return `usd_post_${(usdThreshold / 1_000_000).toFixed(0)}m`;
  }
  return `usd_post_${Math.round(usdThreshold / 1000)}k`;
}

/**
 * Build the trigger name string for a pre-migration time trigger.
 * Example: triggerNameTimePre(300) → "time_5m"
 */
export function triggerNameTimePre(seconds: number): string {
  if (seconds < 60) return `time_${seconds}s`;
  return `time_${seconds / 60}m`;
}
