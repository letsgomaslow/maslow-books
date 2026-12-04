import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AiProvider,
  type AiRegistry,
  type BooksDb,
  createAiRegistry,
  createAnthropicProvider,
  createClaudeCodeProvider,
  createCodexProvider,
  createFakeAiProvider,
  createFileStore,
  createGeminiCliProvider,
  createGeminiProvider,
  createMemorySecretStore,
  createOpenAiProvider,
  defaultFilesDir,
  type FileStore,
  fakeAnswersFromDir,
  MERCURY_API_BASE,
  mercuryClientFor,
  type SecretStore,
} from "@maslow/books-core";
import express from "express";
import { createErrorHandler, type LogError, notFoundHandler, unreadableRequest } from "./errors.ts";
import { loopbackOnly } from "./host-guard.ts";
import { createMercurySync, type MercurySchedulerDeps, type MercurySyncRunner } from "./mercury-scheduler.ts";
import { aiRoutes } from "./routes/ai.ts";
import { businessProfileRoutes } from "./routes/business-profile.ts";
import { cardPaymentRoutes } from "./routes/card-payments.ts";
import { closeRoutes } from "./routes/close.ts";
import { companyRoutes, companySettingsRoutes, demoRoutes } from "./routes/companies.ts";
import { cpaPackageRoutes } from "./routes/cpa-package.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { dataLocationRoutes } from "./routes/data-location.ts";
import { entryRoutes } from "./routes/entries.ts";
import { fileRoutes } from "./routes/files.ts";
import { importListRoutes, importRoutes } from "./routes/imports.ts";
import { invoiceRoutes } from "./routes/invoices.ts";
import { journalRoutes } from "./routes/journal.ts";
import { ledgerRoutes } from "./routes/ledgers.ts";
import { lineRoutes } from "./routes/lines.ts";
import { type MercuryDeps, mercuryLocalRoutes, mercuryReadRoutes, mercuryRoutes } from "./routes/mercury.ts";
import { needsYouRoutes } from "./routes/needs-you.ts";
import { payeeRoutes } from "./routes/payees.ts";
import { receiptListRoutes, receiptRoutes } from "./routes/receipts.ts";
import { reconciliationRoutes } from "./routes/reconciliation.ts";
import { reportRoutes } from "./routes/reports.ts";
import { ruleRoutes } from "./routes/rules.ts";
import { sourceAccountRoutes } from "./routes/source-accounts.ts";
import { tagRoutes } from "./routes/tags.ts";
import { taskRoutes } from "./routes/tasks.ts";
import { taxRoutes } from "./routes/tax.ts";
import { transactionRoutes } from "./routes/transactions.ts";
import { companyScope, localCaller } from "./scope.ts";

/** The routes a server mounts, by what they need; `local` only makes sense on the owner's own machine. */
export type RouteGroup = "core" | "files" | "mercury" | "local";

const ALL_GROUPS: ReadonlySet<RouteGroup> = new Set<RouteGroup>(["core", "files", "mercury", "local"]);

export interface AppOptions {
  /** Built client (`apps/books-local/dist`). Served with an SPA fallback only when the directory exists. */
  staticDir?: string;
  /** Where tokens and keys live; default an in-memory store (`main.ts` picks the Keychain on macOS). */
  secrets?: SecretStore;
  /**
   * The Mercury connection's settings: the fixed `.env.local` path, the API base URL, a test `fetch`, and the sync
   * runner `main.ts` shares with the daily schedule (default: one of this app's own).
   */
  mercury?: { envFilePath?: string; baseUrl?: string; fetch?: typeof fetch; sync?: MercurySyncRunner };
  /**
   * The AI providers this server offers (`main.ts` builds them from env); default none. `registry`, when given, is the
   * one registry over them that the routes and the sync share (`main.ts` builds it once for the daily schedule too).
   */
  ai?: { providers: AiProvider[]; registry?: AiRegistry };
  /** Where uploaded statements and receipts are kept; default `BOOKS_FILES_DIR`, else `<maslow-books>/.data/files`. */
  filesDir?: string;
  /** The PGlite folder `main.ts` opened, shown in Settings → Your data. Absent: that page says nothing is saved. */
  dataDir?: string;
  /** Shows a path in Finder (`main.ts` passes `open -R`); absent, "Show in Finder" is refused and nothing runs. */
  reveal?: (path: string) => Promise<void>;

  // What the hosted app (`apps/books-cloud`) puts in place of the local app's own parts.

