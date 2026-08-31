/**
 * Reconcile indexing logic against on-chain truth.
 *
 * The indexer claims that for every user it can collapse a position scattered
 * across LP tokens, gauges and vault wrappers into one balance. This script
 * checks that claim without needing a database: it replays every relevant log
 * from mainnet through the same rules the handlers use, then compares the
 * result against on-chain balanceOf for every address it saw.
 *
 * The rules here are written independently of the handlers rather than shared
 * with them. That is deliberate: a check that calls the same code it is
 * checking can only prove self-consistency. An independent implementation
 * disagreeing with on-chain state is what caught the Convex attribution bug,
 * and it is what makes refactoring the handlers safe.
 *
 *   pnpm reconcile             # every pool
 *   pnpm reconcile scrvusd-usdaf
 */

import type { Address, PublicClient } from "viem";
import {
  createPublicClient,
  getAddress,
  http,
  parseAbiItem,
  zeroAddress,
} from "viem";
import { mainnet } from "viem/chains";
import { POOLS, type Pool, type Wrapper } from "../src/config/pools";

const RPC = process.env.PONDER_RPC_URL_1;
if (!RPC) throw new Error("PONDER_RPC_URL_1 is not set");

const client = createPublicClient({
  chain: mainnet,
  transport: http(RPC),
}) as PublicClient;

const TRANSFER_FROM_TO = parseAbiItem(
  "event Transfer(address indexed from, address indexed to, uint256 value)",
);
const TRANSFER_UNDERSCORE = parseAbiItem(
  "event Transfer(address indexed _from, address indexed _to, uint256 _value)",
);
const WITHDRAW_PROVIDER = parseAbiItem(
  "event Withdraw(address indexed provider, uint256 value)",
);
const REWARD_STAKED = parseAbiItem(
  "event Staked(address indexed user, uint256 amount)",
);
const REWARD_WITHDRAWN = parseAbiItem(
  "event Withdrawn(address indexed user, uint256 amount)",
);
const BALANCE_OF = parseAbiItem(
  "function balanceOf(address) view returns (uint256)",
);
const STAKING_TOKEN = parseAbiItem(
  "function staking_token() view returns (address)",
);

/**
 * A decoded log. Providers return these untyped from a dynamic event filter,
 * so they are narrowed once here rather than at each use.
 */
type DecodedLog = {
  blockNumber: bigint;
  logIndex: number;
  args: Record<string, unknown>;
};

/** Fetch logs over a wide range, halving on provider range limits. */
async function getLogs<T extends { fromBlock: bigint; toBlock: bigint }>(
  params: T & Record<string, unknown>,
): Promise<DecodedLog[]> {
  try {
    return (await client.getLogs(params as never)) as never;
  } catch (error) {
    const span = params.toBlock - params.fromBlock;
    if (span < 10_000n) throw error;
    const mid = params.fromBlock + span / 2n;
    const [a, b] = await Promise.all([
      getLogs({ ...params, toBlock: mid }),
      getLogs({ ...params, fromBlock: mid + 1n }),
    ]);
    return [...a, ...b];
  }
}

type Ledger = Map<Address, bigint>;
const credit = (ledger: Ledger, who: Address, amount: bigint) => {
  if (who === zeroAddress) return;
  ledger.set(who, (ledger.get(who) ?? 0n) + amount);
};

