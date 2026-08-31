/**
 * Convex BaseRewardPool -- the staking side of a Convex pool.
 *
 * Trimmed to the two events the indexer needs. Staking transfers the cvxLP
 * receipt from the user into this contract and emits Staked; withdrawing does
 * the reverse. Tracking both the receipt's Transfer and these events nets out
 * to the user's true position.
 */
export const ConvexBaseRewardPoolAbi = [
  {
    anonymous: false,
    inputs: [
      { indexed: true, name: "user", type: "address" },
      { indexed: false, name: "amount", type: "uint256" },
    ],
    name: "Staked",
    type: "event",
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, name: "user", type: "address" },
      { indexed: false, name: "amount", type: "uint256" },
    ],
    name: "Withdrawn",
    type: "event",
  },
] as const;
