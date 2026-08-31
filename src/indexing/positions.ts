import type { Context } from "ponder:registry";
import { PoolPosition, PoolWrapperPosition } from "ponder:schema";
import type { Address } from "viem";
import { getAddress, zeroAddress } from "viem";
import { isProtocolHolder } from "../config/pools";

type Store = Context["db"];

/**
 * Apply a signed change to a user's position.
 *
 * This upserts rather than updating in place. An update against a row that
 * does not exist throws in Ponder, and there are legitimate ways to reach a
 * debit first -- a wrapper whose indexing starts later than the token it
 * wraps, or a factory-discovered contract that begins mid-history. Upserting
 * makes that class of crash structurally impossible; a position that goes
 * negative is then a signal of missing history, which `pnpm reconcile`
 * surfaces against on-chain state rather than taking the indexer down.
 */
async function shiftBalance(
  db: Store,
  pool: string,
  who: Address,
  delta: bigint,
): Promise<void> {
  if (delta === 0n) return;
  const depositor = getAddress(who);
  await db
    .insert(PoolPosition)
    .values({
      pool,
      depositor,
      balance: delta,
      isProtocol: isProtocolHolder(depositor),
    })
    // isProtocol is a property of the address, not of this event, so it is
    // never updated -- only set when the row is first created.
    .onConflictDoUpdate((row) => ({ balance: row.balance + delta }));
}

/**
 * Move LP-denominated value between two addresses in one pool.
 *
 * Mints (from the zero address) and burns (to it) are one-sided by design:
 * the zero address is not a holder, so crediting or debiting it would invent
 * a position.
 */
export async function movePosition(
  db: Store,
  args: { pool: string; from: Address; to: Address; amount: bigint },
): Promise<void> {
  const { pool, from, to, amount } = args;
  if (amount === 0n) return;
  if (from !== zeroAddress) await shiftBalance(db, pool, from, -amount);
  if (to !== zeroAddress) await shiftBalance(db, pool, to, amount);
}

/** Credit or debit one side only, for events that name a single account. */
export async function adjustPosition(
  db: Store,
  args: { pool: string; who: Address; delta: bigint },
): Promise<void> {
  await shiftBalance(db, args.pool, args.who, args.delta);
}

async function shiftShares(
  db: Store,
  pool: string,
  wrapper: string,
  who: Address,
  delta: bigint,
): Promise<void> {
  if (delta === 0n) return;
  await db
    .insert(PoolWrapperPosition)
    .values({ pool, wrapper, depositor: getAddress(who), shares: delta })
    .onConflictDoUpdate((row) => ({ shares: row.shares + delta }));
}

/** Move vault SHARES, which are tracked separately from LP balances. */
export async function moveWrapperShares(
  db: Store,
  args: {
    pool: string;
    wrapper: string;
    from: Address;
    to: Address;
    amount: bigint;
  },
): Promise<void> {
  const { pool, wrapper, from, to, amount } = args;
  if (amount === 0n) return;
  if (from !== zeroAddress) await shiftShares(db, pool, wrapper, from, -amount);
  if (to !== zeroAddress) await shiftShares(db, pool, wrapper, to, amount);
}
