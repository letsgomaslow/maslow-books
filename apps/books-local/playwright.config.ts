import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end workflows over the real built app. Global setup builds the client once; each test then seeds its
 * own temp data dir and starts the production server on a port of its own (see e2e/fixtures.ts), so tests
 * are independent and run in parallel. Headless Chromium only.
 */
export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: true,
  workers: 4,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { headless: true, trace: "retain-on-failure", contextOptions: { reducedMotion: "reduce" } },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
