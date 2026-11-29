import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    testTimeout: 60_000,
    // Each test file builds a real Postgres (PGlite) database in its setup hooks; give them the same time as tests.
    hookTimeout: 60_000,
  },
});
