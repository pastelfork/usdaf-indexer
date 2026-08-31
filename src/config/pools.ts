import type { Address } from "viem";
import { getAddress } from "viem";

/**
 * Liquidity positions in this protocol are not held in one place. A user who
 * provides liquidity to a Curve pool may leave the LP token in their wallet,
 * or stake it in a Curve gauge, or deposit it into Convex, StakeDAO, Yearn or
 * Beefy — each of which issues its own receipt token, and some of which stack
 * on top of each other. All of these represent the same underlying position.
 *
 * The indexer's job is to collapse that fan-out back into a single balance per
 * user per pool. This registry is the map of where a position can hide.
 *
 * Every wrapper family emits a different event shape, and the differences are
 * not cosmetic — see WrapperKind. The rules below were verified by replaying
 * real mainnet logs and reconciling the result against on-chain balanceOf;
 * see scripts/reconcile.ts.
 */

export type WrapperKind =
  /**
   * Curve LiquidityGaugeV6. Transfer(_from, _to, _value). Withdrawing burns
   * gauge tokens, emitting Transfer(user -> 0x0) alongside Withdraw(user).
   * The burn alone fully accounts for the exit, so Withdraw MUST be ignored
   * or the balance is debited twice.
   */
  | "curveGauge"
  /**
   * StakeDAO LiquidityGaugeV4. Same ABI as the Curve gauge, different flow.
   * A withdrawal emits three logs: the user's gauge tokens move to a router
   * contract, the *staking token* (the sdVault) is burned, and Withdraw names
   * the router as provider. So the staking-token burn must be skipped, and
   * Withdraw must be handled — it cancels the transient credit the router
   * receives. Dropping either one corrupts balances.
   */
  | "stakeDaoV1"
  /** StakeDAO v2 RewardVault. Plain ERC4626-style Transfer(from, to, value). */
  | "stakeDaoV2"
  /** Convex Booster. Balances move via Deposited/Withdrawn keyed by pool id. */
  | "convex"
  /** f(x) SharedLiquidityGauge. Convex routes through per-user vault proxies. */
  | "fxnGauge"
  /** Yearn vault. Transfer(sender, receiver, value) — denominated in SHARES. */
  | "yearn"
  /** Beefy vault. Transfer(from, to, value) — denominated in SHARES. */
  | "beefy";

/**
 * Whether a wrapper's balance is denominated in LP tokens or in vault shares.
 * Shares are NOT interchangeable with LP tokens: converting requires the
 * vault's pricePerShare at read time, so they are tracked separately rather
 * than summed into the LP balance.
 */
export type Unit = "lp" | "shares";

export type Wrapper = {
  /** Contract name as registered in ponder.config.ts. */
  readonly contract: string;
  readonly address: Address;
  readonly startBlock: number;
  readonly kind: WrapperKind;
  readonly unit: Unit;
  /** stakeDaoV1 only: the gauge's staking_token, whose burns must be skipped. */
  readonly stakingToken?: Address;
  /** convex/fxnGauge only: Booster pool id. */
  readonly pid?: number;
  /** convex only: the cvxLP receipt token minted on deposit. */
  readonly receipt?: Address;
  /** convex only: the BaseRewardPool the receipt is staked into. */
  readonly rewards?: Address;
};

export type Pool = {
  readonly id: string;
  readonly label: string;
  readonly lp: {
    readonly contract: string;
    readonly address: Address;
    readonly startBlock: number;
  };
  readonly wrappers: readonly Wrapper[];
};

