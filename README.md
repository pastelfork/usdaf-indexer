# USDaf Indexer

[![CI](https://github.com/pastelfork/usdaf-indexer/actions/workflows/ci.yml/badge.svg)](https://github.com/pastelfork/usdaf-indexer/actions/workflows/ci.yml)

A production EVM indexer for [Asymmetry Finance](https://asymmetry.finance)'s
USDaf, a Liquity v2 fork on Ethereum mainnet. It powers protocol metrics on the
frontend — Stability Pool APYs, TVL, collateral prices — and was the data
pipeline behind the protocol's points program, which needed an accurate
per-user position for every address in the system.

Built with [Ponder](https://ponder.sh), TypeScript and viem.

```bash
pnpm install
cp .env.example .env.local   # add an archive RPC URL
pnpm dev
```

---

## The problem this solves

Indexing a token balance is easy. Indexing a **position** is not.

A user who provides liquidity to one Curve pool might hold the LP token in
their wallet. Or stake it in the Curve gauge. Or deposit it into Convex, which
mints a receipt token they can then stake again — or transfer to someone else.
Or into StakeDAO, which has two incompatible gauge generations live at once. Or
wrap it in a Yearn or Beefy vault, which issues shares in a different unit
entirely.

All of these are the same underlying position. A points program that misses any
one of them silently under-credits real users.

```mermaid
graph LR
    U[User's position] --> LP[Curve LP token]
    LP --> CG[Curve gauge]
    LP --> CVX[Convex]
    LP --> SD1[StakeDAO v1 gauge]
    LP --> SD2[StakeDAO v2 vault]
    LP --> YV[Yearn vault]
    LP --> BV[Beefy vault]
    CVX --> CVXR[cvxLP receipt]
    CVXR --> CVXS[Convex reward pool]
    SD1 --> SDR[StakeDAO router]

    style U fill:#2d3748,stroke:#4a5568,color:#fff
    style LP fill:#2c5282,stroke:#2b6cb0,color:#fff
```

The indexer collapses that fan-out back into one balance per user per pool,
across five Curve pools, three Pendle markets and their boosters (Penpie,
StakeDAO, Equilibria), and Euler lending markets.

### Why it is harder than it looks

The wrapper contracts do not agree on anything.

`Transfer` alone comes in three argument spellings, and which one a contract
uses is not predictable from what the contract does:

| Signature | Contracts |
| --- | --- |
| `(from, to, value)` | ERC20, USDaf, afCVX, Beefy, Euler, PendleMarketV3, **StakeDAO v2**, f(x) gauge |
| `(sender, receiver, value)` | **Curve pool**, Yearn v2, Yearn v3 |
| `(_from, _to, _value)` | **Curve gauge**, **StakeDAO v1 gauge** |

Worse, contracts with *identical* ABIs need *different* handling. The Curve
gauge and the StakeDAO v1 gauge expose the same three events. But:

- **Curve gauge** — withdrawing burns gauge tokens, so `Transfer(user → 0x0)`
  fully accounts for the exit. Its `Withdraw` event must be **ignored**, or the
  user is debited twice.
- **StakeDAO v1 gauge** — withdrawing emits three logs: the user's tokens move
  to a *router*, the gauge's `staking_token` is burned, and `Withdraw` names the
  router as provider. So the staking-token burn must be **skipped** and
  `Withdraw` must be **handled**, to cancel the credit the router picks up.

Getting either backwards produces balances that look plausible and are wrong.

## Proving it is right

Wrong balances are indistinguishable from right ones by inspection, so the
repository ships a differential check:

```bash
pnpm reconcile                 # every pool
pnpm reconcile scrvusd-usdaf   # one pool
```

`scripts/reconcile.ts` replays every relevant mainnet log, applies the rules
independently of the handlers, and compares the result against on-chain
`balanceOf` for every address it has ever seen. It needs no database, so it
runs against a fresh clone.

```
scrvUSD/USDaf (Curve)  [scrvusd-usdaf]
========================================================================
  OK    LP token                     195 holders
  OK    ScrvusdUsdafGauge            105 holders
  OK    ScrvusdUsdafSdGauge           24 holders
  OK    ScrvusdUsdafSdGaugeV2         22 holders
  OK    convex pid 484                69 holders
```

The rules are deliberately re-derived rather than imported from the handlers —
a check that calls the code it is checking can only prove self-consistency.
That independence is what caught a real attribution bug:

> Convex positions were keyed off the Booster's `Deposited`/`Withdrawn` events,
> which name **whoever called the Booster**. When a router deposits with
> `stake=false`, takes the cvxLP receipt and forwards it to the actual user, the
> router accrues a balance it does not hold and the user goes negative. The fix
> was to follow the receipt token and reward pool instead of the entry-point
> event — the same principle the rest of the codebase already used.

## Leverage attribution

USDaf lets users open leveraged troves through a flash-loan zapper. The
`TroveOperation` event reports a single collateral delta and cannot say how much
of it the owner actually supplied — but that split is exactly what a frontend
needs to show real exposure rather than gross position size.

`src/indexing/leverage.ts` recovers it by reading the transaction's traces and
decoding the zapper's calldata. The hard part is matching: one transaction may
contain several zapper calls, so a decoded call has to be tied back to *this*
trove. Liquity v2 derives a trove id deterministically:

```solidity
troveId = uint256(keccak256(abi.encode(msg.sender, owner, ownerIndex)))
```

Recomputing that from the decoded arguments identifies the call unambiguously,
splitting the delta into `ownerCollChange` and `leveragedCollChange`.

## Architecture

```
ponder.config.ts          Contracts, grouped by wrapper family
ponder.schema.ts          20 tables
src/
  config/
    protocol.ts           The six collateral branches — single source of truth
    pools.ts              Pools and every wrapper a position can hide in
    env.ts                Validated environment
  indexing/               Pure logic, unit-tested without a chain
    positions.ts          Balance movement primitives
    stabilityPool.ts      Deposit accounting
    leverage.ts           Trove id derivation, trace matching
    prices.ts             Fixed-point scaling
  handlers/               Thin event handlers over the above
scripts/reconcile.ts      On-chain differential check
```

Two ideas do most of the work.

**A branch table.** USDaf has six collateral branches, each with its own
TroveManager, StabilityPool, PriceFeed, zapper and BorrowerOperations. All of it
lives in one table in `src/config/protocol.ts`; adding a seventh branch is one
entry.

**A pool registry.** `src/config/pools.ts` declares each pool and every wrapper
a position can hide in. Contracts in `ponder.config.ts` are grouped by *wrapper
family* rather than by pool, so one handler serves every pool in that family and
resolves the pool from the log's address. Adding a pool is a registry entry —
no new handler, no new table.

Handlers stay thin because the logic that is worth testing lives in `indexing/`,
where it can be tested without an RPC or a database.

## Running it

**Requirements:** Node ≥ 22, pnpm, and an Ethereum archive RPC **with
`trace_transaction` support** (Alchemy, QuickNode, Erigon, Reth). Leverage
attribution reads traces; an endpoint without them will fail there.

```bash
pnpm install
cp .env.example .env.local
pnpm dev                        # local dev, embedded PGlite database
pnpm start --schema v1          # production, requires DATABASE_URL
```

Without `DATABASE_URL` Ponder uses an embedded PGlite database under `.ponder/`
— fine locally, but it does not survive a restart.

Once running:

- GraphQL — `http://localhost:42069/graphql`
- SQL over HTTP — `http://localhost:42069/sql/*`
- Health — `http://localhost:42069/health`

`--schema` isolates a deployment's tables, so a new version can backfill while
the previous one keeps serving. See
[Ponder's self-hosting guide](https://ponder.sh/docs/production/self-hosting).

## Development

```bash
pnpm typecheck    # tsc
pnpm lint         # biome
pnpm format       # biome, writing fixes
pnpm test         # vitest — 45 unit tests, no RPC needed
pnpm reconcile    # differential check against mainnet (needs an RPC)
```

CI runs codegen, typecheck, lint and tests on every push.

## Schema

Two conventions run through `ponder.schema.ts`:

- Branches and pools are identified by a **stable text key**, never a column per
  branch. The previous schema had one column per collateral, so adding a branch
  meant altering five tables and every handler that wrote them.
- Amounts are **integers in their token's precision**, never floats. Prices are
  scaled to 18 decimals.

| Table | Contents |
| --- | --- |
| `pool_position` | LP-denominated position per pool per user, all wrappers summed |
| `pendle_booster_index` | Reverse index from booster contract to Pendle market |
| `pool_wrapper_position` | Yearn/Beefy vault **shares** — a different unit, tracked apart |
| `pendle_lp_position` | Pendle LP, direct or via Penpie/StakeDAO/Equilibria |
| `pendle_booster` | Booster contracts discovered from factory events |
| `euler_position` | Euler frontier positions, in eVault shares |
| `sp_balance`, `sp_balance_daily` | Stability Pool USDaf, current and end-of-day |
| `sp_reward` | Daily interest and liquidation rewards per pool |
| `sp_deposit` | Per-user Stability Pool deposits |
| `collateral_price` | Daily collateral prices, 18 decimals |
| `trove_operation` | Trove operations with leverage attributed |
| `trove_updated`, `redemption` | Trove state and redemptions |
| `afcvx_balance`, `susdaf_balance` | Standalone token balances |
| `veasf_lock*` | veASF lock lifecycle |
| `convex_fxn_vault` | Convex f(x) proxy → owner mapping |

Daily tables have a row only for days on which something changed, so a consumer
plotting a series must forward-fill.

`pool_position.is_protocol` marks holders that are infrastructure — a gauge, a
vault, Convex's voter proxy. They really do hold the tokens, so they are indexed
and reconciled, but a Convex deposit moves the LP to the voter proxy *and* mints
gauge tokens to it, so the proxy accrues twice the deposit. Aggregate over user
positions with `WHERE NOT is_protocol`; per-user queries are unaffected.

## Known limitations

Documented rather than hidden, because each is a deliberate trade-off:

- **Stability Pool deposits are exact as of each depositor's last operation.**
  A liquidation between two of a depositor's operations changes their compounded
  deposit without emitting anything per depositor, so the stored value is
  stale-high until they next act. Computing it otherwise means replaying the
  pool's P/S snapshot maths for every depositor on every liquidation.
- **Equilibria's Pendle receipt token is not indexed.** Positions there are
  attributed from `Deposited`/`Withdrawn`, which names the caller — the same
  weakness that was fixed for Convex. If the receipt is transferred between
  addresses, attribution follows the depositor rather than the holder. The fix
  is structurally identical to the Convex one but is not yet covered by
  `reconcile`, and shipping an unverified change to position accounting is worse
  than a documented gap.
- **`reconcile` does not cover Pendle or the f(x) gauge.** f(x) attribution goes
  through Convex per-user vault proxies, which the check does not resolve.
- **Daily rows are sparse.** No row is written for a day in which nothing
  changed; forward-fill when plotting.

## Further reading

- [Adding a pool](docs/adding-a-pool.md) — the common extension, end to end
- [Schema migration](docs/migration.md) — mapping from the previous schema, and
  how to redeploy without breaking a live consumer

## License

MIT
