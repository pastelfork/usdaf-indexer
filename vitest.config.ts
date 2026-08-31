import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Only pure modules are unit-tested. Anything importing Ponder's virtual
    // modules (ponder:registry, ponder:schema) needs a live indexer and is
    // covered by running the indexer instead.
    include: ["src/**/*.test.ts", "*.test.ts"],
  },
});