export const POOLS = [
  {
    id: "scrvusd-usdaf",
    label: "scrvUSD/USDaf (Curve)",
    lp: {
      contract: "ScrvusdUsdafLp",
      address: "0x3bE454C4391690ab4DDae3Fb987c8147b8Ecc08A",
      startBlock: 22981417,
    },
    wrappers: [
      {
        contract: "ScrvusdUsdafGauge",
        address: "0x3e56EC9bD2992D9220eD615CEaeC59613cCac730",
        startBlock: 22981423,
        kind: "curveGauge",
        unit: "lp",
      },
      {
        contract: "ScrvusdUsdafSdGauge",
        address: "0xc9f278b4EeC0f7cD90c621d2f1432e5EE7F55738",
        startBlock: 23089468,
        kind: "stakeDaoV1",
        unit: "lp",
        stakingToken: "0x42c006fE6958a5211513AA61a9b3145E99dDEEFF",
      },
      {
        contract: "ScrvusdUsdafSdGaugeV2",
        address: "0xdC147Ba5aBD134f631A67190DEB97B7828B4aFB7",
        startBlock: 23276535,
        kind: "stakeDaoV2",
        unit: "lp",
      },
      {
        contract: "ConvexReceipt",
        address: "0xa15bF97b29fB2b5Ae43c1A83E78cd7A089Dd1eA3",
        startBlock: 22981417,
        kind: "convex",
        unit: "lp",
        pid: 484,
        receipt: "0xa15bF97b29fB2b5Ae43c1A83E78cd7A089Dd1eA3",
        rewards: "0xDc717a66D6fb22251d9E6E4e45eFDAD521aE12F0",
      },
      {
        contract: "ScrvusdUsdafYvault",
        address: "0xe3Bf2D04cd3B6e74613D36368c7D21B2d6C26d72",
        startBlock: 23034279,
        kind: "yearn",
        unit: "shares",
      },
      {
        contract: "ScrvusdUsdafBeefyVault",
        address: "0x5159B51CD1B72d3C6aD900B9C394E6B285017C42",
        startBlock: 23438936,
        kind: "beefy",
        unit: "shares",
      },
    ],
  },
  {
    id: "cvx-afcvx",
    label: "CVX/afCVX (Curve)",
    lp: {
      contract: "CvxAfcvxLp",
      address: "0x7956FAd09a1D1C47550331E7f06bF7c7B7C2aF08",
      startBlock: 20379393,
    },
    wrappers: [
      {
        contract: "CvxAfcvxGauge",
        address: "0x9755e37A291a37d8a0AB0828699A59b445477514",
        startBlock: 20379532,
        kind: "curveGauge",
        unit: "lp",
      },
      {
        contract: "CvxAfcvxSdGauge",
        address: "0xD47FC7704dc185feb5195416E16ae531eFa400A4",
        startBlock: 21445720,
        kind: "stakeDaoV1",
        unit: "lp",
        stakingToken: "0x65f694948f6f59F18CdB503767A504253414EcD1",
      },
      {
        contract: "CvxAfcvxSdGaugeV2",
        address: "0x4cDab85fd47058Bd4487C0cb09Cfb90B7D14D114",
        startBlock: 23276582,
        kind: "stakeDaoV2",
        unit: "lp",
      },
      {
        contract: "ConvexReceipt",
        address: "0x268F7494396f6d1cB4f014e0C4314E53a47F5Ef9",
        startBlock: 20379393,
        kind: "convex",
        unit: "lp",
        pid: 383,
        receipt: "0x268F7494396f6d1cB4f014e0C4314E53a47F5Ef9",
        rewards: "0x1735184939Be6E2044FB7FCa1546a5D4F7dD6538",
      },
      {
        contract: "CvxAfcvxYvault",
        address: "0x97aae86E5efC305f2189f78B5C7e9Dac1249c379",
        startBlock: 22391253,
        kind: "yearn",
        unit: "shares",
      },
    ],
  },
  {
    id: "lqtyforks",
    label: "LQTYFORKS (Curve)",
    lp: {
      contract: "LqtyforksLp",
      address: "0x54628EA95D7e748c3783b855f4583DA96FB21895",
      startBlock: 23338829,
    },
    wrappers: [
      {
        contract: "LqtyforksGauge",
        address: "0xF575337B54C101111DA80B7a2e5440F6177BFF1a",
        startBlock: 23379705,
        kind: "curveGauge",
        unit: "lp",
      },
      {
        contract: "LqtyforksSdGaugeV2",
        address: "0x690a086971A95c4fb91f5d692Aa0c6ca955f3061",
        startBlock: 23488498,
        kind: "stakeDaoV2",
        unit: "lp",
      },
      {
        contract: "ConvexReceipt",
        address: "0xd81963401F97f095B75f8aaAc513B9bC232f21a7",
        startBlock: 23338829,
        kind: "convex",
        unit: "lp",
        pid: 500,
        receipt: "0xd81963401F97f095B75f8aaAc513B9bC232f21a7",
        rewards: "0xBd6a5AF932610F154EBB7057aCE2810Ba96fcE1E",
      },
    ],
  },
  {
    id: "fraxaf",
    label: "frxUSD/USDaf (Curve)",
    lp: {
      contract: "FraxAfLp",
      address: "0x20d4c49a873EaeFf76EfBD0cF19002F6E19EF52c",
      startBlock: 23498052,
    },
    wrappers: [
      {
        contract: "FraxAfGauge",
        address: "0xE424b21a40CAd025B2f806B9a2d32Fdeaa78eE58",
        startBlock: 23498054,
        kind: "curveGauge",
        unit: "lp",
      },
      {
        contract: "FraxAfSdGaugeV2",
        address: "0x1D63392E93fBbe963d7D955626FB41Ad5E784fd3",
        startBlock: 23690974,
        kind: "stakeDaoV2",
        unit: "lp",
      },
      {
        contract: "ConvexReceipt",
        address: "0xbAda8d6EEc7D32229637CDFC5CE816A3d15b1cf6",
        startBlock: 23498052,
        kind: "convex",
        unit: "lp",
        pid: 507,
        receipt: "0xbAda8d6EEc7D32229637CDFC5CE816A3d15b1cf6",
        rewards: "0xA9E05EfE250013D57D79A7F0F7a26e977ec010c1",
      },
    ],
  },
  {
    id: "dsa",
    label: "DeFi Stable Avengers (Curve)",
    lp: {
      contract: "DsaLp",
      address: "0x8B878AFE454e31CF0A79c6D7cf2f077DD286C12f",
      startBlock: 23240176,
    },
    wrappers: [
      {
        contract: "DsaLpGauge",
        address: "0xb91cE18be6e3c04a8D22E350551e4313dE23527d",
        startBlock: 23240181,
        kind: "curveGauge",
        unit: "lp",
      },
      {
        contract: "DsaFxnGauge",
        address: "0xE534E5e86382d64133ecd6b7f717C69BEC8B40CA",
        startBlock: 23287332,
        kind: "fxnGauge",
        unit: "lp",
        pid: 42,
      },
    ],
  },
] as const satisfies readonly Pool[];