/** Replay one ERC20-like source, applying the family-specific rules. */
async function replaySource(
  address: Address,
  startBlock: bigint,
  head: bigint,
  kind: Wrapper["kind"] | "lp",
  stakingToken: Address | undefined,
): Promise<Ledger> {
  const underscored = kind === "curveGauge" || kind === "stakeDaoV1";
  const transfers = await getLogs({
    address,
    event: underscored ? TRANSFER_UNDERSCORE : TRANSFER_FROM_TO,
    fromBlock: startBlock,
    toBlock: head,
  });

  type Ev = { b: bigint; i: number; run: (l: Ledger) => void };
  const events: Ev[] = transfers.map((log) => {
    const a = log.args;
    const from = getAddress((a.from ?? a._from) as string);
    const to = getAddress((a.to ?? a._to) as string);
    const value = (a.value ?? a._value) as bigint;
    return {
      b: log.blockNumber,
      i: log.logIndex,
      run: (ledger) => {
        // The staking token's own burns are the gauge unwinding itself, not a
        // user exit; counting them would debit an address that never held.
        const skipDebit =
          stakingToken !== undefined && from === getAddress(stakingToken);
        if (from !== zeroAddress && value !== 0n && !skipDebit)
          credit(ledger, from, -value);
        credit(ledger, to, value);
      },
    };
  });

  // Only StakeDAO v1 needs Withdraw: it cancels the credit its router picks up
  // mid-withdrawal. Curve gauges burn directly, so their Withdraw is redundant.
  if (kind === "stakeDaoV1") {
    const withdraws = await getLogs({
      address,
      event: WITHDRAW_PROVIDER,
      fromBlock: startBlock,
      toBlock: head,
    });
    for (const log of withdraws) {
      const a = log.args;
      events.push({
        b: log.blockNumber,
        i: log.logIndex,
        run: (ledger) =>
          credit(
            ledger,
            getAddress(a.provider as string),
            -(a.value as bigint),
          ),
      });
    }
  }

  events.sort((x, y) => (x.b === y.b ? x.i - y.i : x.b < y.b ? -1 : 1));
  const ledger: Ledger = new Map();
  for (const e of events) e.run(ledger);
  return ledger;
}

/**
 * A Convex position is NOT the Booster's Deposited/Withdrawn events. Those
 * name whoever called the Booster, which for a zap or router is not the user:
 * the router receives the cvxLP receipt and immediately forwards it on.
 *
 * The position is the receipt token itself, plus whatever is staked in the
 * reward pool. Staking moves the receipt from user to reward pool and emits
 * Staked, so tracking both nets out correctly — the same shape as StakeDAO v1.
 */
async function replayConvexReceipt(
  receipt: Address,
  rewards: Address,
  startBlock: bigint,
  head: bigint,
): Promise<Ledger> {
  const [transfers, staked, withdrawn] = await Promise.all([
    getLogs({
      address: receipt,
      event: TRANSFER_FROM_TO,
      fromBlock: startBlock,
      toBlock: head,
    }),
    getLogs({
      address: rewards,
      event: REWARD_STAKED,
      fromBlock: startBlock,
      toBlock: head,
    }),
    getLogs({
      address: rewards,
      event: REWARD_WITHDRAWN,
      fromBlock: startBlock,
      toBlock: head,
    }),
  ]);

  type Ev = { b: bigint; i: number; run: (l: Ledger) => void };
  const events: Ev[] = [
    ...transfers.map((l) => ({
      b: l.blockNumber,
      i: l.logIndex,
      run: (ledger: Ledger) => {
        const from = getAddress(l.args.from as string);
        const to = getAddress(l.args.to as string);
        const value = l.args.value as bigint;
        if (from !== zeroAddress && value !== 0n) credit(ledger, from, -value);
        credit(ledger, to, value);
      },
    })),
    ...staked.map((l) => ({
      b: l.blockNumber,
      i: l.logIndex,
      run: (ledger: Ledger) =>
        credit(
          ledger,
          getAddress(l.args.user as string),
          l.args.amount as bigint,
        ),
    })),
    ...withdrawn.map((l) => ({
      b: l.blockNumber,
      i: l.logIndex,
      run: (ledger: Ledger) =>
        credit(
          ledger,
          getAddress(l.args.user as string),
          -(l.args.amount as bigint),
        ),
    })),
  ];
  events.sort((x, y) => (x.b === y.b ? x.i - y.i : x.b < y.b ? -1 : 1));
  const ledger: Ledger = new Map();
  for (const e of events) e.run(ledger);
  return ledger;
}

/**
 * A StakeDAO v1 gauge's staking_token is recorded in the registry so its burns
 * can be skipped. If StakeDAO ever re-points a gauge at a new vault the literal
 * goes stale and real double-counting begins silently, so check it against the
 * chain rather than trusting the constant.
 */
async function checkStakingTokens(pool: Pool): Promise<number> {
  let failures = 0;
  for (const w of pool.wrappers as readonly Wrapper[]) {
    if (w.kind !== "stakeDaoV1") continue;
    const onchain = (await client.readContract({
      address: w.address,
      abi: [STAKING_TOKEN],
      functionName: "staking_token",
    })) as Address;
    const ok =
      w.stakingToken !== undefined &&
      getAddress(onchain) === getAddress(w.stakingToken);
    if (!ok) failures++;
    console.log(
      `  ${ok ? "OK  " : "FAIL"}  ${`${w.contract} staking_token`.padEnd(26)} ${onchain}${
        ok ? "" : `  configured=${w.stakingToken ?? "(none)"}`
      }`,
    );
  }
  return failures;
}

