import { defineConfig } from "vitest/config";

export default defineConfig({
  // Each test file opens its own PGlite database with migrations; under parallel load that alone can
  // take ~5s, vitest's default test timeout.
  test: { include: ["test/**/*.test.ts"], testTimeout: 30_000, hookTimeout: 30_000 },
});
