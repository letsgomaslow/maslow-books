import { defineConfig } from "vitest/config";

// A real hosted Postgres (Task 5): one migrated template per run, and network round trips need longer timeouts.
const realPostgres = Boolean(process.env.BOOKS_TEST_DATABASE_URL_DIRECT);

export default defineConfig({
  // Each test file opens its own PGlite database with migrations; under parallel load that alone can
  // take ~5s, vitest's default test timeout.
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: "test/open-dbs.ts",
    testTimeout: realPostgres ? 120_000 : 30_000,
    hookTimeout: realPostgres ? 120_000 : 30_000,
    ...(realPostgres ? { globalSetup: "test/pg-global-setup.ts" } : {}),
  },
});