export const poolById = (id: string): Pool => {
  const pool = POOLS.find((p) => p.id === id);
  if (pool === undefined) throw new Error(`Unknown pool: ${id}`);
  return pool;
};

/** Every address the indexer watches for a given wrapper family. */
const addressesOfKind = (
  kind: WrapperKind,
  pick: (w: Wrapper) => Address | undefined = (w) => w.address,
) =>
  POOLS.flatMap((p) =>
    p.wrappers.filter((w) => w.kind === kind).map(pick),
  ).filter((a): a is Address => a !== undefined);

/** Earliest block any address of a family appeared, for ponder.config startBlock. */
const earliestOfKind = (kind: WrapperKind) =>
  Math.min(
    ...POOLS.flatMap((p) =>
      p.wrappers.filter((w) => w.kind === kind).map((w) => w.startBlock),
    ),
  );

export const LP_TOKENS = POOLS.map((p) => p.lp.address);
export const LP_TOKENS_START = Math.min(...POOLS.map((p) => p.lp.startBlock));

export const CURVE_GAUGES = addressesOfKind("curveGauge");
export const CURVE_GAUGES_START = earliestOfKind("curveGauge");
export const STAKEDAO_V1_GAUGES = addressesOfKind("stakeDaoV1");
export const STAKEDAO_V1_GAUGES_START = earliestOfKind("stakeDaoV1");
export const STAKEDAO_V2_VAULTS = addressesOfKind("stakeDaoV2");
export const STAKEDAO_V2_VAULTS_START = earliestOfKind("stakeDaoV2");
export const CONVEX_RECEIPTS = addressesOfKind("convex", (w) => w.receipt);
export const CONVEX_REWARD_POOLS = addressesOfKind("convex", (w) => w.rewards);
export const CONVEX_START = earliestOfKind("convex");
export const YEARN_VAULTS = addressesOfKind("yearn");
export const YEARN_VAULTS_START = earliestOfKind("yearn");
export const BEEFY_VAULTS = addressesOfKind("beefy");
export const BEEFY_VAULTS_START = earliestOfKind("beefy");

