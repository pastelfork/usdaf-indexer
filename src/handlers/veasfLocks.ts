import { ponder } from "ponder:registry";
import {
  VeasfLock,
  VeasfLockExtended,
  VeasfLockFrozen,
  VeasfLockUnfrozen,
} from "ponder:schema";
import { getAddress } from "viem";

/**
 * veASF lock lifecycle.
 *
 * Ids are derived from the transaction hash, log index and -- for the batched
 * variants that carry an array of locks -- the position within that array.
 * They were previously random UUIDs, which meant re-indexing the same block
 * range produced different primary keys for the same on-chain events, so a
 * reorg or a rebuild could duplicate rows instead of replacing them.
 */
const lockId = (hash: string, logIndex: number, position = 0) =>
  `${hash}-${logIndex}-${position}`;

ponder.on("Veasf:LockCreated", async ({ event, context }) => {
  await context.db.insert(VeasfLock).values({
    id: lockId(event.transaction.hash, event.log.logIndex),
    account: getAddress(event.args.account),
    amount: event.args.amount,
    weeks: event.args._weeks,
    timestamp: event.block.timestamp,
    transactionHash: event.transaction.hash,
  });
});

ponder.on("Veasf:LocksCreated", async ({ event, context }) => {
  for (const [position, lock] of event.args.newLocks.entries()) {
    await context.db.insert(VeasfLock).values({
      id: lockId(event.transaction.hash, event.log.logIndex, position),
      account: getAddress(event.args.account),
      amount: lock.amount,
      weeks: lock.weeksToUnlock,
      timestamp: event.block.timestamp,
      transactionHash: event.transaction.hash,
    });
  }
});

ponder.on("Veasf:LockExtended", async ({ event, context }) => {
  await context.db.insert(VeasfLockExtended).values({
    id: lockId(event.transaction.hash, event.log.logIndex),
    account: getAddress(event.args.account),
    amount: event.args.amount,
    weeks: event.args._weeks,
    newWeeks: event.args.newWeeks,
    timestamp: event.block.timestamp,
    transactionHash: event.transaction.hash,
  });
});

ponder.on("Veasf:LocksExtended", async ({ event, context }) => {
  for (const [position, lock] of event.args.locks.entries()) {
    await context.db.insert(VeasfLockExtended).values({
      id: lockId(event.transaction.hash, event.log.logIndex, position),
      account: getAddress(event.args.account),
      amount: lock.amount,
      weeks: lock.currentWeeks,
      newWeeks: lock.newWeeks,
      timestamp: event.block.timestamp,
      transactionHash: event.transaction.hash,
    });
  }
});

ponder.on("Veasf:LocksFrozen", async ({ event, context }) => {
  await context.db.insert(VeasfLockFrozen).values({
    id: lockId(event.transaction.hash, event.log.logIndex),
    account: getAddress(event.args.account),
    amount: event.args.amount,
    timestamp: event.block.timestamp,
    transactionHash: event.transaction.hash,
  });
});

ponder.on("Veasf:LocksUnfrozen", async ({ event, context }) => {
  await context.db.insert(VeasfLockUnfrozen).values({
    id: lockId(event.transaction.hash, event.log.logIndex),
    account: getAddress(event.args.account),
    amount: event.args.amount,
    timestamp: event.block.timestamp,
    transactionHash: event.transaction.hash,
  });
});
