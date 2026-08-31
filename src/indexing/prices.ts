/**
 * Price scaling and DefiLlama response handling, kept free of Ponder so it can
 * be tested directly.
 */

/** Fixed-point scale for stored prices: 18 decimals, matching token amounts. */
const DECIMALS = 18;
export const PRICE_SCALE = 10n ** BigInt(DECIMALS);

/**
 * Convert a floating-point USD price to an 18-decimal integer.
 *
 * Prices arrive from the API as JSON numbers, so a float is unavoidable at the
 * boundary — but it should not reach storage. A 32-bit float carries about
 * seven significant digits, which loses cents on a BTC-denominated collateral;
 * a double carries fifteen, enough for the conversion below to be exact to the
 * precision the API actually provides.
 */
export function toFixedPrice(price: number): bigint {
  if (!Number.isFinite(price) || price < 0) {
    throw new Error(`Invalid price: ${price}`);
  }

  // Scale via the decimal string rather than by multiplying. PRICE_SCALE
  // exceeds 2^53, so `fraction * Number(PRICE_SCALE)` silently loses
  // precision on ordinary prices. JavaScript prints the shortest string that
  // round-trips back to the same double, so the string is the most faithful
  // decimal reading of what the API sent.
  let text = price.toString();
  if (text.includes("e") || text.includes("E")) {
    // Exponential notation appears for very small or very large values;
    // toFixed gives a plain decimal at full stored precision.
    text = price.toFixed(DECIMALS);
  }

  const [whole = "0", fraction = ""] = text.split(".");
  const scaledFraction = `${fraction}${"0".repeat(DECIMALS)}`.slice(
    0,
    DECIMALS,
  );
  return BigInt(whole) * PRICE_SCALE + BigInt(scaledFraction || "0");
}

export type LlamaResponse = {
  coins?: Record<string, { prices?: Array<{ price?: number }> }>;
};

/**
 * Pick the price to store for a coin from a DefiLlama batchHistorical window.
 *
 * The window spans the previous day up to the target midnight, and the maximum
 * is taken deliberately: these are yield-bearing collaterals whose price
 * ratchets upward, so the latest quote in the window is the right one, and the
 * maximum is robust to the API returning samples out of order or briefly
 * quoting a stale lower value.
 *
 * Returns undefined when the API returned no usable sample, which the caller
 * must treat as a failure rather than as a zero price.
 */
export function pickPrice(
  response: LlamaResponse,
  key: string,
): number | undefined {
  const samples = response.coins?.[key]?.prices;
  if (!Array.isArray(samples) || samples.length === 0) return undefined;
  let max: number | undefined;
  for (const sample of samples) {
    const price = sample?.price;
    if (typeof price !== "number" || !Number.isFinite(price)) continue;
    if (max === undefined || price > max) max = price;
  }
  return max;
}