/**
 * Reverse index: contract address -> the pool it belongs to, and the wrapper
 * entry describing how to interpret its events. Built once at startup so a
 * handler can resolve `event.log.address` without scanning the registry.
 */
type Site = { readonly pool: Pool; readonly wrapper: Wrapper | null };
const sites = new Map<Address, Site>();
for (const pool of POOLS) {
  sites.set(getAddress(pool.lp.address), { pool, wrapper: null });
  for (const wrapper of pool.wrappers as readonly Wrapper[]) {
    for (const address of [wrapper.address, wrapper.receipt, wrapper.rewards]) {
      if (address !== undefined)
        sites.set(getAddress(address), { pool, wrapper });
    }
  }
}

/**
 * Resolve which pool a log belongs to.
 *
 * Throws rather than returning undefined: a log from a subscribed address we
 * cannot attribute means ponder.config and this registry have diverged, and
 * silently dropping it would understate a user's position.
 */
export function siteFor(address: Address): Site {
  const site = sites.get(getAddress(address));
  if (site === undefined)
    throw new Error(`No pool configured for address ${address}`);
  return site;
}

export const poolIdFor = (address: Address): string => siteFor(address).pool.id;

/**
 * f(x) gauge pools, keyed by Convex pool id. The Convex f(x) registry is a
 * single shared contract covering every f(x) pool, so its events must be
 * filtered by pool id rather than by address.
 */
export const FXN_POOLS_BY_PID: ReadonlyMap<bigint, string> = new Map(
  POOLS.flatMap((p) =>
    (p.wrappers as readonly Wrapper[])
      .filter((w) => w.kind === "fxnGauge" && w.pid !== undefined)
      .map((w) => [BigInt(w.pid as number), p.id] as const),
  ),
);

export const FXN_GAUGES = addressesOfKind("fxnGauge");
export const FXN_GAUGES_START = earliestOfKind("fxnGauge");

/**
 * Contracts that hold LP tokens on other people's behalf.
 *
 * These addresses genuinely hold the tokens on-chain, so the indexer tracks
 * them and `pnpm reconcile` expects to find them -- but they are not user
 * positions. A Convex deposit, for example, moves the LP to Convex's voter
 * proxy and mints gauge tokens to it as well, so the proxy accumulates twice
 * the deposited amount while the depositor's own balance stays correct.
 * Summing every row without excluding these overstates total supply severalfold.
 *
 * Rows for these addresses carry `isProtocol = true`, so aggregates can filter
 * them out while per-user queries are unaffected.
 */
const PROTOCOL_EXTRAS: readonly Address[] = [
  "0x989AEb4d175e16225E39E87d0D97A3360524AD80", // Convex VoterProxy
  "0xc3a6CfC4c8112fBfd77f0d095a0eE2f2F4505Eef", // StakeDAO v1 -> v2 migrator
];

const protocolHolders = new Set<Address>([
  ...POOLS.map((p) => getAddress(p.lp.address)),
  ...POOLS.flatMap((p) =>
    (p.wrappers as readonly Wrapper[]).flatMap((w) =>
      [w.address, w.receipt, w.rewards, w.stakingToken]
        .filter((a): a is Address => a !== undefined)
        .map(getAddress),
    ),
  ),
  ...PROTOCOL_EXTRAS.map(getAddress),
]);

/** True if an address holds LP tokens as infrastructure, not as a user. */
export const isProtocolHolder = (address: Address): boolean =>
  protocolHolders.has(getAddress(address));
