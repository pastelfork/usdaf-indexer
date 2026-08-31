import type { Context } from "ponder:registry";
import { ponder } from "ponder:registry";
import { SpBalance, SpBalanceDaily, SpDeposit, SpReward } from "ponder:schema";
import { getAddress, zeroAddress } from "viem";
import {
  branchForStabilityPool,
  branchForTroveManager,
  maybeBranchForStabilityPool,
} from "../config/protocol";
import { startOfDayUTC } from "../lib/time";

/**
 * Stability Pool accounting: pool balances, the rewards that accrue to them,
 * and each depositor's share.
 *
 * Together these are the inputs to Stability Pool APY -- the metric the
 * indexer was originally built to produce.
 */

/** Record the pool's new balance as both current state and end-of-day state. */
async function recordBalance(
  db: Context["db"],
  branch: string,
  delta: bigint,
  blockTimestamp: bigint,
): Promise<void> {
  const balance = await db
    .insert(SpBalance)
    .values({ branch, amount: delta, lastUpdated: blockTimestamp })
    .onConflictDoUpdate((row) => ({
      amount: row.amount + delta,
      lastUpdated: blockTimestamp,
    }));

  // The daily row always holds the latest balance seen that day, so after the
  // day's last event it is the end-of-day balance. Days with no transfers get
  // no row at all, so a consumer plotting a series must forward-fill.
  await db
    .insert(SpBalanceDaily)
    .values({
      day: startOfDayUTC(blockTimestamp),
      branch,
      amount: balance.amount,
    })
    .onConflictDoUpdate({ amount: balance.amount });
}

/**
 * USDaf transfers touching a Stability Pool.
 *
 * A mint straight into a pool is interest; the protocol has no other reason to
 * mint to that address. Any other transfer in or out just moves the balance.
 */
ponder.on("USDaf:Transfer", async ({ event, context }) => {
  const from = getAddress(event.args.from);
  const to = getAddress(event.args.to);
  const value = event.args.value;
  if (value === 0n) return;

  const toBranch = maybeBranchForStabilityPool(to);
  const fromBranch = maybeBranchForStabilityPool(from);
  if (toBranch === undefined && fromBranch === undefined) return;

  if (toBranch !== undefined) {
    if (from === zeroAddress) {
      await context.db
        .insert(SpReward)
        .values({
          day: startOfDayUTC(event.block.timestamp),
          branch: toBranch.symbol,
          kind: "interest",
          amount: value,
        })
        .onConflictDoUpdate((row) => ({ amount: row.amount + value }));
    }
    await recordBalance(
      context.db,
      toBranch.symbol,
      value,
      event.block.timestamp,
    );
  }

  if (fromBranch !== undefined) {
    await recordBalance(
      context.db,
      fromBranch.symbol,
      -value,
      event.block.timestamp,
    );
  }
});

/**
 * Collateral paid to a Stability Pool for absorbing a liquidated trove's debt.
 * Denominated in the branch's collateral, not USDaf.
 */
ponder.on("TroveManager:Liquidation", async ({ event, context }) => {
  const branch = branchForTroveManager(event.log.address);
  const amount = event.args._collSentToSP;
  await context.db
    .insert(SpReward)
    .values({
      day: startOfDayUTC(event.block.timestamp),
      branch: branch.symbol,
      kind: "liquidation",
      amount,
    })
    .onConflictDoUpdate((row) => ({ amount: row.amount + amount }));
});

/**
 * A depositor's position, set from the protocol's own figure.
 *
 * The pool reports the depositor's compounded deposit directly, which is the
 * only reliable source: a deposit does not move only when its owner acts.
 * Liquidations burn deposits pro rata to absorb debt, and yield compounds in
 * unless claimed, so accumulating the signed `_topUpOrWithdrawal` from
 * DepositOperation drifts away from the truth after the first liquidation --
 * downward, because a withdrawal of principal-plus-yield exceeds the top-ups
 * that were recorded. Clamping the result at zero hides the drift rather than
 * fixing it.
 *
 * Known limitation: this is exact as of each depositor's last operation. A
 * liquidation between two of their operations changes the compounded deposit
 * without emitting anything per depositor, so the stored value is stale-high
 * until they next act. Computing it otherwise would mean replaying the pool's
 * P/S snapshot maths for every depositor on every liquidation.
 */
ponder.on("StabilityPool:DepositUpdated", async ({ event, context }) => {
  const branch = branchForStabilityPool(event.log.address);
  const depositor = getAddress(event.args._depositor);
  const amount = event.args._newDeposit;

  await context.db
    .insert(SpDeposit)
    .values({
      branch: branch.symbol,
      depositor,
      amount,
      lastUpdated: event.block.timestamp,
    })
    .onConflictDoUpdate({ amount, lastUpdated: event.block.timestamp });
});
