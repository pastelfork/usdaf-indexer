import type { Context } from "ponder:registry";
import { ponder } from "ponder:registry";
import { PendleBooster, PendleLpPosition } from "ponder:schema";
import { eq } from "ponder";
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

/**
 * Look up which market a booster contract belongs to.
 *
 * Takes a prebuilt condition so one helper serves lookups by receipt token,
 * gauge address or Equilibria pool id without widening their column types.
 */
const findBooster = (db: Context["db"], where: ReturnType<typeof eq>) =>
  db.sql.query.PendleBooster.findFirst({ where });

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
});

ponder.on("PenpieReceipt:Transfer", async ({ event, context }) => {
  const booster = await findBooster(
    context.db,
    eq(PendleBooster.penpieReceiptToken, getAddress(event.log.address)),
  );
  if (!booster) return;

  await movePendle(context.db, {
    market: booster.market,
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
});

ponder.on("SdPendleVaultFactory:GaugeDeployed", async ({ event, context }) => {
  const booster = await findBooster(
    context.db,
    eq(PendleBooster.stakedaoStakingToken, getAddress(event.args.stakeToken)),
  );
  if (!booster) return;

  await context.db
    .update(PendleBooster, { market: booster.market })
    .set({ stakedaoGauge: getAddress(event.args.proxy) });
});

// The StakeDAO Pendle gauge follows the v1 flow: the staking token's own burns
// are the gauge unwinding itself, and Withdraw cancels the router's credit.
ponder.on("SdPendleGauge:Transfer", async ({ event, context }) => {
  const booster = await findBooster(
    context.db,
    eq(PendleBooster.stakedaoGauge, getAddress(event.log.address)),
  );
  if (!booster) return;

  const from = getAddress(event.args._from);
  const stakingToken = booster.stakedaoStakingToken;

  await movePendle(context.db, {
    market: booster.market,
    from:
      stakingToken !== null && from === getAddress(stakingToken)
        ? zeroAddress
        : from,
    to: event.args._to,
    amount: event.args._value,
  });
});

ponder.on("SdPendleGauge:Withdraw", async ({ event, context }) => {
  const booster = await findBooster(
    context.db,
    eq(PendleBooster.stakedaoGauge, getAddress(event.log.address)),
  );
  if (!booster) return;

  await movePendle(context.db, {
    market: booster.market,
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
});

ponder.on("EqbPendleBooster:Deposited", async ({ event, context }) => {
  const booster = await findBooster(
    context.db,
    eq(PendleBooster.eqbPoolId, event.args._poolid),
  );
  if (!booster) return;

  await movePendle(context.db, {
    market: booster.market,
    from: zeroAddress,
    to: event.args._user,
    amount: event.args._amount,
  });
});

ponder.on("EqbPendleBooster:Withdrawn", async ({ event, context }) => {
  const booster = await findBooster(
    context.db,
    eq(PendleBooster.eqbPoolId, event.args._poolid),
  );
  if (!booster) return;

  await movePendle(context.db, {
    market: booster.market,
    from: event.args._user,
    to: zeroAddress,
    amount: event.args._amount,
  });
});