  /** Who may reach the server at all, before any body is read; default only this machine. */
  guard?: express.RequestHandler[];
  /** Routes that read their own raw body, mounted before the guard and the JSON parser. */
  beforeBody?: (app: express.Express) => void;
  /** Sets the business and the caller for `/api/companies/:companyId`; default `companyScope` (every business, as owner). */
  scope?: (db: BooksDb) => express.RequestHandler;
  /** The routes outside any business; default the local app's: every business, the demo, AI and the data location. */
  unscoped?: (db: BooksDb) => [path: string, router: express.Router][];
  /** More routes of a business. */
  scopedExtras?: (db: BooksDb) => express.Router[];
  /** Where files are kept, instead of `filesDir`: the disk store is then never built. */
  store?: FileStore;
  /** The groups of a business's routes to mount; default all. */
  groups?: ReadonlySet<RouteGroup>;
  /** Logs an unexpected error; default `console.error`. A string it returns is the request id the answer carries. */
  logError?: LogError;
}

/**
 * The AI providers from env: `BOOKS_AI_PROVIDERS=fake` registers only the fake, answering from
 * `BOOKS_AI_FAKE_DIR/<sha256>.json` (e2e, and any run that must never reach a real provider). Unset: the real
 * adapters, which contact nobody until the owner turns one on or clicks "Check again". API keys come from `secrets`.
 */
export function aiProvidersFromEnv(env: NodeJS.ProcessEnv, secrets: SecretStore): AiProvider[] {
  const choice = env.BOOKS_AI_PROVIDERS;
  if (choice === "fake") {
    const dir = env.BOOKS_AI_FAKE_DIR;
    return [createFakeAiProvider({ answers: dir ? fakeAnswersFromDir(dir) : new Map() })];
  }
  if (choice !== undefined && choice !== "") {
    throw new Error(`BOOKS_AI_PROVIDERS must be "fake" or unset, got "${choice}"`);
  }
  return [createClaudeCodeProvider(), createCodexProvider(), createGeminiCliProvider(), ...apiKeyProviders(secrets)];
}

/** The API-key providers, in the order Settings lists them; `fetch` is for tests (the real one otherwise). */
export function apiKeyProviders(secrets: SecretStore, fetch?: typeof globalThis.fetch): AiProvider[] {
  return [
    createAnthropicProvider({ secrets, fetch }),
    createOpenAiProvider({ secrets, fetch }),
    createGeminiProvider({ secrets, fetch }),
  ];
}

const fileStoreOf = (db: BooksDb, opts: AppOptions): FileStore =>
  opts.store ?? createFileStore(opts.filesDir ?? defaultFilesDir(), db);

/** What the sync runner and the daily schedule need: the token's client, the file store, the AI registry, the clock. */
export function mercurySyncDeps(db: BooksDb, opts: AppOptions): MercurySchedulerDeps {
  const secrets = opts.secrets ?? createMemorySecretStore();
  const baseUrl = opts.mercury?.baseUrl ?? MERCURY_API_BASE;
  return {
    db,
    secrets,
    clientFactory: (companyId) => mercuryClientFor(secrets, companyId, { baseUrl, fetch: opts.mercury?.fetch }),
    store: fileStoreOf(db, opts),
    registry: opts.ai?.registry ?? null,
    now: () => new Date(),
  };
}

function mercuryDeps(db: BooksDb, opts: AppOptions): MercuryDeps {
  // One store for the token routes and the sync: a token saved here is the one the sync reads.
  const secrets = opts.secrets ?? createMemorySecretStore();
  return {
    secrets,
    envFilePath: opts.mercury?.envFilePath,
    baseUrl: opts.mercury?.baseUrl ?? MERCURY_API_BASE,
    fetch: opts.mercury?.fetch,
    sync: opts.mercury?.sync ?? createMercurySync(mercurySyncDeps(db, { ...opts, secrets })),
  };
}

/** What the routes share: the one file store, AI registry and secret store of this server. */
interface Shared {
  store: FileStore;
  registry: AiRegistry;
  secrets: SecretStore;
}

/** A business's routes that need only the database. */
function coreRoutes(db: BooksDb, mercury: MercuryDeps): express.Router[] {
  const routes = [
    companySettingsRoutes,
    transactionRoutes,
    entryRoutes,
    journalRoutes,
    ledgerRoutes,
    reportRoutes,
    lineRoutes,
    dashboardRoutes,
    needsYouRoutes,
    taskRoutes,
    cardPaymentRoutes,
    closeRoutes,
    invoiceRoutes,
    tagRoutes,
    businessProfileRoutes,
    sourceAccountRoutes,
    ruleRoutes,
    taxRoutes,
    payeeRoutes,
    reconciliationRoutes,
    importListRoutes,
    receiptListRoutes,
  ];
  return [...routes.map((r) => r(db)), mercuryReadRoutes(db, mercury)];
}

