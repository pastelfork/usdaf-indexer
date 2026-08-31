import type { Context } from "ponder:registry";
import { ponder } from "ponder:registry";
import { AfcvxBalance, SusdafBalance } from "ponder:schema";
import { getAddress, zeroAddress } from "viem";

/**
 * Plain token balances that are not part of a liquidity position.
 *
 * Upserts on both sides: a transfer whose sender has no row yet is legitimate
 * when indexing starts after the token's deployment, and an in-place update
 * would throw there.
 */
async function moveBalance(
  db: Context["db"],
  table: typeof AfcvxBalance | typeof SusdafBalance,
  args: { from: `0x${string}`; to: `0x${string}`; amount: bigint },
): Promise<void> {
  if (args.amount === 0n) return;
  const shift = async (who: `0x${string}`, delta: bigint) => {
    if (who === zeroAddress) return;
    await db
      .insert(table)
      .values({ depositor: getAddress(who), balance: delta })
      .onConflictDoUpdate((row) => ({ balance: row.balance + delta }));
  };
  await shift(args.from, -args.amount);
  await shift(args.to, args.amount);
}

// afCVX held directly. Transfer(from, to, value).
ponder.on("Afcvx:Transfer", async ({ event, context }) => {
  await moveBalance(context.db, AfcvxBalance, {
    from: event.args.from,
    to: event.args.to,
    amount: event.args.value,
  });
});

// sUSDaf vault shares. Yearn v3 names these Transfer(sender, receiver, value).
ponder.on("Susdaf:Transfer", async ({ event, context }) => {
  await moveBalance(context.db, SusdafBalance, {
    from: event.args.sender,
    to: event.args.receiver,
    amount: event.args.value,
  });
});
