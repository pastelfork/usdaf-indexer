/**
 * Stability Pool deposit accounting.
 *
 * A depositor's balance is not the running sum of their top-ups and
 * withdrawals. In Liquity v2 the Stability Pool absorbs liquidated debt by
 * burning deposits pro rata, and yield accrues to the deposit unless the
 * depositor claims it. Both happen without the depositor doing anything, and
 * both are reported on the next DepositOperation as amounts accrued *since the
 * last operation*.
 *
 * Tracking only `topUpOrWithdrawal` therefore drifts from the real compounded
 * deposit as soon as a liquidation or any yield accrual occurs -- and drifts
 * downward, because a withdrawal of principal-plus-yield is larger than the
 * top-ups that were recorded. Clamping the result at zero hides the drift
 * without fixing it.
 */
export type DepositOperationEvent = {
  /** Deposit burned to absorb liquidated debt since the last operation. */
  depositLossSinceLastOperation: bigint;
  /** Signed user-initiated change: positive on top-up, negative on withdraw. */
  topUpOrWithdrawal: bigint;
  /** Yield accrued to the deposit since the last operation. */
  yieldGainSinceLastOperation: bigint;
  /** Portion of that yield paid out rather than compounded. */
  yieldGainClaimed: bigint;
};

/**
 * Compute a depositor's balance after a DepositOperation.
 *
 * Unclaimed yield compounds into the deposit; claimed yield leaves it. The
 * result is floored at zero because a full withdrawal reports the entire
 * compounded position, which can exceed our running total by a rounding
 * remainder — but any larger shortfall means missing history, which
 * `pnpm reconcile` is there to surface.
 */
export function applyDepositOperation(
  current: bigint,
  event: DepositOperationEvent,
): bigint {
  const compoundedYield =
    event.yieldGainSinceLastOperation - event.yieldGainClaimed;
  const next =
    current -
    event.depositLossSinceLastOperation +
    compoundedYield +
    event.topUpOrWithdrawal;
  return next < 0n ? 0n : next;
}
