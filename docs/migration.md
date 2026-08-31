# Schema migration

The schema changed in a way that is **not backwards compatible**. If you have a
consumer querying an older deployment, read this before redeploying.

## Why it changed

The old schema stored one column per collateral branch:

```
prices(timestamp, ysyBOLD, scrvUSD, sUSDS, sfrxUSD, tBTC, WBTC)
interest_rewards(timestamp, ysyBOLD, scrvUSD, ...)
sp_usdaf_balances(timestamp, ysyBOLD, scrvUSD, ...)
current_sp_depositors_balances(depositor, ysyBOLD, scrvUSD, ...)
```

and one table per pool, each with an identical shape:

```
usdaf_lp_balance, afcvx_lp_balance, lqtyforks_lp_balance,
fraxaf_lp_balance, dsa_lp_balance
```

Adding a seventh collateral branch meant altering five tables and every handler
that wrote them. Adding a pool meant a new table and a copy of an existing
handler. Both shapes also forced handlers to index columns dynamically, which
defeated type checking and required unchecked casts throughout.

Branches and pools are now rows, not columns.

## Deploying safely

Ponder isolates each deployment behind `--schema`, so the new version can
backfill while the old one keeps serving:

```bash
pnpm start --schema v2      # backfills alongside the running v1
```

Cut consumers over once `v2` reaches the tip, then retire `v1`. Nothing
overwrites the old schema, so a rollback is just pointing back at it.

## Mapping

| Old | New |
| --- | --- |
| `prices(timestamp, <symbol>)` | `collateral_price(day, branch, price)` |
| `interest_rewards(timestamp, <symbol>)` | `sp_reward(day, branch, kind='interest', amount)` |
| `liquidation_rewards(timestamp, <symbol>)` | `sp_reward(day, branch, kind='liquidation', amount)` |
| `sp_usdaf_balances(timestamp, <symbol>)` | `sp_balance_daily(day, branch, amount)` |
| `current_sp_usdaf_balances(<symbol>)` | `sp_balance(branch, amount, last_updated)` |
| `current_sp_depositors_balances(depositor, <symbol>)` | `sp_deposit(branch, depositor, amount)` |
| `usdaf_lp_balance(depositor, balance)` | `pool_position` where `pool='scrvusd-usdaf'` |
| `afcvx_lp_balance(depositor, balance)` | `pool_position` where `pool='cvx-afcvx'` |
| `lqtyforks_lp_balance(depositor, balance)` | `pool_position` where `pool='lqtyforks'` |
| `fraxaf_lp_balance(depositor, balance)` | `pool_position` where `pool='fraxaf'` |
| `dsa_lp_balance(depositor, balance)` | `pool_position` where `pool='dsa'` |
| `*.yvaultShares` | `pool_wrapper_position` where `wrapper='yearn'` |
| `*.beefyShares` | `pool_wrapper_position` where `wrapper='beefy'` |
| `pendle_lp_balance(id='<market>-<user>')` | `pendle_lp_position(market, depositor, balance)` |
| `euler_frontier_balance(depositor, usdcShares, ...)` | `euler_position(market, depositor, shares)` |
| `dsa_lp_convex_vault_mapping` | `convex_fxn_vault` |
| `veasf_locks` | `veasf_lock` |
| `veasf_locks_frozen` | `veasf_lock_frozen` |
| `trove_operation.op` | `trove_operation.operation_kind` |

`branch` values are the collateral symbols: `ysyBOLD`, `scrvUSD`, `sUSDS`,
`sfrxUSD`, `tBTC`, `WBTC`. `pool` values are the ids in `src/config/pools.ts`.

## Rewriting queries

A query that read one column per branch becomes a filter:

```sql
-- before
SELECT timestamp, "scrvUSD" FROM sp_usdaf_balances ORDER BY timestamp;

-- after
SELECT day, amount FROM sp_balance_daily
WHERE branch = 'scrvUSD' ORDER BY day;
```

To recover the old wide shape, pivot:

```sql
SELECT day,
       MAX(amount) FILTER (WHERE branch = 'ysyBOLD') AS "ysyBOLD",
       MAX(amount) FILTER (WHERE branch = 'scrvUSD') AS "scrvUSD",
       MAX(amount) FILTER (WHERE branch = 'sUSDS')   AS "sUSDS",
       MAX(amount) FILTER (WHERE branch = 'sfrxUSD') AS "sfrxUSD",
       MAX(amount) FILTER (WHERE branch = 'tBTC')    AS "tBTC",
       MAX(amount) FILTER (WHERE branch = 'WBTC')    AS "WBTC"
FROM sp_balance_daily
GROUP BY day
ORDER BY day;
```

A pool balance with its vault shares alongside, as the old `*_lp_balance`
tables presented it:

```sql
SELECT p.depositor,
       p.balance,
       COALESCE(y.shares, 0) AS "yvaultShares",
       COALESCE(b.shares, 0) AS "beefyShares"
FROM pool_position p
LEFT JOIN pool_wrapper_position y
       ON y.pool = p.pool AND y.depositor = p.depositor AND y.wrapper = 'yearn'
LEFT JOIN pool_wrapper_position b
       ON b.pool = p.pool AND b.depositor = p.depositor AND b.wrapper = 'beefy'
WHERE p.pool = 'scrvusd-usdaf';
```

Wrap either in a `CREATE VIEW` under the old table's name if you would rather
not change the consumer.

## Values that also changed

Two changes affect numbers, not just shape:

- **Prices** were 32-bit floats and are now integers scaled to 18 decimals.
  Divide by `1e18`. The old type carried roughly seven significant digits,
  which lost cents on BTC-denominated collateral.
- **Stability Pool deposits** previously summed only `topUpOrWithdrawal`,
  ignoring deposits burned by liquidations and yield that compounds in. They are
  now set absolutely from the pool's own `DepositUpdated._newDeposit`. Values in
  `sp_deposit` will not match the old `current_sp_depositors_balances` for any
  depositor who lived through a liquidation — the new figure is the correct one.
- **Collateral prices** are now the latest sample in the query window rather
  than the maximum. The maximum is defensible for a yield-bearing collateral
  that only ratchets upward, but two branches are BTC-denominated and move both
  ways, so it systematically overstated them.
- **Trove operations** now attribute collateral for `openTroveAndJoinBatch`
  (18% of all opens) and `closeTrove`, which previously recorded
  `ownerCollChange = 0` despite moving real collateral. Any historical
  "user-deposited collateral" aggregate was short by those positions.

## New columns

`pool_position.is_protocol` flags holders that are infrastructure rather than
users — gauges, vaults, Convex's voter proxy. The old tables had no equivalent,
and summing them without filtering overstated supply severalfold. Use
`WHERE NOT is_protocol` for aggregates.
