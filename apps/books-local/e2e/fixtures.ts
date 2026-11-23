import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test as base } from "@playwright/test";
import { assertUnderTemp, makeTempDir } from "./temp-dir.ts";

const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const SEED_SCRIPT = join(APP_DIR, "e2e", "seed.ts");
const SERVER_SCRIPT = join(APP_DIR, "server", "main.ts");
/** Each parallel worker serves its tests on its own port: 5199, 5200, … */
const BASE_PORT = 5199;
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 10_000;

const run = promisify(execFile);

/** Seeds a fresh data dir in a child process (seed.ts), so each test starts from the same fixture books. */
async function seed(dataDir: string): Promise<void> {
  await run(process.execPath, [SEED_SCRIPT, dataDir], { cwd: APP_DIR });
}

/** Starts the built app (`npm start`'s command) on `port` over `dataDir`; resolves once it is listening. */
async function startServer(dataDir: string, port: number): Promise<ChildProcess> {
  await assertUnderTemp(dataDir);
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      NODE_ENV: "production",
      BOOKS_DATA_DIR: dataDir,
      BOOKS_PORT: String(port),
      // Uploaded statements go beside the temp data dir, never into the real .data/files.
      BOOKS_FILES_DIR: join(dataDir, "..", "files"),
      // Never the real Keychain, the real .env.local, or the real Mercury API.
      BOOKS_SECRET_STORE: "memory",
      BOOKS_MERCURY_ENV_FILE: join(dataDir, "..", "no-env-file.env"),
      BOOKS_MERCURY_BASE_URL: "http://127.0.0.1:9/api/v1",
      // The daily sync never runs in e2e (it is off unless set to "on"; said explicitly here).
      BOOKS_MERCURY_SCHEDULER: "off",
      // Only the fake AI provider: no real CLI, API or key is ever used.
      BOOKS_AI_PROVIDERS: "fake",
      BOOKS_AI_FAKE_DIR: join(dataDir, "..", "ai-answers"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    output += chunk.toString();
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`server did not start in ${START_TIMEOUT_MS}ms`)),
        START_TIMEOUT_MS,
      );
      child.stdout?.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        if (output.includes("listening on")) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`server exited (${code}) before listening:\n${output}`));
      });
    });
  } catch (e) {
    await stopServer(child);
    throw e;
  }
  return child;
}

/** SIGTERM (the server closes its database and lock), then SIGKILL if it has not exited in time. */
async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
  await exited;
  clearTimeout(timer);
}

interface AppServer {
  url: string;
}

/**
 * `app`: per test, a newly seeded temp data dir and the production server over it on its own port. Torn down
 * (server stopped, dir removed) whether the test passes or fails. `baseURL` points the page at it.
 */
export const test = base.extend<{ app: AppServer }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright requires a destructured first argument
  app: async ({}, use, testInfo) => {
    const dir = await makeTempDir();
    let server: ChildProcess | undefined;
    try {
      const dataDir = join(dir, "books.db");
      await seed(dataDir);
      const port = BASE_PORT + testInfo.parallelIndex;
      server = await startServer(dataDir, port);
      await use({ url: `http://127.0.0.1:${port}` });
    } finally {
      if (server) await stopServer(server);
      await rm(dir, { recursive: true, force: true });
    }
  },
  baseURL: async ({ app }, use) => use(app.url),
});

export { expect } from "@playwright/test";
