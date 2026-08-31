import { createConfig, factory, mergeAbis } from "ponder";
import { parseAbiItem } from "viem";
import { AfCvxImplAbi } from "./abis/AfCvxImplAbi";
import { AfCvxProxyAbi } from "./abis/AfCvxProxyAbi";
import { BeefyVaultV7ImplAbi } from "./abis/BeefyVaultV7ImplAbi";
import { BeefyVaultV7ProxyAbi } from "./abis/BeefyVaultV7ProxyAbi";
import { ConvexBaseRewardPoolAbi } from "./abis/ConvexBaseRewardPoolAbi";
import { ConvexFxnPoolRegistryAbi } from "./abis/ConvexFxnPoolRegistryAbi";
import { CurveLiquidityGaugeV6Abi } from "./abis/CurveLiquidityGaugeV6Abi";
import { CurveStableSwapNgAbi } from "./abis/CurveStableSwapNgAbi";
import { EqbPendleBoosterImplAbi } from "./abis/EqbPendleBoosterImplAbi";
import { EqbPendleBoosterProxyAbi } from "./abis/EqbPendleBoosterProxyAbi";
import { Erc20Abi } from "./abis/Erc20Abi";
import { EulerVaultImplAbi } from "./abis/EulerVaultImplAbi";
import { EulerVaultProxyAbi } from "./abis/EulerVaultProxyAbi";
import { PendleMarketV3Abi } from "./abis/PendleMarketV3Abi";
import { PendleVaultFactoryAbi } from "./abis/PendleVaultFactoryAbi";
import { PenpieStakingImplAbi } from "./abis/PenpieStakingImplAbi";
import { PenpieStakingProxyAbi } from "./abis/PenpieStakingProxyAbi";
import { SharedLiquidityGaugeImplAbi } from "./abis/SharedLiquidityGaugeImplAbi";
import { SharedLiquidityGaugeProxyAbi } from "./abis/SharedLiquidityGaugeProxyAbi";
import { StabilityPoolAbi } from "./abis/StabilityPoolAbi";
import { StakeDaoLiquidityGaugeV4Abi } from "./abis/StakeDaoLiquidityGaugeV4Abi";
import { StakeDaoRewardVaultAbi } from "./abis/StakeDaoRewardVaultAbi";
import { TokenLockerAbi } from "./abis/TokenLockerAbi";
import { TroveManagerAbi } from "./abis/TroveManagerAbi";
import { USDafAbi } from "./abis/USDafAbi";
import { YearnTokenVaultAbi } from "./abis/YearnTokenVaultAbi";
import { YearnV3VaultAbi } from "./abis/YearnV3VaultAbi";
import { env } from "./src/config/env";
import { markets } from "./src/config/pendleMarkets";
import {
  BEEFY_VAULTS,
  BEEFY_VAULTS_START,
  CONVEX_RECEIPTS,
  CONVEX_REWARD_POOLS,
  CONVEX_START,
  CURVE_GAUGES,
  CURVE_GAUGES_START,
  FXN_GAUGES,
  FXN_GAUGES_START,
  LP_TOKENS,
  LP_TOKENS_START,
  STAKEDAO_V1_GAUGES,
  STAKEDAO_V1_GAUGES_START,
  STAKEDAO_V2_VAULTS,
  STAKEDAO_V2_VAULTS_START,
  YEARN_VAULTS,
  YEARN_VAULTS_START,
} from "./src/config/pools";
import {
  EULER_VAULTS,
  STABILITY_POOLS,
  TROVE_MANAGERS,
} from "./src/config/protocol";

