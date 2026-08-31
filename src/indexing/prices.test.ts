import { describe, expect, it } from "vitest";
import { PRICE_SCALE, pickPrice, toFixedPrice } from "./prices";

describe("toFixedPrice", () => {
  it("scales a whole-dollar price", () => {
    expect(toFixedPrice(1)).toBe(PRICE_SCALE);
  });

  it("keeps cents on a large price where float32 would not", () => {
    // A 32-bit float cannot represent 104_237.51 exactly; this must.
    expect(toFixedPrice(104_237.51)).toBe(104_237_510_000_000_000_000_000n);
  });

  it("scales a sub-dollar price", () => {
    expect(toFixedPrice(0.9998)).toBe(999_800_000_000_000_000n);
  });

  it("rejects a non-finite or negative price rather than storing garbage", () => {
    expect(() => toFixedPrice(Number.NaN)).toThrow(/Invalid price/);
    expect(() => toFixedPrice(-1)).toThrow(/Invalid price/);
  });
});

describe("pickPrice", () => {
  const key = "coingecko:tbtc";
  const at = (timestamp: number, price: number) => ({ timestamp, price });

  it("takes the latest sample in the window, not the highest", () => {
    // The window ends at the target midnight, so the last sample is the one
    // the row is labelled for. Taking the maximum would overstate a
    // BTC-denominated collateral that fell during the window.
    expect(
      pickPrice(
        { coins: { [key]: { prices: [at(100, 3), at(300, 5), at(200, 9)] } } },
        key,
      ),
    ).toBe(5);
  });

  it("ignores malformed samples", () => {
    expect(
      pickPrice(
        {
          coins: { [key]: { prices: [{}, at(200, 4), { price: Number.NaN }] } },
        },
        key,
      ),
    ).toBe(4);
  });

  it("still returns a price when samples carry no timestamp", () => {
    expect(
      pickPrice({ coins: { [key]: { prices: [{ price: 7 }] } } }, key),
    ).toBe(7);
  });

  it("prefers a dated sample over an undated one", () => {
    expect(
      pickPrice(
        { coins: { [key]: { prices: [{ price: 7 }, at(1, 4)] } } },
        key,
      ),
    ).toBe(4);
  });

  it("returns undefined for a missing coin so the caller can fail loudly", () => {
    expect(pickPrice({ coins: {} }, key)).toBeUndefined();
    expect(pickPrice({}, key)).toBeUndefined();
    expect(
      pickPrice({ coins: { [key]: { prices: [] } } }, key),
    ).toBeUndefined();
  });

  it("returns undefined when no sample carries a usable number", () => {
    expect(
      pickPrice({ coins: { [key]: { prices: [{}, {}] } } }, key),
    ).toBeUndefined();
  });
});

describe("toFixedPrice precision", () => {
  it("scales via the decimal string, not a lossy multiply", () => {
    // Multiplying the fractional part by 1e18 overflows the exact integer
    // range of a double and rounds; going through the string does not.
    expect(toFixedPrice(0.1)).toBe(100_000_000_000_000_000n);
    expect(toFixedPrice(12_345.678_9)).toBe(12_345_678_900_000_000_000_000n);
  });

  it("handles a price in exponential notation", () => {
    expect(toFixedPrice(1e-7)).toBe(100_000_000_000n);
  });

  it("round-trips back to the original number", () => {
    for (const price of [1, 0.9998, 104_237.51, 68_432.19, 1.000_001]) {
      expect(Number(toFixedPrice(price)) / Number(PRICE_SCALE)).toBeCloseTo(
        price,
        8,
      );
    }
  });
});
