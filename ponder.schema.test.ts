import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Ponder rejects a handful of column names at schema-build time, and neither
 * `tsc` nor `ponder codegen` catches it -- the failure only appears when the
 * indexer starts, which in CI is too late and in production is a failed
 * deploy. This keeps the check cheap and offline.
 *
 * Source: packages/core/src/build/schema.ts
 */
const RESERVED_COLUMNS = ["operation", "operation_id", "checkpoint"];

const toSnakeCase = (name: string) =>
  name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

describe("ponder.schema.ts", () => {
  const source = readFileSync(
    new URL("./ponder.schema.ts", import.meta.url),
    "utf8",
  );

  // Column declarations look like `  name: t.bigint().notNull(),`
  const columns = [...source.matchAll(/^\s{4}(\w+):\s*t\./gm)].map(
    (match) => match[1] as string,
  );

  it("declares columns", () => {
    expect(columns.length).toBeGreaterThan(20);
  });

  it("uses no reserved column names", () => {
    const offenders = columns.filter((name) =>
      RESERVED_COLUMNS.includes(toSnakeCase(name)),
    );
    expect(offenders).toEqual([]);
  });
});