async function reconcilePool(pool: Pool, head: bigint) {
  console.log(
    `\n${"=".repeat(72)}\n${pool.label}  [${pool.id}]\n${"=".repeat(72)}`,
  );

  // Only LP-denominated sources are comparable; vault shares are a different
  // unit and are reconciled against their own vault, not the LP token.
  const sources: Array<{
    name: string;
    address: Address;
    ledger: Ledger;
    onchainAt: readonly Address[];
  }> = [];

  const lpLedger = await replaySource(
    pool.lp.address,
    BigInt(pool.lp.startBlock),
    head,
    "lp",
    undefined,
  );
  sources.push({
    name: "LP token",
    address: pool.lp.address,
    ledger: lpLedger,
    onchainAt: [pool.lp.address],
  });

  for (const w of pool.wrappers) {
    if (w.unit !== "lp") continue;
    if (w.kind === "convex") {
      const receipt = w.receipt as Address;
      const rewards = w.rewards as Address;
      sources.push({
        name: `convex pid ${w.pid}`,
        address: receipt,
        ledger: await replayConvexReceipt(
          receipt,
          rewards,
          BigInt(w.startBlock),
          head,
        ),
        onchainAt: [receipt, rewards],
      });
    } else if (w.kind === "fxnGauge") {
      // Convex routes f(x) deposits through per-user vault proxies, so the
      // gauge's holder is a proxy rather than the user. Attribution needs the
      // registry mapping and is covered by the indexer, not by this check.
      console.log(`  (skipping ${w.contract}: f(x) proxy attribution)`);
    } else {
      sources.push({
        name: w.contract,
        address: w.address,
        ledger: await replaySource(
          w.address,
          BigInt(w.startBlock),
          head,
          w.kind,
          w.stakingToken,
        ),
        onchainAt: [w.address],
      });
    }
  }

  let failures = await checkStakingTokens(pool);
  for (const s of sources) {
    const holders = [...s.ledger.keys()].filter((h) => h !== zeroAddress);
    const mismatches: Array<[Address, bigint, bigint]> = [];
    for (const batch of chunk(holders, 40)) {
      const onchain = await client.multicall({
        contracts: batch.flatMap((h) =>
          s.onchainAt.map((address) => ({
            address,
            abi: [BALANCE_OF],
            functionName: "balanceOf" as const,
            args: [h] as const,
          })),
        ),
      });
      const width = s.onchainAt.length;
      batch.forEach((h, i) => {
        let want = 0n;
        for (let j = 0; j < width; j++) {
          const r = onchain[i * width + j];
          if (r?.status !== "success") return;
          want += r.result as bigint;
        }
        const got = s.ledger.get(h) ?? 0n;
        if (got !== want) mismatches.push([h, got, want]);
      });
    }
    const ok = mismatches.length === 0;
    if (!ok) failures++;
    console.log(
      `  ${ok ? "OK  " : "FAIL"}  ${s.name.padEnd(26)} ${String(holders.length).padStart(5)} holders` +
        (ok ? "" : `  ${mismatches.length} mismatched`),
    );
    for (const [h, got, want] of mismatches.slice(0, 3))
      console.log(`          ${h}  replay=${got}  onchain=${want}`);
  }
  return failures;
}

const chunk = <T>(xs: T[], n: number): T[][] =>
  Array.from({ length: Math.ceil(xs.length / n) }, (_, i) =>
    xs.slice(i * n, i * n + n),
  );

const only = process.argv[2];
const pools = only ? POOLS.filter((p) => p.id === only) : POOLS;
if (pools.length === 0) throw new Error(`Unknown pool: ${only}`);

const head = await client.getBlockNumber();
console.log(`Reconciling at block ${head}`);
let failures = 0;
for (const pool of pools) failures += await reconcilePool(pool, head);
console.log(
  `\n${failures === 0 ? "All sources reconcile with on-chain state." : `${failures} source(s) FAILED to reconcile.`}`,
);
process.exit(failures === 0 ? 0 : 1);