export default createConfig({
  // Without DATABASE_URL, Ponder falls back to an embedded PGlite database
  // under .ponder/ -- convenient locally, but it does not survive a restart,
  // so production must set it.
  database: env.databaseUrl
    ? { kind: "postgres", connectionString: env.databaseUrl }
    : undefined,
  chains: {
    mainnet: {
      id: 1,
      rpc: env.rpcUrl,
      ws: env.wsRpcUrl,
    },
  },
  contracts: {
    StabilityPool: {
      chain: "mainnet",
      abi: StabilityPoolAbi,
      address: STABILITY_POOLS,
      startBlock: 22976161,
    },
    USDaf: {
      chain: "mainnet",
      abi: USDafAbi,
      address: "0x9Cf12ccd6020b6888e4D4C4e4c7AcA33c1eB91f8",
      startBlock: 22976155,
    },
    TroveManager: {
      chain: "mainnet",
      abi: TroveManagerAbi,
      address: TROVE_MANAGERS,
      startBlock: 22976161,
    },
    Veasf: {
      chain: "mainnet",
      abi: TokenLockerAbi,
      address: "0xF119B5Aa93a7755b09952B3a88D04cdAf5329034",
      startBlock: 21018718,
    },
    // ---- Liquidity positions -------------------------------------------
    // Contracts are grouped by wrapper family, not by pool: one entry covers
    // every pool's contracts of that kind, and handlers resolve the pool from
    // the log address via src/config/pools.ts. Adding a pool means adding its
    // addresses to the registry, not adding contracts and handlers.

    CurveLp: {
      chain: "mainnet",
      abi: CurveStableSwapNgAbi,
      address: LP_TOKENS,
      startBlock: LP_TOKENS_START,
    },
    CurveGauge: {
      chain: "mainnet",
      abi: CurveLiquidityGaugeV6Abi,
      address: CURVE_GAUGES,
      startBlock: CURVE_GAUGES_START,
    },
    StakeDaoV1Gauge: {
      chain: "mainnet",
      abi: StakeDaoLiquidityGaugeV4Abi,
      address: STAKEDAO_V1_GAUGES,
      startBlock: STAKEDAO_V1_GAUGES_START,
    },
    StakeDaoV2Vault: {
      chain: "mainnet",
      abi: StakeDaoRewardVaultAbi,
      address: STAKEDAO_V2_VAULTS,
      startBlock: STAKEDAO_V2_VAULTS_START,
    },
    // The cvxLP receipt token, not the Booster: the Booster's events name the
    // caller, which for a router is not the position's owner.
    ConvexReceipt: {
      chain: "mainnet",
      abi: Erc20Abi,
      address: CONVEX_RECEIPTS,
      startBlock: CONVEX_START,
    },
    ConvexRewardPool: {
      chain: "mainnet",
      abi: ConvexBaseRewardPoolAbi,
      address: CONVEX_REWARD_POOLS,
      startBlock: CONVEX_START,
    },
    YearnVault: {
      chain: "mainnet",
      abi: YearnTokenVaultAbi,
      address: YEARN_VAULTS,
      startBlock: YEARN_VAULTS_START,
    },
    BeefyVault: {
      chain: "mainnet",
      abi: mergeAbis([BeefyVaultV7ProxyAbi, BeefyVaultV7ImplAbi]),
      address: BEEFY_VAULTS,
      startBlock: BEEFY_VAULTS_START,
    },
    FxnGauge: {
      chain: "mainnet",
      abi: mergeAbis([
        SharedLiquidityGaugeProxyAbi,
        SharedLiquidityGaugeImplAbi,
      ]),
      address: FXN_GAUGES,
      startBlock: FXN_GAUGES_START,
    },
    ConvexFxnPoolRegistry: {
      chain: "mainnet",
      abi: ConvexFxnPoolRegistryAbi,
      address: "0xdB95d646012bB87aC2E6CD63eAb2C42323c1F5AF",
      startBlock: 23240176,
    },

    // ---- Standalone token balances --------------------------------------
    Afcvx: {
      chain: "mainnet",
      abi: mergeAbis([AfCvxProxyAbi, AfCvxImplAbi]),
      address: "0x8668a15b7b023Dc77B372a740FCb8939E15257Cf",
      startBlock: 19784027,
    },
    Susdaf: {
      chain: "mainnet",
      abi: YearnV3VaultAbi,
      address: "0x89E93172AEF8261Db8437b90c3dCb61545a05317",
      startBlock: 22978001,
    },

    // ---- Pendle ----------------------------------------------------------
    PendleLp: {
      chain: "mainnet",
      abi: PendleMarketV3Abi,
      address: markets,
      startBlock: 23026848,
    },
    PenpieStaking: {
      chain: "mainnet",
      abi: mergeAbis([PenpieStakingImplAbi, PenpieStakingProxyAbi]),
      address: "0x6E799758CEE75DAe3d84e09D40dc416eCf713652",
      startBlock: 23026848,
    },
    PenpieReceipt: {
      chain: "mainnet",
      abi: Erc20Abi,
      address: factory({
        address: "0x6E799758CEE75DAe3d84e09D40dc416eCf713652",
        event: parseAbiItem(
          "event PoolAdded(address _market, address _rewarder, address _receiptToken)",
        ),
        parameter: "_receiptToken",
        startBlock: 23026848,
      }),
      startBlock: 23026848,
    },
    SdPendleVaultFactory: {
      chain: "mainnet",
      abi: PendleVaultFactoryAbi,
      address: "0x50D0335398435ac5cc617bd8eE1cFeE30a13f6BB",
      startBlock: 23026848,
    },
    SdPendleGauge: {
      chain: "mainnet",
      abi: StakeDaoLiquidityGaugeV4Abi,
      address: factory({
        address: "0x50D0335398435ac5cc617bd8eE1cFeE30a13f6BB",
        event: parseAbiItem(
          "event GaugeDeployed(address proxy, address stakeToken, address impl)",
        ),
        parameter: "proxy",
        startBlock: 23026848,
      }),
      startBlock: 23026848,
    },
    EqbPendleBooster: {
      chain: "mainnet",
      abi: mergeAbis([EqbPendleBoosterProxyAbi, EqbPendleBoosterImplAbi]),
      address: "0x4D32C8Ff2fACC771eC7Efc70d6A8468bC30C26bF",
      startBlock: 23026848,
    },

    // ---- Euler ----------------------------------------------------------
    EulerVault: {
      chain: "mainnet",
      abi: mergeAbis([EulerVaultProxyAbi, EulerVaultImplAbi]),
      address: EULER_VAULTS,
      startBlock: 23390752,
    },
  },
  blocks: {
    PricesUpdate: {
      chain: "mainnet",
      // ~12h. Nominally 7200 blocks is exactly 24h at 12s, but real block
      // times run slightly long, so a once-per-day interval drifts and
      // eventually skips a whole UTC day. Firing twice a day guarantees every
      // day gets at least one attempt; CollateralPrice is keyed by (day,
      // branch) and upserts, so the extra run is idempotent.
      interval: 3600,
      startBlock: 22976161,
    },
  },
});
