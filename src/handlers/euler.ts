import { ponder } from "ponder:registry";
import { EulerPosition } from "ponder:schema";
import { getAddress, zeroAddress } from "viem";
import { eulerMarketFor } from "../config/protocol";

/** Euler frontier positions, denominated in eVault shares. */
ponder.on("EulerVault:Transfer", async ({ event, context }) => {
  const market = eulerMarketFor(event.log.address);
  const amount = event.args.value;
  if (amount === 0n) return;

  const shift = async (who: `0x${string}`, delta: bigint) => {
    if (who === zeroAddress) return;
    await context.db
      .insert(EulerPosition)
      .values({ market, depositor: getAddress(who), shares: delta })
      .onConflictDoUpdate((row) => ({ shares: row.shares + delta }));
  };

  await shift(event.args.from, -amount);
  await shift(event.args.to, amount);
});
