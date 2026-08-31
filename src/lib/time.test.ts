import { describe, expect, it } from "vitest";
import { startOfDayUTC } from "./time";

const iso = (seconds: bigint) => new Date(Number(seconds) * 1000).toISOString();

describe("startOfDayUTC", () => {
  it("truncates to midnight UTC", () => {
    // 2025-07-15T13:47:22Z
    expect(iso(startOfDayUTC(1752587242))).toBe("2025-07-15T00:00:00.000Z");
  });

  it("is idempotent on a value already at midnight", () => {
    const midnight = startOfDayUTC(1752587242);
    expect(startOfDayUTC(midnight)).toBe(midnight);
  });

  it("keeps a timestamp one second before midnight in the earlier day", () => {
    const endOfDay = 1752623999; // 2025-07-15T23:59:59Z
    expect(iso(startOfDayUTC(endOfDay))).toBe("2025-07-15T00:00:00.000Z");
  });

  it("rolls to the next day at exactly midnight", () => {
    expect(iso(startOfDayUTC(1752624000))).toBe("2025-07-16T00:00:00.000Z");
  });

  it("accepts a bigint block timestamp", () => {
    expect(startOfDayUTC(1752587242n)).toBe(startOfDayUTC(1752587242));
  });
});
