import type { Address } from "viem";
import { getAddress } from "viem";

/**
 * USDaf is a Liquity v2 fork: a single stablecoin backed by several
 * independent collateral *branches*. Each branch runs its own TroveManager,
 * StabilityPool, PriceFeed and leverage Zapper, and the CollateralRegistry
 * assigns it an index that fixes branch ordering everywhere on-chain.
 *
 * This table is the only place branch addresses appear. Everything else --
 * the Ponder contract config, the branch a log belongs to, which price feed
 * to read, which zapper to decode leverage from -- is derived from it.
 *
 * Adding a seventh collateral branch means adding one entry here.
 */

/** Where a branch's USD collateral price comes from. */
export type PriceSource =
  /** Quoted by a third party; fetched from the DefiLlama coins API. */
  | { readonly kind: "defillama"; readonly coingeckoId: string }
  /**
   * Yield-bearing vault with no reliable third-party quote. The price is the
   * vault's own redemption rate, read on-chain via convertToAssets(1e18).
   */
  | { readonly kind: "erc4626"; readonly vault: Address };

export type Branch = {
  /** CollateralRegistry index. Fixes branch ordering on-chain. */
  readonly index: number;
  /** Collateral token symbol; the stable key used in the database. */
  readonly symbol: string;
  readonly troveManager: Address;
  readonly stabilityPool: Address;
  readonly priceFeed: Address;
  /** Flash-loan zapper used to open and adjust leveraged troves. */
  readonly zapper: Address;
  readonly borrowerOperations: Address;
  readonly priceSource: PriceSource;
};

export const BRANCHES = [
  {
    index: 0,
    symbol: "ysyBOLD",
    troveManager: "0xF8a25a2E4c863bb7CEa7e4B4eeb3866BB7f11718",
    stabilityPool: "0x83e5BDe77d7477eCd972E338541b90Af57675536",
    priceFeed: "0x7F575323DDEDFbad449fEf5459FaD031FE49520b",
    zapper: "0xf97f41F003a5b51aBd62Aadec12445cE47c96C8C",
    borrowerOperations: "0x57bd20aE68F845b35B76FE6e0239C9929EB48469",
    priceSource: {
      kind: "erc4626",
      vault: "0x23346B04a7f55b8760E5860AA5A77383D63491cD",
    },
  },
  {
    index: 1,
    symbol: "scrvUSD",
    troveManager: "0x7aFf0173e3D7C5416D8cAa3433871Ef07568220d",
    stabilityPool: "0xd48dC7cDdc481F596BD9A97755c7Ac696aD4eA87",
    priceFeed: "0xF125C72aE447eFDF3fA3601Eda9AC0Ebec06CBB8",
    zapper: "0x07B152f14e53A4B24bf0e513A9743539eFAead67",
    borrowerOperations: "0x9e601005deaaEE8294c686e28E1AFfd04Cc13830",
    priceSource: { kind: "defillama", coingeckoId: "savings-crvusd" },
  },
  {
    index: 2,
    symbol: "sUSDS",
    troveManager: "0x53ce82AC43660AaB1F80FEcd1D74Afe7a033D505",
    stabilityPool: "0xb571781CEdf07257d60d6b252a3D8b24150Ded97",
    priceFeed: "0x2113468843CF2d0FD976690F4Ec6e4213Df46911",
    zapper: "0x982e607B6495a63ffC715f694ED3211Cb38B6Fe2",
    borrowerOperations: "0x336D9C5ecb9D6ce79C8C077D35426e714969b41d",
    priceSource: { kind: "defillama", coingeckoId: "susds" },
  },
  {
    index: 3,
    symbol: "sfrxUSD",
    troveManager: "0x478E7c27193Aca052964C3306D193446027630b0",
    stabilityPool: "0x446F358e3a927cc68F342141d78Aa2d1C54e18F0",
    priceFeed: "0x653DF748Bf7A692555dCdbF4c504a8c84807f7C7",
    zapper: "0x0502dBE106d80577b156b0679342A11dCa91b072",
    borrowerOperations: "0x2538cD346429eA59902e02448BB7A7c098e4554E",
    priceSource: { kind: "defillama", coingeckoId: "staked-frax-usd" },
  },
  {
    index: 4,
    symbol: "tBTC",
    troveManager: "0xfb17d0402ae557e3Efa549812b95e931B2B63bCE",
    stabilityPool: "0x545a7dDFd863bd7EA0BFc689125169598085f75e",
    priceFeed: "0xeaF3b36748D89d64EF1B6B3E1d7637C3E4745094",
    zapper: "0x1A3f5EBaAF0702ec2A707CBD28B397Dc4DCa4BAa",
    borrowerOperations: "0xDA9af112eDfD837EebC1780433481426a52556e0",
    priceSource: { kind: "defillama", coingeckoId: "tbtc" },
  },
  {
    index: 5,
    symbol: "WBTC",
    troveManager: "0x7bd47Eca45ee18609D3D64Ba683Ce488ca9320A3",
    stabilityPool: "0x922faA141e95e43A9deEab8DaDe3Ac8d4a32AD5c",
    priceFeed: "0x4B74D043336678D2F62dae6595bc42DcCabC3BB1",
    zapper: "0x8B2754De2e814c7Fdbf86C8464EE575D1f6ae07F",
    borrowerOperations: "0x664507f1445657D36D8064663653B7810971F411",
    priceSource: { kind: "defillama", coingeckoId: "wrapped-bitcoin" },
  },
] as const satisfies readonly Branch[];