/** Those that need the file store, or a batch or receipt that only an upload creates. */
const filesRoutes = (db: BooksDb, shared: Shared): express.Router[] => [
  importRoutes(db, shared),
  receiptRoutes(db, shared),
  fileRoutes(shared.store),
  cpaPackageRoutes(db, shared.store),
];

/**
 * Every route of a business, by what it needs (docs/superpowers/plans/2026-12-03-hosted-h2a-route-rules.md). The order
 * matters where a fixed path and a parameter share a place, so the groups keep it: core, files, Mercury, local only.
 */
function scopedRoutes(db: BooksDb, opts: AppOptions, shared: Shared): express.Router {
  const router = express.Router({ mergeParams: true });
  const groups = opts.groups ?? ALL_GROUPS;
  router.use((opts.scope ?? companyScope)(db));
  const mercury = mercuryDeps(db, opts);
  if (groups.has("core")) router.use(...coreRoutes(db, mercury));
  if (groups.has("files")) router.use(...filesRoutes(db, shared));
  if (groups.has("mercury")) router.use(mercuryRoutes(db, mercury));
  if (groups.has("local")) router.use(mercuryLocalRoutes(db, mercury));
  for (const extra of opts.scopedExtras?.(db) ?? []) router.use(extra);
  return router;
}

/** The local app's routes outside any business. Whoever uses it is the owner. */
function localUnscoped(db: BooksDb, opts: AppOptions, shared: Shared): [path: string, router: express.Router][] {
  const location = { dataDir: opts.dataDir, filesDir: opts.filesDir ?? defaultFilesDir(), reveal: opts.reveal };
  const asOwner = (...routers: express.Router[]) => express.Router().use(localCaller, ...routers);
  return [
    ["/api/companies", asOwner(companyRoutes(db), demoRoutes(db, shared.store))],
    ["/api/ai", asOwner(aiRoutes(db, shared))],
    ["/api/data-location", asOwner(dataLocationRoutes(location))],
  ];
}

/**
 * What the file server refuses because of the request (a range or a version that the file doesn't have, or a file that is
 * gone) is answered as a request that can't be read. Anything else, a file that can't be opened for one, is our failure.
 */
const clientFileError: express.ErrorRequestHandler = (e: { status?: number }, _req, _res, next) =>
  next((e.status ?? 500) < 500 ? unreadableRequest() : e);

/** The built client. In a router of its own, so `clientFileError` sees only errors of these files, never the API's. */
function serveClient(app: express.Express, dir: string): void {
  const client = express.Router();
  client.use(express.static(dir));
  client.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
    res.sendFile(join(dir, "index.html"));
  });
  client.use(clientFileError);
  app.use(client);
}

/** The JSON API over books-core: the local app, unless `options` says otherwise. Listens nowhere until the caller does. */
export function createApp(db: BooksDb, options: AppOptions = {}): express.Express {
  // One store for every route: a key or token saved here is the one the providers and the sync read.
  const secrets = options.secrets ?? createMemorySecretStore();
  // One registry for the AI routes and the sync (the header's Sync and the default runner categorize with it).
  const providers = options.ai?.providers ?? [];
  const registry = options.ai?.registry ?? createAiRegistry(providers);
  const opts: AppOptions = { ...options, secrets, ai: { providers, registry } };
  const shared: Shared = { store: fileStoreOf(db, opts), registry, secrets };
  const app = express();
  app.disable("x-powered-by");
  app.locals.logError = opts.logError;
  opts.beforeBody?.(app);
  app.use(...(opts.guard ?? [loopbackOnly]));
  app.use(express.json({ limit: "1mb" }));
  // Before the scope, which would otherwise take "demo" for a business's id.
  for (const [path, router] of opts.unscoped?.(db) ?? localUnscoped(db, opts, shared)) app.use(path, router);
  app.use("/api/companies/:companyId", scopedRoutes(db, opts, shared));
  app.use("/api", notFoundHandler);
  if (opts.staticDir && existsSync(opts.staticDir)) serveClient(app, opts.staticDir);
  app.use(createErrorHandler(opts.logError));
  return app;
}
