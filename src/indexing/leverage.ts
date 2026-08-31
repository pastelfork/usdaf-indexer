import type { Address } from "viem";
import { encodeAbiParameters, getAddress, hexToBigInt, keccak256 } from "viem";

/**
 * Attributing leverage to a trove.
 *
 * A trove's TroveOperation event reports one collateral delta. It does not say
 * how much of that the owner supplied and how much was borrowed inside a
 * flash-loan zapper -- but that split is exactly what a frontend needs to show
 * real user exposure rather than gross position size.
 *
 * The split is recovered by decoding the zapper's calldata from the
 * transaction's traces and matching it to the event. Matching is the hard part:
 * a transaction may contain several zapper calls, so the decoded call has to be
 * tied back to this specific trove. Liquity v2 derives a trove's id
 * deterministically from the caller, the owner and an owner-chosen index, so
 * recomputing that id from the decoded arguments identifies the call
 * unambiguously.
 */

/** Zapper.open_leveraged_trove(address,uint256,uint256,...) */
export const OPEN_LEVERAGED_TROVE_SELECTOR = "0x339f6958";
/** BorrowerOperations.adjustTrove(uint256,uint256,bool,...) */
export const ADJUST_TROVE_SELECTOR = "0x84e5253c";

/**
 * Block at which the leverage zapper was deployed. Before it, no trove could
 * be leveraged, so the trace lookup is skipped entirely.
 *
 * This is a BLOCK NUMBER. A previous version compared it against
 * `event.block.timestamp`, which is always far larger, so the guard never
 * fired and every pre-zapper open and adjust paid for a trace_transaction call
 * that could not match anything.
 */
export const ZAPPER_DEPLOYMENT_BLOCK = 23_090_319n;

/**
 * Liquity v2 trove operations, by their position in the ITroveEvents enum.
 *
 * Only some of these move collateral. An on-chain census across all six
 * branches found 230 openTrove, 51 openTroveAndJoinBatch, 265 closeTrove and
 * 1369 adjustTrove events carrying a collateral change; adjustTroveInterestRate,
 * setInterestBatchManager and removeFromBatch never carry one.
 */
export const TroveOperationKind = {
  openTrove: 0,
  closeTrove: 1,
  adjustTrove: 2,
  openTroveAndJoinBatch: 7,
} as const;

/**
 * Operations whose collateral change is attributable to someone.
 *
 * openTroveAndJoinBatch is an open like any other -- omitting it recorded zero
 * owner collateral for 18% of all opens despite real deposits. closeTrove
 * returns collateral to the owner, and the zapper exposes no close function
 * (only open_leveraged_trove, lever_up_trove and lever_down_trove, the last
 * two of which surface as adjustTrove), so a close is always the owner's.
 */
export const COLLATERAL_MOVING_OPERATIONS: readonly number[] = [
  TroveOperationKind.openTrove,
  TroveOperationKind.closeTrove,
  TroveOperationKind.adjustTrove,
  TroveOperationKind.openTroveAndJoinBatch,
];

/** Opens, where the zapper's open_leveraged_trove calldata may apply. */
export const OPEN_OPERATIONS: readonly number[] = [
  TroveOperationKind.openTrove,
  TroveOperationKind.openTroveAndJoinBatch,
];

/**
 * Recompute a trove id the way BorrowerOperations.sol does:
 * uint256(keccak256(abi.encode(msg.sender, owner, ownerIndex))).
 *
 * `caller` is the zapper, because the zapper is msg.sender when it opens a
 * trove on the owner's behalf.
 */
export function deriveTroveId(
  caller: Address,
  owner: Address,
  ownerIndex: bigint,
): bigint {
  return hexToBigInt(
    keccak256(
      encodeAbiParameters(
        [
          { name: "caller", type: "address" },
          { name: "owner", type: "address" },
          { name: "ownerIndex", type: "uint256" },
        ],
        [getAddress(caller), getAddress(owner), ownerIndex],
      ),
    ),
  );
}

/** Absolute value of a signed collateral delta. */
export const abs = (value: bigint): bigint => (value < 0n ? -value : value);

export type Trace = {
  action?: {
    from?: string;
    to?: string;
    input?: string;
  };
};

/**
 * Calldata of every trace in a transaction matching a selector, and optionally
 * a caller and callee. Traces from an archive node are untyped, so this
 * narrows them once here instead of at each use.
 */
export function callsMatching(
  traces: readonly Trace[],
  filter: { selector: string; from?: Address; to?: Address },
): `0x${string}`[] {
  const matches: `0x${string}`[] = [];
  for (const trace of traces) {
    const action = trace.action;
    if (action?.input === undefined || action.to === undefined) continue;
    if (!action.input.startsWith(filter.selector)) continue;
    if (filter.to !== undefined && getAddress(action.to) !== filter.to)
      continue;
    if (
      filter.from !== undefined &&
      (action.from === undefined || getAddress(action.from) !== filter.from)
    ) {
      continue;
    }
    matches.push(action.input as `0x${string}`);
  }
  return matches;
}
