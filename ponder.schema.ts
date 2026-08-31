import { onchainTable, primaryKey } from "ponder";

/**
 * Two conventions run through this schema.
 *
 * Collateral branches and pools are identified by a stable text key (the
 * branch's collateral symbol, the pool's registry id) rather than by a column
 * per branch. The previous schema stored one column per collateral -- adding a
 * seventh branch meant altering five tables and every handler that wrote them,
 * and it forced dynamic column indexing that defeated type checking.
 *
 * Amounts are integers in their token's own precision, never floats. Prices
 * are scaled to 18 decimals for the same reason.
 */

/** Whole days, as a unix timestamp at 00:00:00 UTC. */
type Day = bigint;

// ---------------------------------------------------------------------------
// Liquidity positions
// ---------------------------------------------------------------------------

/**
 * A user's position in a pool, denominated in LP tokens, summed across every
 * place the position can be held: the LP token itself, Curve and StakeDAO
 * gauges, and Convex. See src/config/pools.ts for the full set.
 */
export const PoolPosition = onchainTable(
  "pool_position",
  (t) => ({
    pool: t.text().notNull(),
    depositor: t.hex().notNull(),
    balance: t.bigint().notNull().default(0n),
    /**
     * True when the holder is protocol infrastructure -- a gauge, a vault, a
     * staker proxy -- rather than a user. These addresses really do hold the
     * tokens, so they are tracked and reconciled, but an aggregate over user
     * positions must exclude them or it counts the same liquidity twice.
     */
    isProtocol: t.boolean().notNull().default(false),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.pool, table.depositor] }),
  }),
);

/**
 * A position held through a yield vault, denominated in that vault's SHARES.
 * Shares are not interchangeable with LP tokens -- converting needs the
 * vault's pricePerShare at read time -- so they are kept apart from
 * PoolPosition.balance rather than summed into it.
 */
export const PoolWrapperPosition = onchainTable(
  "pool_wrapper_position",
  (t) => ({
    pool: t.text().notNull(),
    depositor: t.hex().notNull(),
    /** Wrapper family: "yearn" or "beefy". */
    wrapper: t.text().notNull(),
    shares: t.bigint().notNull().default(0n),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.pool, table.depositor, table.wrapper] }),
  }),
);

/** Pendle LP, held directly or through Penpie, StakeDAO or Equilibria. */
export const PendleLpPosition = onchainTable(
  "pendle_lp_position",
  (t) => ({
    market: t.hex().notNull(),
    depositor: t.hex().notNull(),
    balance: t.bigint().notNull().default(0n),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.market, table.depositor] }),
  }),
);

/**
 * Booster contracts discovered from factory events, keyed by Pendle market.
 * Discovering these rather than hardcoding them means a new booster pool is
 * picked up without a code change.
 */
export const PendleBooster = onchainTable("pendle_booster", (t) => ({
  market: t.hex().primaryKey(),
  stakedaoStakingToken: t.hex(),
  stakedaoGauge: t.hex(),
  penpieReceiptToken: t.hex(),
  eqbPoolId: t.bigint(),
}));

/**
 * Reverse index from a booster contract back to its Pendle market.
 *
 * The booster subscriptions are factory-based and therefore fire for every
 * Penpie receipt token, StakeDAO Pendle gauge and Equilibria pool on mainnet --
 * hundreds of pools, to find three. Resolving that through `db.sql` would be
 * costly beyond the query itself: Ponder flushes its entire write cache before
 * any raw SQL, so it would tear down write batching on every one of those
 * events. A primary-keyed lookup goes through `db.find`, which the cache serves.
 *
 * Keys are namespaced: "receipt:0x..", "gauge:0x..", "staking:0x..", "eqb:<pid>".
 */
export const PendleBoosterIndex = onchainTable("pendle_booster_index", (t) => ({
  key: t.text().primaryKey(),
  market: t.hex().notNull(),
}));

/**
 * Convex routes f(x) gauge deposits through a per-user vault proxy, so the
 * gauge's token holder is the proxy, not the user. This maps it back.
 */
export const ConvexFxnVault = onchainTable("convex_fxn_vault", (t) => ({
  vault: t.hex().primaryKey(),
  user: t.hex().notNull(),
  transactionHash: t.hex().notNull(),
}));