/** Branch collateral symbols, in CollateralRegistry order. */
export const BRANCH_SYMBOLS = BRANCHES.map((b) => b.symbol);

/** Contract address lists for ponder.config.ts, in CollateralRegistry order. */
export const TROVE_MANAGERS = BRANCHES.map((b) => b.troveManager);
export const STABILITY_POOLS = BRANCHES.map((b) => b.stabilityPool);

function indexBy(key: (b: Branch) => Address): ReadonlyMap<Address, Branch> {
  return new Map(BRANCHES.map((b) => [getAddress(key(b)), b]));
}

const byTroveManager = indexBy((b) => b.troveManager);
const byStabilityPool = indexBy((b) => b.stabilityPool);

/**
 * Resolve the branch a log came from. Addresses are checksum-normalized on
 * both sides, so a raw `event.log.address` is safe to pass.
 *
 * Throws rather than returning undefined: a log from an address we subscribed
 * to but cannot attribute means the config and this table have diverged, and
 * silently dropping it would corrupt branch accounting.
 */
function resolve(
  index: ReadonlyMap<Address, Branch>,
  address: Address,
  kind: string,
): Branch {
  const branch = index.get(getAddress(address));
  if (branch === undefined) {
    throw new Error(`No branch configured for ${kind} ${address}`);
  }
  return branch;
}

export const branchForTroveManager = (address: Address): Branch =>
  resolve(byTroveManager, address, "TroveManager");

export const branchForStabilityPool = (address: Address): Branch =>
  resolve(byStabilityPool, address, "StabilityPool");

/**
 * Non-throwing lookup, for event streams that include addresses which are
 * legitimately not Stability Pools -- every USDaf transfer, for instance.
 */
export const maybeBranchForStabilityPool = (
  address: Address,
): Branch | undefined => byStabilityPool.get(getAddress(address));

/**
 * Euler lending markets in the Asymmetry frontier. Positions are denominated
 * in eVault shares; converting to assets needs the vault's exchange rate at
 * read time.
 */
export const EULER_MARKETS = [
  { symbol: "USDC", vault: "0x477d7feE2d9dca0bA8F7CbEAa7da219b5bb2d1a7" },
  { symbol: "USDaf", vault: "0x46DEA62E4D631ce3FaC68ECeC2b1C4bA1500075A" },
  { symbol: "USDT", vault: "0x51147D1af05AEb441dE62db292f46580084c8380" },
] as const satisfies readonly { symbol: string; vault: Address }[];

export const EULER_VAULTS = EULER_MARKETS.map((m) => m.vault);

const eulerBySite = new Map(
  EULER_MARKETS.map((m) => [getAddress(m.vault), m.symbol] as const),
);

/** Resolve the market symbol for an Euler vault address. */
export function eulerMarketFor(address: Address): string {
  const symbol = eulerBySite.get(getAddress(address));
  if (symbol === undefined) {
    throw new Error(`No Euler market configured for vault ${address}`);
  }
  return symbol;
}
