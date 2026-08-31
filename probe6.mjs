import { createPublicClient, http, parseAbiItem } from "viem";
import { mainnet } from "viem/chains";

const c = createPublicClient({
  chain: mainnet,
  transport: http(process.env.PONDER_RPC_URL_1),
});
const TMS = [
  "0xF8a25a2E4c863bb7CEa7e4B4eeb3866BB7f11718",
  "0x7aFf0173e3D7C5416D8cAa3433871Ef07568220d",
  "0x53ce82AC43660AaB1F80FEcd1D74Afe7a033D505",
  "0x478E7c27193Aca052964C3306D193446027630b0",
  "0xfb17d0402ae557e3Efa549812b95e931B2B63bCE",
  "0x7bd47Eca45ee18609D3D64Ba683Ce488ca9320A3",
];
const EV = parseAbiItem(
  "event TroveOperation(uint256 indexed _troveId, uint8 _operation, uint256 _annualInterestRate, uint256 _debtIncreaseFromRedist, uint256 _debtIncreaseFromUpfrontFee, int256 _debtChangeFromOperation, uint256 _collIncreaseFromRedist, int256 _collChangeFromOperation)",
);
async function getLogs(p) {
  try {
    return await c.getLogs(p);
  } catch (e) {
    const span = p.toBlock - p.fromBlock;
    if (span < 20000n) throw e;
    const mid = p.fromBlock + span / 2n;
    const [a, b] = await Promise.all([
      getLogs({ ...p, toBlock: mid }),
      getLogs({ ...p, fromBlock: mid + 1n }),
    ]);
    return [...a, ...b];
  }
}
const head = await c.getBlockNumber();
const counts = {},
  collByOp = {};
for (const tm of TMS) {
  const logs = await getLogs({
    address: tm,
    event: EV,
    fromBlock: 22976161n,
    toBlock: head,
  });
  for (const l of logs) {
    const op = l.args._operation;
    counts[op] = (counts[op] ?? 0) + 1;
    const cc = l.args._collChangeFromOperation;
    if (cc !== 0n) collByOp[op] = (collByOp[op] ?? 0) + 1;
  }
}
const NAMES = {
  0: "openTrove",
  1: "closeTrove",
  2: "adjustTrove",
  3: "adjustTroveInterestRate",
  4: "applyPendingDebt",
  5: "liquidate",
  6: "redeemCollateral",
  7: "openTroveAndJoinBatch",
  8: "setInterestBatchManager",
  9: "removeFromBatch",
};
console.log("op  count   with-nonzero-coll  name");
for (const op of Object.keys(counts).sort((a, b) => a - b))
  console.log(
    String(op).padEnd(4),
    String(counts[op]).padStart(5),
    String(collByOp[op] ?? 0).padStart(15),
    "  ",
    NAMES[op] ?? "?",
  );