/** Lending-market position, denominated in eVault shares. */
export const EulerPosition = onchainTable(
  "euler_position",
  (t) => ({
    /** Underlying asset symbol: "USDC", "USDaf" or "USDT". */
    market: t.text().notNull(),
    depositor: t.hex().notNull(),
    shares: t.bigint().notNull().default(0n),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.market, table.depositor] }),
  }),
);

// ---------------------------------------------------------------------------
// Token balances
// ---------------------------------------------------------------------------

/** afCVX held directly, not as part of an LP position. */
export const AfcvxBalance = onchainTable("afcvx_balance", (t) => ({
  depositor: t.hex().primaryKey(),
  balance: t.bigint().notNull().default(0n),
}));

/** sUSDaf vault shares. */
export const SusdafBalance = onchainTable("susdaf_balance", (t) => ({
  depositor: t.hex().primaryKey(),
  balance: t.bigint().notNull().default(0n),
}));

// ---------------------------------------------------------------------------
// Stability Pool
// ---------------------------------------------------------------------------

/** Current USDaf held by each branch's Stability Pool. */
export const SpBalance = onchainTable("sp_balance", (t) => ({
  branch: t.text().primaryKey(),
  amount: t.bigint().notNull().default(0n),
  /** Block timestamp of the last change, not rounded to a day. */
  lastUpdated: t.bigint().notNull(),
}));

/**
 * End-of-day USDaf held by each branch's Stability Pool. A row exists only for
 * days on which the balance changed, so consumers plotting a series must
 * forward-fill.
 */
export const SpBalanceDaily = onchainTable(
  "sp_balance_daily",
  (t) => ({
    day: t.bigint().notNull().$type<Day>(),
    branch: t.text().notNull(),
    amount: t.bigint().notNull(),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.day, table.branch] }),
  }),
);

/**
 * Daily rewards accruing to each Stability Pool. `kind` is "interest" for
 * USDaf interest minted to the pool, or "liquidation" for collateral received
 * when the pool absorbs a liquidated trove's debt. The two are denominated in
 * different assets: interest in USDaf, liquidation in branch collateral.
 *
 * Together with SpBalanceDaily and CollateralPrice, these are the inputs to
 * Stability Pool APY.
 */
export const SpReward = onchainTable(
  "sp_reward",
  (t) => ({
    day: t.bigint().notNull().$type<Day>(),
    branch: t.text().notNull(),
    kind: t.text().notNull(),
    amount: t.bigint().notNull().default(0n),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.day, table.branch, table.kind] }),
  }),
);

/**
 * Current USDaf each depositor has in each Stability Pool.
 *
 * A depositor's balance is not simply the sum of their top-ups and
 * withdrawals: liquidations burn deposits to absorb debt, and unclaimed yield
 * compounds back in. Both are applied here from the same event.
 */
export const SpDeposit = onchainTable(
  "sp_deposit",
  (t) => ({
    branch: t.text().notNull(),
    depositor: t.hex().notNull(),
    amount: t.bigint().notNull().default(0n),
    lastUpdated: t.bigint().notNull(),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.branch, table.depositor] }),
  }),
);

// ---------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------

/**
 * Daily collateral price in USD, scaled to 18 decimals.
 *
 * Previously stored as a 32-bit float, which carries about seven significant
 * digits -- enough to lose cents on a BTC-denominated collateral.
 */
export const CollateralPrice = onchainTable(
  "collateral_price",
  (t) => ({
    day: t.bigint().notNull().$type<Day>(),
    branch: t.text().notNull(),
    /** USD price, 18 decimals. */
    price: t.bigint().notNull(),
  }),
  (table) => ({
    pk: primaryKey({ columns: [table.day, table.branch] }),
  }),
);

// ---------------------------------------------------------------------------
// Troves
// ---------------------------------------------------------------------------

/**
 * A trove-affecting operation, with leverage attributed.
 *
 * `ownerCollChange` and `leveragedCollChange` split the collateral movement
 * into the portion the owner supplied and the portion borrowed via the flash
 * -loan zapper. The event alone cannot distinguish them; see
 * src/indexing/leverage.ts.
 */
