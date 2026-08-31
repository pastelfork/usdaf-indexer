import type { Context } from "ponder:registry";
import { ponder } from "ponder:registry";
import { Redemption, TroveOperation, TroveUpdated } from "ponder:schema";
import { decodeFunctionData } from "viem";
import { BorrowerOperationsAbi } from "../../abis/BorrowerOperationsAbi";
import { PriceFeedAbi } from "../../abis/PriceFeedAbi";
import { UsdafFlashZapperAbi } from "../../abis/UsdafFlashZapperAbi";
import { type Branch, branchForTroveManager } from "../config/protocol";
import {
  ADJUST_TROVE_SELECTOR,
  abs,
  COLLATERAL_MOVING_OPERATIONS,
  callsMatching,
  deriveTroveId,
  OPEN_LEVERAGED_TROVE_SELECTOR,
  OPEN_OPERATIONS,
  type Trace,
  TroveOperationKind,
  ZAPPER_DEPLOYMENT_BLOCK,
} from "../indexing/leverage";

/** Branch collateral and debt totals, read at the event's block. */
async function branchTotals(context: Context, branch: Branch) {
  const [entireColl, entireDebt] = await context.client.multicall({
    contracts: [
      {
        abi: context.contracts.TroveManager.abi,
        address: branch.troveManager,
        functionName: "getEntireBranchColl",
      },
      {
        abi: context.contracts.TroveManager.abi,
        address: branch.troveManager,
        functionName: "getEntireBranchDebt",
      },
    ],
    allowFailure: false,
  });
  return { entireColl, entireDebt };
}

/** The branch price feed's last accepted price. */
async function branchPrice(context: Context, branch: Branch): Promise<bigint> {
  return context.client.readContract({
    abi: PriceFeedAbi,
    address: branch.priceFeed,
    functionName: "lastGoodPrice",
  });
}

const eventId = (hash: string, logIndex: number) => `${hash}-${logIndex}`;

ponder.on("TroveManager:Redemption", async ({ event, context }) => {
  const branch = branchForTroveManager(event.log.address);
  const { entireColl, entireDebt } = await branchTotals(context, branch);

  await context.db.insert(Redemption).values({
    id: eventId(event.transaction.hash, event.log.logIndex),
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    transactionHash: event.transaction.hash,
    branch: branch.symbol,
    attemptedBoldAmount: event.args._attemptedBoldAmount,
    debtDecrease: event.args._actualBoldAmount,
    collDecrease: event.args._ETHSent,
    collFee: event.args._ETHFee,
    price: event.args._price,
    redemptionPrice: event.args._redemptionPrice,
    entireColl,
    entireDebt,
  });
});

ponder.on("TroveManager:TroveUpdated", async ({ event, context }) => {
  const branch = branchForTroveManager(event.log.address);
  const [{ entireColl, entireDebt }, price] = await Promise.all([
    branchTotals(context, branch),
    branchPrice(context, branch),
  ]);

  await context.db.insert(TroveUpdated).values({
    id: eventId(event.transaction.hash, event.log.logIndex),
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    transactionHash: event.transaction.hash,
    branch: branch.symbol,
    troveId: event.args._troveId,
    debt: event.args._debt,
    coll: event.args._coll,
    stake: event.args._stake,
    annualInterestRate: event.args._annualInterestRate,
    snapshotOfTotalCollRedist: event.args._snapshotOfTotalCollRedist,
    snapshotOfTotalDebtRedist: event.args._snapshotOfTotalDebtRedist,
    entireColl,
    entireDebt,
    price,
  });
});

/**
 * Trove operations, splitting collateral into owner-supplied and leveraged.
 *
 * The event reports one collateral delta. Recovering the split means reading
 * the transaction's traces and decoding the zapper's calldata -- see
 * src/indexing/leverage.ts for why matching needs the derived trove id.
 */
ponder.on("TroveManager:TroveOperation", async ({ event, context }) => {
  const branch = branchForTroveManager(event.log.address);
  const operation = event.args._operation;
  const collChange = event.args._collChangeFromOperation;

  // Default: the whole change is the owner's own collateral. Only a matching
  // zapper call below reassigns any of it to leverage.
  const movesCollateral = COLLATERAL_MOVING_OPERATIONS.includes(operation);
  let ownerCollChange = movesCollateral ? collChange : 0n;
  let leveragedCollChange = 0n;

  const isOpen = OPEN_OPERATIONS.includes(operation);
  const leverageable = isOpen || operation === TroveOperationKind.adjustTrove;

  // Skip the trace call entirely for blocks before the zapper existed; nothing
  // there can match, and traces are the most expensive request we make.
  if (leverageable && event.block.number >= ZAPPER_DEPLOYMENT_BLOCK) {
    const traces = (await context.client.request({
      method: "trace_transaction" as never,
      params: [event.transaction.hash] as never,
    })) as Trace[];

    if (isOpen) {
      // Anyone may call the zapper, so match on the callee and re-derive the
      // trove id to find the call that opened *this* trove.
      for (const input of callsMatching(traces, {
        selector: OPEN_LEVERAGED_TROVE_SELECTOR,
        to: branch.zapper,
      })) {
        const decoded = decodeFunctionData({
          abi: UsdafFlashZapperAbi,
          data: input,
        });
        if (decoded.functionName !== "open_leveraged_trove") continue;
        const [owner, ownerIndex, initialCollateral] = decoded.args;
        if (
          deriveTroveId(branch.zapper, owner, ownerIndex) !==
          event.args._troveId
        ) {
          continue;
        }
        ownerCollChange = initialCollateral;
        leveragedCollChange = collChange - initialCollateral;
        break;
      }
    } else {
      // For an adjustment the zapper calls BorrowerOperations directly, so a
      // match means the entire change was leveraged.
      for (const input of callsMatching(traces, {
        selector: ADJUST_TROVE_SELECTOR,
        from: branch.zapper,
        to: branch.borrowerOperations,
      })) {
        const decoded = decodeFunctionData({
          abi: BorrowerOperationsAbi,
          data: input,
        });
        if (decoded.functionName !== "adjustTrove") continue;
        const [troveId, collAmount, isCollIncrease] = decoded.args;
        if (
          troveId === event.args._troveId &&
          collAmount === abs(collChange) &&
          isCollIncrease === collChange > 0n
        ) {
          ownerCollChange = 0n;
          leveragedCollChange = collChange;
          break;
        }
      }
    }
  }

  await context.db.insert(TroveOperation).values({
    id: eventId(event.transaction.hash, event.log.logIndex),
    timestamp: event.block.timestamp,
    blockNumber: event.block.number,
    transactionHash: event.transaction.hash,
    branch: branch.symbol,
    troveId: event.args._troveId,
    operationKind: operation,
    annualInterestRate: event.args._annualInterestRate,
    debtIncreaseFromRedist: event.args._debtIncreaseFromRedist,
    debtIncreaseFromUpfrontFee: event.args._debtIncreaseFromUpfrontFee,
    debtChangeFromOperation: event.args._debtChangeFromOperation,
    collIncreaseFromRedist: event.args._collIncreaseFromRedist,
    collChangeFromOperation: collChange,
    ownerCollChange,
    leveragedCollChange,
  });
});
