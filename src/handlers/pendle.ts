import type { Context } from "ponder:registry";
import { ponder } from "ponder:registry";
import {
  PendleBooster,
  PendleBoosterIndex,
  PendleLpPosition,
} from "ponder:schema";
import type { Address } from "viem";
import { getAddress, zeroAddress } from "viem";
import { markets } from "../config/pendleMarkets";

/**
 * Pendle LP positions.
 *
 * As with Curve pools, a Pendle LP position can be held directly or deposited
 * into a booster -- Penpie, StakeDAO or Equilibria -- each of which issues its
 * own receipt. The boosters are discovered from their factory events keyed by
 * the LP address, so a newly launched booster pool is picked up without a code
 * change and without hardcoding a receipt-token address.
 */

/** Move LP-denominated value for one market, upserting on both sides. */
async function movePendle(
  db: Context["db"],
  args: { market: Address; from: Address; to: Address; amount: bigint },
): Promise<void> {
  const { amount } = args;
  if (amount === 0n) return;
  const market = getAddress(args.market);

  const shift = async (who: Address, delta: bigint) => {
    if (who === zeroAddress) return;
    await db
      .insert(PendleLpPosition)
      .values({ market, depositor: getAddress(who), balance: delta })
      .onConflictDoUpdate((row) => ({ balance: row.balance + delta }));
  };

  await shift(args.from, -amount);
  await shift(args.to, amount);
}

/** Namespaced keys for the booster reverse index. */
const indexKey = {
  receipt: (address: Address) => `receipt:${getAddress(address)}`,
  gauge: (address: Address) => `gauge:${getAddress(address)}`,
  staking: (address: Address) => `staking:${getAddress(address)}`,
  eqb: (pid: bigint) => `eqb:${pid}`,
};

/** Point a booster key at a market, so its events can be attributed later. */
async function indexBooster(
  db: Context["db"],
  key: string,
  market: Address,
): Promise<void> {
  await db
    .insert(PendleBoosterIndex)
    .values({ key, market: getAddress(market) })
    .onConflictDoUpdate({ market: getAddress(market) });
}

/**
 * Resolve a booster key to its market, or undefined if it is not one of ours.
 *
 * Served from Ponder's write cache, so the overwhelming majority of events --
 * every unrelated pool on mainnet -- cost a cache hit and nothing more.
 */
async function marketFor(
  db: Context["db"],
  key: string,
): Promise<`0x${string}` | undefined> {
  const row = await db.find(PendleBoosterIndex, { key });
  return row?.market;
}

const isTracked = (market: string) => markets.includes(getAddress(market));

// --- Direct LP -------------------------------------------------------------

ponder.on("PendleLp:Transfer", async ({ event, context }) => {
  await movePendle(context.db, {
    market: event.log.address,
    from: event.args.from,
    to: event.args.to,
    amount: event.args.value,
  });
});

// --- Penpie ----------------------------------------------------------------

ponder.on("PenpieStaking:PoolAdded", async ({ event, context }) => {
  if (!isTracked(event.args._market)) return;
  const market = getAddress(event.args._market);
  const penpieReceiptToken = getAddress(event.args._receiptToken);
  await context.db
    .insert(PendleBooster)
    .values({ market, penpieReceiptToken })
    .onConflictDoUpdate({ penpieReceiptToken });
  await indexBooster(context.db, indexKey.receipt(penpieReceiptToken), market);
});

ponder.on("PenpieReceipt:Transfer", async ({ event, context }) => {
  const market = await marketFor(
    context.db,
    indexKey.receipt(event.log.address),
  );
  if (market === undefined) return;

  await movePendle(context.db, {
    market,
    from: event.args.from,
    to: event.args.to,
    amount: event.args.value,
  });
});

// --- StakeDAO --------------------------------------------------------------

ponder.on("SdPendleVaultFactory:VaultDeployed", async ({ event, context }) => {
  if (!isTracked(event.args.lptToken)) return;
  const market = getAddress(event.args.lptToken);
  const stakedaoStakingToken = getAddress(event.args.proxy);
  await context.db
    .insert(PendleBooster)
    .values({ market, stakedaoStakingToken })
    .onConflictDoUpdate({ stakedaoStakingToken });
  await indexBooster(
    context.db,
    indexKey.staking(stakedaoStakingToken),
    market,
  );
});

ponder.on("SdPendleVaultFactory:GaugeDeployed", async ({ event, context }) => {
  const market = await marketFor(
    context.db,
    indexKey.staking(event.args.stakeToken),
  );
  if (market === undefined) return;

  await context.db
    .update(PendleBooster, { market })
    .set({ stakedaoGauge: getAddress(event.args.proxy) });
  await indexBooster(context.db, indexKey.gauge(event.args.proxy), market);
});

// The StakeDAO Pendle gauge follows the v1 flow: the staking token's own burns
// are the gauge unwinding itself, and Withdraw cancels the router's credit.
ponder.on("SdPendleGauge:Transfer", async ({ event, context }) => {
  const market = await marketFor(context.db, indexKey.gauge(event.log.address));
  if (market === undefined) return;
  const booster = await context.db.find(PendleBooster, { market });

  const from = getAddress(event.args._from);
  const stakingToken = booster?.stakedaoStakingToken ?? null;

  await movePendle(context.db, {
    market,
    from:
      stakingToken !== null && from === getAddress(stakingToken)
        ? zeroAddress
        : from,
    to: event.args._to,
    amount: event.args._value,
  });
});

ponder.on("SdPendleGauge:Withdraw", async ({ event, context }) => {
  const market = await marketFor(context.db, indexKey.gauge(event.log.address));
  if (market === undefined) return;

  await movePendle(context.db, {
    market,
    from: event.args.provider,
    to: zeroAddress,
    amount: event.args.value,
  });
});

// --- Equilibria ------------------------------------------------------------

ponder.on("EqbPendleBooster:PoolAdded", async ({ event, context }) => {
  if (!isTracked(event.args._market)) return;
  const market = getAddress(event.args._market);
  await context.db
    .insert(PendleBooster)
    .values({ market, eqbPoolId: event.args._pid })
    .onConflictDoUpdate({ eqbPoolId: event.args._pid });
  await indexBooster(context.db, indexKey.eqb(event.args._pid), market);
});

ponder.on("EqbPendleBooster:Deposited", async ({ event, context }) => {
  const market = await marketFor(context.db, indexKey.eqb(event.args._poolid));
  if (market === undefined) return;

  await movePendle(context.db, {
    market,
    from: zeroAddress,
    to: event.args._user,
    amount: event.args._amount,
  });
});

ponder.on("EqbPendleBooster:Withdrawn", async ({ event, context }) => {
  const market = await marketFor(context.db, indexKey.eqb(event.args._poolid));
  if (market === undefined) return;

  await movePendle(context.db, {
    market,
    from: event.args._user,
    to: zeroAddress,
    amount: event.args._amount,
  });
});
