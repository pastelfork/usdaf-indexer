import { describe, expect, it } from "vitest";
import { applyDepositOperation } from "./stabilityPool";

const event = (
  over: Partial<Parameters<typeof applyDepositOperation>[1]> = {},
) => ({
  depositLossSinceLastOperation: 0n,
  topUpOrWithdrawal: 0n,
  yieldGainSinceLastOperation: 0n,
  yieldGainClaimed: 0n,
  ...over,
});

describe("applyDepositOperation", () => {
  it("adds a top-up", () => {
    expect(applyDepositOperation(100n, event({ topUpOrWithdrawal: 50n }))).toBe(
      150n,
    );
  });

  it("subtracts a withdrawal", () => {
    expect(
      applyDepositOperation(100n, event({ topUpOrWithdrawal: -40n })),
    ).toBe(60n);
  });

  it("subtracts deposits burned by a liquidation", () => {
    // The depositor did nothing; the pool absorbed debt against their deposit.
    expect(
      applyDepositOperation(
        100n,
        event({ depositLossSinceLastOperation: 30n }),
      ),
    ).toBe(70n);
  });

  it("compounds unclaimed yield into the deposit", () => {
    expect(
      applyDepositOperation(100n, event({ yieldGainSinceLastOperation: 25n })),
    ).toBe(125n);
  });

  it("does not compound yield the depositor claimed", () => {
    expect(
      applyDepositOperation(
        100n,
        event({ yieldGainSinceLastOperation: 25n, yieldGainClaimed: 25n }),
      ),
    ).toBe(100n);
  });

  it("compounds only the unclaimed portion", () => {
    expect(
      applyDepositOperation(
        100n,
        event({ yieldGainSinceLastOperation: 25n, yieldGainClaimed: 10n }),
      ),
    ).toBe(115n);
  });

  it("applies loss, yield and withdrawal together", () => {
    // 1000 - 200 loss + (90 - 40) unclaimed yield - 300 withdrawn = 550
    expect(
      applyDepositOperation(
        1000n,
        event({
          depositLossSinceLastOperation: 200n,
          yieldGainSinceLastOperation: 90n,
          yieldGainClaimed: 40n,
          topUpOrWithdrawal: -300n,
        }),
      ),
    ).toBe(550n);
  });

  it("floors at zero when a full exit overshoots the tracked total", () => {
    expect(
      applyDepositOperation(100n, event({ topUpOrWithdrawal: -140n })),
    ).toBe(0n);
  });

  it("would have drifted under the previous top-up-only accounting", () => {
    // The regression this fixes: a liquidation burns half the deposit, then
    // the depositor withdraws what is actually left. Summing only
    // topUpOrWithdrawal yields 0 here purely because of the clamp, and any
    // later top-up would resume from a wrong base.
    const afterLiquidation = applyDepositOperation(
      1000n,
      event({ depositLossSinceLastOperation: 500n }),
    );
    expect(afterLiquidation).toBe(500n);
    expect(
      applyDepositOperation(
        afterLiquidation,
        event({ topUpOrWithdrawal: -500n }),
      ),
    ).toBe(0n);
  });
});
