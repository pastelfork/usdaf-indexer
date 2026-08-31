import { describe, expect, it } from "vitest";
import { getAddress } from "viem";
import {
  BRANCHES,
  BRANCH_SYMBOLS,
  STABILITY_POOLS,
  TROVE_MANAGERS,
  branchForStabilityPool,
  branchForTroveManager,
} from "./protocol";

describe("branch table", () => {
  it("is ordered by CollateralRegistry index", () => {
    expect(BRANCHES.map((b) => b.index)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it("has no duplicate symbols or addresses", () => {
    const addresses = BRANCHES.flatMap((b) => [
      b.troveManager,
      b.stabilityPool,
      b.priceFeed,
      b.zapper,
      b.borrowerOperations,
    ]).map((a) => a.toLowerCase());

    expect(new Set(BRANCH_SYMBOLS).size).toBe(BRANCHES.length);
    expect(new Set(addresses).size).toBe(addresses.length);
  });

  it("stores every address in checksummed form", () => {
    // Addresses are compared against checksummed lookup keys, so a non-
    // checksummed literal here would fail to resolve at runtime.
    for (const branch of BRANCHES) {
      for (const address of [
        branch.troveManager,
        branch.stabilityPool,
        branch.priceFeed,
        branch.zapper,
        branch.borrowerOperations,
      ]) {
        expect(address).toBe(getAddress(address));
      }
    }
  });

  it("exposes contract lists in registry order", () => {
    expect(TROVE_MANAGERS).toEqual(BRANCHES.map((b) => b.troveManager));
    expect(STABILITY_POOLS).toEqual(BRANCHES.map((b) => b.stabilityPool));
  });
});

describe("branch resolution", () => {
  it("resolves a branch from its TroveManager", () => {
    const branch = BRANCHES[1];
    expect(branchForTroveManager(branch.troveManager).symbol).toBe(
      branch.symbol,
    );
  });

  it("resolves a branch from its StabilityPool", () => {
    const branch = BRANCHES[4];
    expect(branchForStabilityPool(branch.stabilityPool).symbol).toBe(
      branch.symbol,
    );
  });

  it("resolves regardless of address casing", () => {
    // Raw `event.log.address` casing is not guaranteed, so lookups normalize
    // both sides. Without this, positions would silently split across two
    // spellings of the same address.
    const branch = BRANCHES[0];
    expect(
      branchForTroveManager(
        branch.troveManager.toLowerCase() as `0x${string}`,
      ).symbol,
    ).toBe(branch.symbol);
  });

  it("throws on an unconfigured address rather than dropping the log", () => {
    expect(() =>
      branchForTroveManager("0x0000000000000000000000000000000000000001"),
    ).toThrow(/No branch configured/);
  });
});
