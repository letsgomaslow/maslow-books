import { type ChildProcess, execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test as base } from "@playwright/test";
import {
  type MercuryMock,
  type OpenAiStyleMock,
  startMercuryMock,
  startOpenAiStyleMock,
} from "../../../packages/books-core/test/support/mock-server.ts";
import { assertUnderTemp, makeTempDir } from "./temp-dir.ts";

const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const SEED_SCRIPT = join(APP_DIR, "e2e", "seed.ts");
const SERVER_SCRIPT = join(APP_DIR, "server", "main.ts");
/** The owner's running app: no e2e server may ever take it. */
const OWNER_PORT = 5180;
/** Playwright's worker count (`playwright.config.ts`): each worker serves on base, base + 1, … */
const WORKERS = 4;

/**
 * A base port from `name` (or `fallback` when unset): an integer 1024–65000 whose range (base … base + 3) stays clear
 * of the owner's port 5180, checked before any server starts (local-model plan, ruling R16).
 */
function basePort(name: string, fallback: number): number {
  const raw = process.env[name];
  const port = raw === undefined || raw.trim() === "" ? fallback : Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65_000) {
    throw new Error(`${name} must be an integer from 1024 to 65000, got "${raw ?? port}"`);
  }
  if (port <= OWNER_PORT && OWNER_PORT < port + WORKERS) {
    throw new Error(`${name}: ${port}–${port + WORKERS - 1} includes the owner's port ${OWNER_PORT}`);
  }
  return port;
}

/** Each parallel worker serves its tests on its own port: 5199, 5200, … (`BOOKS_E2E_BASE_PORT` moves them). */
const BASE_PORT = basePort("BOOKS_E2E_BASE_PORT", 5199);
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
async function startServer(
  dirs: TestDirs,
  port: number,
  mercuryBaseUrl: string,
  localAi: boolean,
): Promise<ChildProcess> {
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
      // The local model beside the fake when the spec asks (`localAi: true`); its address is typed in Settings and
      // points at the mock, never a real Ollama or LM Studio. Empty otherwise, so a shell's value can't turn it on.
      BOOKS_AI_LOCAL: localAi ? "on" : "",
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
  /** Offer the local model (`BOOKS_AI_LOCAL=on`) and start a mock Ollama / LM Studio (`localAiMock`) for it. */
  localAi: boolean;
}

const CLOSED_PORT_URL = "http://127.0.0.1:9/api/v1";

/**
 * A temp data dir (seeded with the mini fixture, or empty) and the production server over it on `port`, for `use`.
 * Torn down (server stopped, dir removed) whether `use` passes or fails.
 */
async function serve(
  opts: { seeded: boolean; port: number; mercuryBaseUrl: string; localAi?: boolean },
  use: (server: AppServer) => Promise<void>,
): Promise<void> {
  const dir = await makeTempDir();
  let server: ChildProcess | undefined;
  try {
    const dirs = dirsIn(dir);
    if (opts.seeded) await seed(dirs.dataDir);
    server = await startServer(dirs, opts.port, opts.mercuryBaseUrl, opts.localAi ?? false);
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
 * `localAiMock`: the local Ollama / LM Studio stand-in when `localAi` is on (null otherwise), closed after the test.
 */
export const test = base.extend<
  { app: AppServer; mercuryMock: MercuryMock | null; localAiMock: OpenAiStyleMock | null } & AppOptions
>({
  seedWith: ["mini", { option: true }],
  mercury: [false, { option: true }],
  localAi: [false, { option: true }],
  localAiMock: async ({ localAi }, use) => {
    const mock = localAi ? await startOpenAiStyleMock() : null;
    try {
      await use(mock);
    } finally {
      await mock?.close();
    }
  },
  mercuryMock: async ({ mercury }, use) => {
    const mock = mercury ? await startMercuryMock() : null;
    try {
      await use(mock);
    } finally {
      await mock?.close();
    }
  },
  app: async ({ seedWith, mercuryMock, localAiMock }, use, testInfo) => {
    const port = BASE_PORT + testInfo.parallelIndex;
    const mercuryBaseUrl = mercuryMock?.baseUrl ?? CLOSED_PORT_URL;
    // Depending on `localAiMock` starts the mock before the server and closes it after the server stops.
    await serve({ seeded: seedWith === "mini", port, mercuryBaseUrl, localAi: localAiMock !== null }, use);
  },
  baseURL: async ({ app }, use) => use(app.url),
});

/**
 * Shared servers live on their own ports (5299, 5300, …, or `BOOKS_E2E_SHARED_BASE_PORT`), clear of `test`'s, because
 * a worker keeps its shared server while it runs other files' tests.
 */
const SHARED_BASE_PORT = basePort("BOOKS_E2E_SHARED_BASE_PORT", BASE_PORT + 100);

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
