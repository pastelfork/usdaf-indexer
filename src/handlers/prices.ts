import { ponder } from "ponder:registry";
import { CollateralPrice } from "ponder:schema";
import { erc4626Abi } from "viem";
import { BRANCHES } from "../config/protocol";
import {
  type LlamaResponse,
  pickPrice,
  toFixedPrice,
} from "../indexing/prices";
import { startOfDayUTC } from "../lib/time";

const LLAMA_ENDPOINT = "https://coins.llama.fi/batchHistorical";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;

/** Fetch JSON with a timeout and bounded retry on transient failures. */
async function fetchJson(url: string): Promise<LlamaResponse> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`${response.status} ${response.statusText}`);
      }
      return (await response.json()) as LlamaResponse;
    } catch (error) {
      lastError = error;
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      }
    }
  }
  throw new Error(`DefiLlama request failed after ${MAX_ATTEMPTS} attempts`, {
    cause: lastError,
  });
}

/**
 * Daily collateral prices, one row per branch per day.
 *
 * Scheduled by block interval rather than by wall clock so that historical
 * backfill and realtime indexing produce the same rows.
 *
 * Failures throw. An earlier version logged and continued, which left a silent
 * gap for that day -- and because consumers forward-fill a sparse series, a
 * missing day is indistinguishable from an unchanged one. Letting Ponder retry
 * the block is the safer failure mode.
 */
ponder.on("PricesUpdate:block", async ({ event, context }) => {
  const day = startOfDayUTC(event.block.timestamp);

  const quoted = BRANCHES.filter((b) => b.priceSource.kind === "defillama");
  const keyFor = (coingeckoId: string) => `coingecko:${coingeckoId}`;

  // A one-day window ending at the target midnight; see pickPrice.
  const window = Object.fromEntries(
    quoted.map((b) => [
      keyFor((b.priceSource as { coingeckoId: string }).coingeckoId),
      [Number(day) - 86_400, Number(day)],
    ]),
  );
  const url = `${LLAMA_ENDPOINT}?coins=${encodeURIComponent(JSON.stringify(window))}`;
  const response = await fetchJson(url);

  for (const branch of BRANCHES) {
    let price: bigint;

    if (branch.priceSource.kind === "erc4626") {
      // No reliable third-party quote; the vault's own redemption rate is the
      // price, and reading it on-chain keeps it consistent with the block.
      price = await context.client.readContract({
        abi: erc4626Abi,
        address: branch.priceSource.vault,
        functionName: "convertToAssets",
        args: [10n ** 18n],
      });
    } else {
      const quote = pickPrice(response, keyFor(branch.priceSource.coingeckoId));
      if (quote === undefined) {
        throw new Error(
          `No price returned for ${branch.symbol} (${branch.priceSource.coingeckoId})`,
        );
      }
      price = toFixedPrice(quote);
    }

    await context.db
      .insert(CollateralPrice)
      .values({ day, branch: branch.symbol, price })
      .onConflictDoUpdate({ price });
  }
});
