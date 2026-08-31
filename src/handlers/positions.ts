import { ponder } from "ponder:registry";
import { ConvexFxnVault } from "ponder:schema";
import { getAddress, zeroAddress } from "viem";
import { FXN_POOLS_BY_PID, poolIdFor, siteFor } from "../config/pools";
import {
  adjustPosition,
  movePosition,
  moveWrapperShares,
} from "../indexing/positions";

/**
 * Every liquidity position in the protocol, tracked in one place.
 *
 * A position in a Curve pool can be held as the LP token itself, staked in a
 * Curve gauge, deposited into Convex, StakeDAO v1 or v2, or wrapped by Yearn
 * or Beefy. Each of those is a separate contract emitting a differently named
 * Transfer event, and several of them stack. The handlers below normalise all
 * of it into one balance per user per pool.
 *
 * Contracts are grouped by wrapper family rather than by pool, so one handler
 * serves every pool in that family and the pool is resolved from the log's
 * address. Adding a pool is an entry in src/config/pools.ts plus its address
 * in ponder.config.ts -- no new handler.
 *
 * The rules below differ between families in ways that are not cosmetic. They
 * were established by replaying mainnet logs and reconciling against on-chain
 * balanceOf; `pnpm reconcile` re-checks them.
 */

// --- LP tokens and gauges --------------------------------------------------

// Curve pool LP token. Transfer(sender, receiver, value).
ponder.on("CurveLp:Transfer", async ({ event, context }) => {
  await movePosition(context.db, {
    pool: poolIdFor(event.log.address),
    from: event.args.sender,
    to: event.args.receiver,
    amount: event.args.value,
  });
});

// Curve LiquidityGaugeV6. Transfer(_from, _to, _value).
//
// Withdrawing burns gauge tokens, so the Transfer to the zero address already
// accounts for the exit. This gauge also emits Withdraw; subscribing to it
// would debit the user a second time, so it is deliberately ignored.
ponder.on("CurveGauge:Transfer", async ({ event, context }) => {
  await movePosition(context.db, {
    pool: poolIdFor(event.log.address),
    from: event.args._from,
    to: event.args._to,
    amount: event.args._value,
  });
});

// StakeDAO LiquidityGaugeV4. Same ABI as the Curve gauge, different flow.
//
// A withdrawal emits three logs: the user's gauge tokens move to a router,
// the gauge's staking_token is burned, and Withdraw names the router as
// provider. So the staking_token burn is skipped here and Withdraw is handled
// below to cancel the router's transient credit. Both are load-bearing.
ponder.on("StakeDaoV1Gauge:Transfer", async ({ event, context }) => {
  const { pool, wrapper } = siteFor(event.log.address);
  const from = getAddress(event.args._from);
  const stakingToken = wrapper?.stakingToken;

  await movePosition(context.db, {
    pool: pool.id,
    from:
      stakingToken !== undefined && from === getAddress(stakingToken)
        ? zeroAddress
        : from,
    to: event.args._to,
    amount: event.args._value,
  });
});

ponder.on("StakeDaoV1Gauge:Withdraw", async ({ event, context }) => {
  await adjustPosition(context.db, {
    pool: poolIdFor(event.log.address),
    who: event.args.provider,
    delta: -event.args.value,
  });
});

// StakeDAO v2 RewardVault. Plain ERC4626-style Transfer(from, to, value).
ponder.on("StakeDaoV2Vault:Transfer", async ({ event, context }) => {
  await movePosition(context.db, {
    pool: poolIdFor(event.log.address),
    from: event.args.from,
    to: event.args.to,
    amount: event.args.value,
  });
});

// --- Convex ----------------------------------------------------------------

// The cvxLP receipt token minted on deposit.
//
// The Booster's Deposited/Withdrawn events are NOT used: they name whoever
// called the Booster, which for a zap or router is not the user -- the router
// takes the receipt and forwards it on, leaving the router with a balance it
// does not hold and the user with a negative one. Following the receipt token
// attributes the position correctly.
ponder.on("ConvexReceipt:Transfer", async ({ event, context }) => {
  await movePosition(context.db, {
    pool: poolIdFor(event.log.address),
    from: event.args.from,
    to: event.args.to,
    amount: event.args.value,
  });
});

// Staking moves the receipt into the reward pool, which the Transfer above
// already debits. Crediting it back here keeps a staked position attributed to
// its owner rather than to the reward pool.
ponder.on("ConvexRewardPool:Staked", async ({ event, context }) => {
  await adjustPosition(context.db, {
    pool: poolIdFor(event.log.address),
    who: event.args.user,
    delta: event.args.amount,
  });
});

ponder.on("ConvexRewardPool:Withdrawn", async ({ event, context }) => {
  await adjustPosition(context.db, {
    pool: poolIdFor(event.log.address),
    who: event.args.user,
    delta: -event.args.amount,
  });
});

// --- Yield vaults ----------------------------------------------------------
//
// Vault shares are not LP tokens: converting needs pricePerShare at read time,
// so they are tracked in their own table rather than summed into the balance.

ponder.on("YearnVault:Transfer", async ({ event, context }) => {
  await moveWrapperShares(context.db, {
    pool: poolIdFor(event.log.address),
    wrapper: "yearn",
    from: event.args.sender,
    to: event.args.receiver,
    amount: event.args.value,
  });
});

ponder.on("BeefyVault:Transfer", async ({ event, context }) => {
  await moveWrapperShares(context.db, {
    pool: poolIdFor(event.log.address),
    wrapper: "beefy",
    from: event.args.from,
    to: event.args.to,
    amount: event.args.value,
  });
});

// --- f(x) gauge ------------------------------------------------------------
//
// Convex deposits into f(x) gauges through a vault proxy created per user, so
// the gauge's holder is the proxy. AddUserVault records the mapping; gauge
// transfers are then attributed back to the owner.

ponder.on("ConvexFxnPoolRegistry:AddUserVault", async ({ event, context }) => {
  // One registry serves every f(x) pool, so filter by pool id.
  const pool = FXN_POOLS_BY_PID.get(event.args.poolid);
  if (pool === undefined) return;

  const vault = await context.client.readContract({
    abi: context.contracts.ConvexFxnPoolRegistry.abi,
    address: event.log.address,
    functionName: "vaultMap",
    args: [event.args.poolid, event.args.user],
  });

  await context.db
    .insert(ConvexFxnVault)
    .values({
      vault: getAddress(vault),
      user: getAddress(event.args.user),
      transactionHash: event.transaction.hash,
    })
    // AddUserVault can be re-emitted for an existing vault; the mapping is
    // immutable, so the first write wins.
    .onConflictDoNothing();
});

ponder.on("FxnGauge:Transfer", async ({ event, context }) => {
  const pool = poolIdFor(event.log.address);

  // Resolve proxies back to their owner, leaving other addresses untouched.
  const owner = async (address: `0x${string}`) => {
    if (address === zeroAddress) return zeroAddress;
    const normalized = getAddress(address);
    const vault = await context.db.find(ConvexFxnVault, { vault: normalized });
    return vault?.user ?? normalized;
  };

  await movePosition(context.db, {
    pool,
    from: await owner(event.args.from),
    to: await owner(event.args.to),
    amount: event.args.value,
  });
});