export const TroveOperation = onchainTable("trove_operation", (t) => ({
  id: t.text().primaryKey(),
  timestamp: t.bigint().notNull(),
  blockNumber: t.bigint().notNull(),
  transactionHash: t.hex().notNull(),
  branch: t.text().notNull(),
  troveId: t.bigint().notNull(),
  /** Liquity v2 Operation enum. Named operationKind because Ponder reserves "operation". */
  operationKind: t.integer().notNull(),
  annualInterestRate: t.bigint().notNull(),
  debtIncreaseFromRedist: t.bigint().notNull(),
  debtIncreaseFromUpfrontFee: t.bigint().notNull(),
  debtChangeFromOperation: t.bigint().notNull(),
  collIncreaseFromRedist: t.bigint().notNull(),
  collChangeFromOperation: t.bigint().notNull(),
  ownerCollChange: t.bigint().notNull(),
  leveragedCollChange: t.bigint().notNull(),
}));

export const TroveUpdated = onchainTable("trove_updated", (t) => ({
  id: t.text().primaryKey(),
  timestamp: t.bigint().notNull(),
  blockNumber: t.bigint().notNull(),
  transactionHash: t.hex().notNull(),
  branch: t.text().notNull(),
  troveId: t.bigint().notNull(),
  debt: t.bigint().notNull(),
  coll: t.bigint().notNull(),
  stake: t.bigint().notNull(),
  annualInterestRate: t.bigint().notNull(),
  snapshotOfTotalCollRedist: t.bigint().notNull(),
  snapshotOfTotalDebtRedist: t.bigint().notNull(),
  /** Branch totals and price at the time of the update. */
  entireColl: t.bigint().notNull(),
  entireDebt: t.bigint().notNull(),
  price: t.bigint().notNull(),
}));

export const Redemption = onchainTable("redemption", (t) => ({
  id: t.text().primaryKey(),
  timestamp: t.bigint().notNull(),
  blockNumber: t.bigint().notNull(),
  transactionHash: t.hex().notNull(),
  branch: t.text().notNull(),
  attemptedBoldAmount: t.bigint().notNull(),
  debtDecrease: t.bigint().notNull(),
  collDecrease: t.bigint().notNull(),
  /** Collateral retained as the redemption fee. */
  collFee: t.bigint().notNull(),
  price: t.bigint().notNull(),
  redemptionPrice: t.bigint().notNull(),
  entireColl: t.bigint().notNull(),
  entireDebt: t.bigint().notNull(),
}));

// ---------------------------------------------------------------------------
// veASF
// ---------------------------------------------------------------------------

/**
 * veASF lock lifecycle events, one table per event type.
 *
 * Ids are derived from transaction hash, log index and position within a
 * batched event rather than randomly generated, so re-indexing the same range
 * produces the same rows.
 */
export const VeasfLock = onchainTable("veasf_lock", (t) => ({
  id: t.text().primaryKey(),
  account: t.hex().notNull(),
  amount: t.bigint().notNull(),
  weeks: t.bigint().notNull(),
  timestamp: t.bigint().notNull(),
  transactionHash: t.hex().notNull(),
}));

export const VeasfLockExtended = onchainTable("veasf_lock_extended", (t) => ({
  id: t.text().primaryKey(),
  account: t.hex().notNull(),
  amount: t.bigint().notNull(),
  weeks: t.bigint().notNull(),
  newWeeks: t.bigint().notNull(),
  timestamp: t.bigint().notNull(),
  transactionHash: t.hex().notNull(),
}));

export const VeasfLockFrozen = onchainTable("veasf_lock_frozen", (t) => ({
  id: t.text().primaryKey(),
  account: t.hex().notNull(),
  amount: t.bigint().notNull(),
  timestamp: t.bigint().notNull(),
  transactionHash: t.hex().notNull(),
}));

export const VeasfLockUnfrozen = onchainTable("veasf_lock_unfrozen", (t) => ({
  id: t.text().primaryKey(),
  account: t.hex().notNull(),
  amount: t.bigint().notNull(),
  timestamp: t.bigint().notNull(),
  transactionHash: t.hex().notNull(),
}));
