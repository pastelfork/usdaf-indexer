# Adding a pool

The most common change to this indexer is tracking a new liquidity pool. It
takes two edits and no new handler, because contracts are grouped by wrapper
family and the pool is resolved from the log's address at runtime.

## 1. Declare the pool

Add an entry to `POOLS` in `src/config/pools.ts`. List the LP token and every
wrapper a position can be held in:

```ts
{
  id: "myPool-usdaf",
  label: "myPool/USDaf (Curve)",
  lp: {
    contract: "MyPoolLp",
    address: "0x...",
    startBlock: 24000000,
  },
  wrappers: [
    { contract: "MyPoolGauge", address: "0x...", startBlock: 24000010,
      kind: "curveGauge", unit: "lp" },
    { contract: "MyPoolSdGaugeV2", address: "0x...", startBlock: 24100000,
      kind: "stakeDaoV2", unit: "lp" },
    { contract: "ConvexReceipt", address: "0x...", startBlock: 24000000,
      kind: "convex", unit: "lp", pid: 512,
      receipt: "0x...", rewards: "0x..." },
  ],
}
```

`kind` selects the event-handling rule — see `WrapperKind` in the same file for
what each one does and why they differ. `unit` is `"lp"` for anything
denominated in LP tokens, or `"shares"` for a vault whose receipt needs
`pricePerShare` to convert.

### Finding Convex addresses

A Convex pool needs its receipt token and reward pool, both from the Booster:

```
Booster.poolInfo(pid) -> (lptoken, token, gauge, crvRewards, stash, shutdown)
                                    ^^^^^         ^^^^^^^^^^
                                    receipt       rewards
```

Booster is `0xF403C135812408BFbE8713b5A23a04b3D48AAE31`.

Use the **receipt token and reward pool**, not the Booster's `Deposited` and
`Withdrawn` events. Those name whoever called the Booster, which for a zap or
router is not the position's owner.

### StakeDAO v1

A `stakeDaoV1` gauge also needs `stakingToken`, readable from the gauge itself:

```
gauge.staking_token() -> address
```

Its burns must be skipped, and the gauge's `Withdraw` handled. See
`WrapperKind` for why.

## 2. Add the addresses to the config

The address lists in `ponder.config.ts` are derived from the registry, so new
addresses of an **existing** family are picked up automatically — nothing to do.

A family the project has not used before needs a new contract entry and a
handler in `src/handlers/positions.ts`. Follow the existing ones; the handler
body is usually four lines over `movePosition`.

## 3. Verify against the chain

```bash
pnpm reconcile myPool-usdaf
```

This replays the pool's real mainnet logs and compares the result to on-chain
`balanceOf` for every holder. A mismatch means the `kind` is wrong, an address
is wrong, or a `startBlock` is later than the first event that matters.

```
myPool/USDaf (Curve)  [myPool-usdaf]
========================================================================
  OK    LP token                      42 holders
  OK    MyPoolGauge                   17 holders
  OK    convex pid 512                 9 holders
```

Do not skip this. Balances that are wrong look exactly like balances that are
right.

## 4. Run the checks

```bash
pnpm codegen && pnpm typecheck && pnpm lint && pnpm test
```
