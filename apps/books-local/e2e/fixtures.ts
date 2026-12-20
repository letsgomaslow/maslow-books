import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test as base } from "@playwright/test";
import { type MercuryMock, startMercuryMock } from "../../../packages/books-core/test/support/mock-server.ts";
import { assertUnderTemp, makeTempDir } from "./temp-dir.ts";

const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const SEED_SCRIPT = join(APP_DIR, "e2e", "seed.ts");
const SERVER_SCRIPT = join(APP_DIR, "server", "main.ts");
/**
 * The first test port, 5199 unless `BOOKS_E2E_BASE_PORT` moves it. Every port the tests use is at or above it, so a
 * base of at least 5191 keeps them all off 5180, the owner's running app.
 */
function basePort(raw: string | undefined): number {
  if (raw === undefined) return 5199;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 5191 || port > 65_000) {
    throw new Error(`BOOKS_E2E_BASE_PORT must be a whole number from 5191 to 65000, not "${raw}"`);
  }
  return port;
}

/** Each parallel worker serves its tests on its own port: 5199, 5200, … */
const BASE_PORT = basePort(process.env.BOOKS_E2E_BASE_PORT);
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 10_000;

const run = promisify(execFile);

/** Seeds a fresh data dir in a child process (seed.ts), so each test starts from the same fixture books. */
async function seed(dataDir: string): Promise<void> {
  await run(process.execPath, [SEED_SCRIPT, dataDir], { cwd: APP_DIR });
}

/** Where one test's server keeps everything: all beside the temp data dir, never `.data/`. */
interface TestDirs {
  dataDir: string;
  filesDir: string;
  /** The fake AI provider's answers, `<sha256 of the file>.json` (read when a file is read, so specs add them late). */
  aiDir: string;
}

const dirsIn = (dir: string): TestDirs => ({
  dataDir: join(dir, "books.db"),
  filesDir: join(dir, "files"),
  aiDir: join(dir, "ai-answers"),
});

/** Starts the built app (`npm start`'s command) on `port` over `dirs`; resolves once it is listening. */
async function startServer(dirs: TestDirs, port: number, mercuryBaseUrl: string): Promise<ChildProcess> {
  const { dataDir } = dirs;
  await assertUnderTemp(dataDir);
  const child = spawn(process.execPath, [SERVER_SCRIPT], {
    cwd: APP_DIR,
    env: {
      ...process.env,
      NODE_ENV: "production",
      BOOKS_DATA_DIR: dataDir,
      BOOKS_PORT: String(port),
      // Uploaded statements go beside the temp data dir, never into the real .data/files.
      BOOKS_FILES_DIR: dirs.filesDir,
      // Never the real Keychain, the real .env.local, or the real Mercury API.
      BOOKS_SECRET_STORE: "memory",
      BOOKS_MERCURY_ENV_FILE: join(dataDir, "..", "no-env-file.env"),
      // A local mock when the spec asks for one (`mercury: true`); otherwise a closed port.
      BOOKS_MERCURY_BASE_URL: mercuryBaseUrl,
      // The daily sync is on by default; off here, so e2e never syncs on its own.
      BOOKS_MERCURY_SCHEDULER: "off",
      // Only the fake AI provider: no real CLI, API or key is ever used.
      BOOKS_AI_PROVIDERS: "fake",
      BOOKS_AI_FAKE_DIR: dirs.aiDir,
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

interface AppServer extends TestDirs {
  url: string;
}

/** What a spec sets with `test.use`: the starting books, and whether a mock Mercury API serves this test. */
interface AppOptions {
  /** `mini`: the E1–E9 fixture as working books and mirror (default); `empty`: no business at all (a first run). */
  seedWith: "mini" | "empty";
  /** Start a local mock Mercury (`mercuryMock`) and point the server at it. */
  mercury: boolean;
}

const CLOSED_PORT_URL = "http://127.0.0.1:9/api/v1";

/**
 * A temp data dir (seeded with the mini fixture, or empty) and the production server over it on `port`, for `use`.
 * Torn down (server stopped, dir removed) whether `use` passes or fails.
 */
async function serve(
  opts: { seeded: boolean; port: number; mercuryBaseUrl: string },
  use: (server: AppServer) => Promise<void>,
): Promise<void> {
  const dir = await makeTempDir();
  let server: ChildProcess | undefined;
  try {
    const dirs = dirsIn(dir);
    if (opts.seeded) await seed(dirs.dataDir);
    server = await startServer(dirs, opts.port, opts.mercuryBaseUrl);
    await use({ url: `http://127.0.0.1:${opts.port}`, ...dirs });
  } finally {
    if (server) await stopServer(server);
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * `app`: per test, a temp data dir (seeded, or empty) and the production server over it on its own port. Torn down
 * (server stopped, dir removed) whether the test passes or fails. `baseURL` points the page at it. `mercuryMock`: the
 * local Mercury stand-in when `mercury` is on (null otherwise); specs give it routes before the app calls it.
 */
export const test = base.extend<{ app: AppServer; mercuryMock: MercuryMock | null } & AppOptions>({
  seedWith: ["mini", { option: true }],
  mercury: [false, { option: true }],
  mercuryMock: async ({ mercury }, use) => {
    const mock = mercury ? await startMercuryMock() : null;
    try {
      await use(mock);
    } finally {
      await mock?.close();
    }
  },
  app: async ({ seedWith, mercuryMock }, use, testInfo) => {
    const port = BASE_PORT + testInfo.parallelIndex;
    await serve({ seeded: seedWith === "mini", port, mercuryBaseUrl: mercuryMock?.baseUrl ?? CLOSED_PORT_URL }, use);
  },
  baseURL: async ({ app }, use) => use(app.url),
});

/**
 * Shared servers live on their own ports (5299, 5300, …), clear of `test`'s, because a worker keeps its shared server
 * while it runs other files' tests.
 */
const SHARED_BASE_PORT = BASE_PORT + 100;

/**
 * `tourTest`: one seeded (`mini`) server per worker, shared by every test of the worker, for specs that only visit
 * pages (the Coach tour). Its tests must not write: they share the books. `baseURL` points the page at it.
 */
export const tourTest = base.extend<object, { sharedApp: AppServer }>({
  sharedApp: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads a fixture's dependencies from this destructuring.
    async ({}, use, workerInfo) => {
      const port = SHARED_BASE_PORT + workerInfo.parallelIndex;
      await serve({ seeded: true, port, mercuryBaseUrl: CLOSED_PORT_URL }, use);
    },
    { scope: "worker" },
  ],
  baseURL: async ({ sharedApp }, use) => use(sharedApp.url),
});

export { expect } from "@playwright/test";
