import { defineConfig } from "vitest/config";

export default defineConfig({
  // Each test file opens its own PGlite database; that alone can exceed the 5s default.
  test: { include: ["server/test/**/*.test.ts"], testTimeout: 60_000, hookTimeout: 60_000 },
});
