import { describe, expect, it } from "vitest";
import {
  ADJUST_TROVE_SELECTOR,
  abs,
  COLLATERAL_MOVING_OPERATIONS,
  callsMatching,
  deriveTroveId,
  OPEN_LEVERAGED_TROVE_SELECTOR,
  OPEN_OPERATIONS,
  TroveOperationKind,
  ZAPPER_DEPLOYMENT_BLOCK,
} from "./leverage";

const ZAPPER = "0xf97f41F003a5b51aBd62Aadec12445cE47c96C8C";
const OWNER = "0x66C0d9152209B51977047b9DC3b0B5bf2339b67C";
const BORROWER_OPS = "0x57bd20aE68F845b35B76FE6e0239C9929EB48469";

describe("deriveTroveId", () => {
  it("is deterministic", () => {
    expect(deriveTroveId(ZAPPER, OWNER, 0n)).toBe(
      deriveTroveId(ZAPPER, OWNER, 0n),
    );
  });

  it("distinguishes owner index", () => {
    expect(deriveTroveId(ZAPPER, OWNER, 0n)).not.toBe(
      deriveTroveId(ZAPPER, OWNER, 1n),
    );
  });

  it("distinguishes caller and owner", () => {
    expect(deriveTroveId(ZAPPER, OWNER, 0n)).not.toBe(
      deriveTroveId(OWNER, ZAPPER, 0n),
    );
  });

  it("is insensitive to address casing", () => {
    expect(
      deriveTroveId(ZAPPER.toLowerCase() as `0x${string}`, OWNER, 3n),
    ).toBe(deriveTroveId(ZAPPER, OWNER, 3n));
  });

  it("produces a value inside uint256", () => {
    const id = deriveTroveId(ZAPPER, OWNER, 0n);
    expect(id).toBeGreaterThanOrEqual(0n);
    expect(id).toBeLessThan(2n ** 256n);
  });
});

describe("ZAPPER_DEPLOYMENT_BLOCK", () => {
  it("is a block number, not a timestamp", () => {
    // The bug this guards: comparing it against a block timestamp (~1.7e9)
    // made the check always true. Mainnet block numbers are far smaller.
    expect(ZAPPER_DEPLOYMENT_BLOCK).toBeLessThan(100_000_000n);
    expect(ZAPPER_DEPLOYMENT_BLOCK).toBeGreaterThan(20_000_000n);
  });
});

describe("callsMatching", () => {
  const traces = [
    {
      action: {
        from: ZAPPER,
        to: BORROWER_OPS,
        input: `${ADJUST_TROVE_SELECTOR}aaaa`,
      },
    },
    {
      action: {
        from: OWNER,
        to: ZAPPER,
        input: `${OPEN_LEVERAGED_TROVE_SELECTOR}bbbb`,
      },
    },
    { action: { from: OWNER, to: ZAPPER, input: "0xdeadbeef" } },
    { action: { to: ZAPPER } },
    {},
  ];

  it("filters by selector and callee", () => {
    expect(
      callsMatching(traces, {
        selector: OPEN_LEVERAGED_TROVE_SELECTOR,
        to: ZAPPER,
      }),
    ).toEqual([`${OPEN_LEVERAGED_TROVE_SELECTOR}bbbb`]);
  });

  it("filters by caller as well", () => {
    expect(
      callsMatching(traces, {
        selector: ADJUST_TROVE_SELECTOR,
        from: ZAPPER,
        to: BORROWER_OPS,
      }),
    ).toEqual([`${ADJUST_TROVE_SELECTOR}aaaa`]);
    expect(
      callsMatching(traces, {
        selector: ADJUST_TROVE_SELECTOR,
        from: OWNER,
        to: BORROWER_OPS,
      }),
    ).toEqual([]);
  });

  it("ignores traces with no input or no callee", () => {
    expect(callsMatching(traces, { selector: "0x" })).toHaveLength(3);
  });
});

describe("abs", () => {
  it("returns magnitude regardless of sign", () => {
    expect(abs(-5n)).toBe(5n);
    expect(abs(5n)).toBe(5n);
    expect(abs(0n)).toBe(0n);
  });
});

describe("collateral-moving operations", () => {
  it("includes openTroveAndJoinBatch, which an earlier version omitted", () => {
    // 51 of 281 opens on mainnet use this variant. Omitting it recorded zero
    // owner collateral for 18% of opens that deposited real collateral.
    expect(OPEN_OPERATIONS).toContain(TroveOperationKind.openTroveAndJoinBatch);
    expect(COLLATERAL_MOVING_OPERATIONS).toContain(
      TroveOperationKind.openTroveAndJoinBatch,
    );
  });

  it("treats a close as a collateral movement so the series nets", () => {
    expect(COLLATERAL_MOVING_OPERATIONS).toContain(
      TroveOperationKind.closeTrove,
    );
  });

  it("excludes operations that never move collateral", () => {
    // adjustTroveInterestRate (3), setInterestBatchManager (8), removeFromBatch
    // (9) carry no collateral change in any observed event.
    for (const op of [3, 8, 9]) {
      expect(COLLATERAL_MOVING_OPERATIONS).not.toContain(op);
    }
  });

  it("only treats opens as candidates for open_leveraged_trove calldata", () => {
    expect(OPEN_OPERATIONS).not.toContain(TroveOperationKind.adjustTrove);
    expect(OPEN_OPERATIONS).not.toContain(TroveOperationKind.closeTrove);
  });
});
