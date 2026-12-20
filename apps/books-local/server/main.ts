import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  type AiRegistry,
  approveEarlierOwnerPicks,
  type BooksDb,
  closeDatabase,
  createAiRegistry,
  createKeychainSecretStore,
  createMemorySecretStore,
  DatabaseLockedError,
  detectCleanupTasks,
  listCompanies,
  loadLocalModelSettings,
  localToday,
  mercuryBaseUrlFromEnv,
  openDatabase,
  recoverInterruptedReceipts,
  type SecretStore,
} from "@maslow/books-core";
import { type AppOptions, aiProvidersFromEnv, createApp, mercurySyncDeps } from "./app.ts";
import { createMercurySync, schedulerEnabled, startMercuryScheduler } from "./mercury-scheduler.ts";
import { revealInFinder } from "./routes/data-location.ts";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 5180;
/** `<maslow-books>/.data/books.db`, resolved from this file so it does not depend on the cwd. */
const DEFAULT_DATA_DIR = fileURLToPath(new URL("../../../.data/books.db", import.meta.url));
const CLIENT_DIR = fileURLToPath(new URL("../dist", import.meta.url));
/** `<maslow-books>/.env.local`: the only env file the token import reads (its existence is checked, not its text). */
const ENV_FILE = fileURLToPath(new URL("../../../.env.local", import.meta.url));

/**
 * `BOOKS_SECRET_STORE=memory` keeps secrets in this process only (e2e); otherwise the macOS Keychain, or memory with a
 * warning on other platforms.
 */
function secretStoreFromEnv(): SecretStore {
  if (process.env.BOOKS_SECRET_STORE === "memory") return createMemorySecretStore();
  if (process.platform === "darwin") return createKeychainSecretStore();
  console.warn("books: no Keychain on this platform; Mercury tokens are kept in memory until the server stops");
  return createMemorySecretStore();
}

/**
 * Server-side settings only: `BOOKS_MERCURY_ENV_FILE` lets e2e point the import away from the real file, and
 * `BOOKS_AI_PROVIDERS=fake` keeps it away from every real AI provider. The one AI registry is built here, so the app's
 * routes, the header's Sync and the daily schedule share it.
 */
function appOptions(): AppOptions {
  const secrets = secretStoreFromEnv();
  const providers = aiProvidersFromEnv(process.env, secrets);
  return {
    staticDir: process.env.NODE_ENV === "production" ? CLIENT_DIR : undefined,
    secrets,
    mercury: {
      envFilePath: process.env.BOOKS_MERCURY_ENV_FILE || ENV_FILE,
      baseUrl: mercuryBaseUrlFromEnv(),
    },
    ai: { providers, registry: createAiRegistry(providers) },
  };
}

function portFromEnv(): number {
  const raw = process.env.BOOKS_PORT;
  if (raw === undefined || raw === "") return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`BOOKS_PORT must be 0-65535, got "${raw}"`);
  return port;
}

function listen(db: BooksDb, port: number, opts: AppOptions): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createApp(db, opts).listen(port, HOST, () => resolve(server));
    server.once("error", reject);
  });
}

/** On SIGINT/SIGTERM: `beforeClose` (stop the Mercury schedule, let a sync in flight finish), the server, the database. */
function shutdownOnSignal(server: Server, db: BooksDb, beforeClose: () => Promise<void>): void {
  let closing = false;
  const stop = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await beforeClose();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase(db);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

/** Receipts the last run left mid-read (it stopped while reading) go back to the inbox; this process holds the lock. */
async function recoverReceipts(db: BooksDb): Promise<void> {
  const n = await recoverInterruptedReceipts(db);
  if (n === 0) return;
  const what = n === 1 ? "1 receipt was" : `${n} receipts were`;
  console.log(`${what} being read when Books last stopped: ${n === 1 ? "it is" : "they are"} back in the inbox`);
}

/** Approves the owner's earlier import picks once per working company; a failure is logged, never fatal. */
async function backfillOwnerPicks(db: BooksDb): Promise<void> {
  for (const c of await listCompanies(db)) {
    if (c.kind !== "working" || c.isDemo) continue;
    try {
      await approveEarlierOwnerPicks(db, c.id);
    } catch (e) {
      const code = e instanceof Error && "code" in e ? String(e.code) : "UNKNOWN";
      console.error(`owner-picks backfill failed: ${code}`);
    }
  }
}

/**
 * Runs the full cleanup detection (`detectCleanupTasks`, the same work a sync does) for every working business that
 * isn't a demo, at every start, before the server listens. Open tasks saved with older words get their current titles
 * before the owner looks (spec §5.3), but that is not all it does: it can create tasks, auto-resolve open tasks that no
 * longer apply, reopen auto-resolved ones that apply again, and retire `uncategorizedBalance` tasks (each with a
 * `task.status` audit row). Tasks the owner resolved or dismissed are never touched. Demo businesses are skipped, so a
 * demo keeps its old titles until its next write. It is idempotent: a second run changes nothing. A failure is logged
 * per business, never fatal.
 */
export async function refreshOpenTaskTitles(db: BooksDb): Promise<void> {
  for (const c of await listCompanies(db)) {
    if (c.kind !== "working" || c.isDemo) continue;
    try {
      await detectCleanupTasks(db, c.id, { asOf: localToday() });
    } catch (e) {
      const code = e instanceof Error && "code" in e ? String(e.code) : "UNKNOWN";
      console.error(`task-title refresh failed: ${code}`);
    }
  }
}

/** Gives the local model its saved address and models before the server listens; a failure is logged, never fatal. */
export async function loadLocalModel(db: BooksDb, registry: AiRegistry | undefined): Promise<void> {
  if (!registry) return;
  try {
    await loadLocalModelSettings(db, registry);
  } catch (e) {
    const code = e instanceof Error && "code" in e ? String(e.code) : "UNKNOWN";
    console.error(`local-model settings: ${code}`);
  }
}

/** Open the database (taking its lock), serve the API on 127.0.0.1, close cleanly on SIGINT/SIGTERM. */
export async function main(): Promise<void> {
  const opts = appOptions();
  const dataDir = process.env.BOOKS_DATA_DIR ?? DEFAULT_DATA_DIR;
  let db: BooksDb;
  try {
    db = await openDatabase({ dataDir });
  } catch (e) {
    if (e instanceof DatabaseLockedError) {
      console.error(`books: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
  try {
    await recoverReceipts(db);
    await backfillOwnerPicks(db);
    await refreshOpenTaskTitles(db);
    await loadLocalModel(db, opts.ai?.registry);
    const syncDeps = mercurySyncDeps(db, opts);
    const runner = createMercurySync(syncDeps);
    const served = { ...opts, dataDir, reveal: revealInFinder, mercury: { ...opts.mercury, sync: runner } };
    const server = await listen(db, portFromEnv(), served);
    const scheduler = schedulerEnabled(process.env) ? startMercuryScheduler(syncDeps) : null;
    shutdownOnSignal(server, db, async () => {
      scheduler?.stop();
      await scheduler?.idle();
      await runner.idle();
    });
    console.log(`Maslow Books API listening on http://${HOST}:${(server.address() as AddressInfo).port}`);
    console.log(scheduler ? "Mercury daily sync: on" : "Mercury daily sync: off (BOOKS_MERCURY_SCHEDULER=off)");
  } catch (e) {
    await closeDatabase(db);
    throw e;
  }
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    console.error(`books: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
