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
import { errorHandler, notFoundHandler } from "./errors.ts";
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

/** What the sync runner and the daily schedule need: the token's client, the file store, the AI registry, the clock. */
export function mercurySyncDeps(db: BooksDb, opts: AppOptions): MercurySchedulerDeps {
  const secrets = opts.secrets ?? createMemorySecretStore();
  const baseUrl = opts.mercury?.baseUrl ?? MERCURY_API_BASE;
  return {
    db,
    secrets,
    clientFactory: (companyId) => mercuryClientFor(secrets, companyId, { baseUrl, fetch: opts.mercury?.fetch }),
    store: createFileStore(opts.filesDir ?? defaultFilesDir(), db),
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

/** What the business routes share: the one file store and the one AI registry of this server. */
interface Shared {
  store: FileStore;
  registry: AiRegistry;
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
  router.use(companyScope(db));
  const mercury = mercuryDeps(db, opts);
  router.use(...coreRoutes(db, mercury));
  router.use(...filesRoutes(db, shared));
  router.use(mercuryRoutes(db, mercury));
  router.use(mercuryLocalRoutes(db, mercury));
  return router;
}

function serveClient(app: express.Express, dir: string): void {
  app.use(express.static(dir));
  app.use((req, res, next) => {
    if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
    res.sendFile(join(dir, "index.html"));
  });
}

/** The local JSON API over books-core; listens nowhere until the caller does. */
export function createApp(db: BooksDb, options: AppOptions = {}): express.Express {
  // One store for every route: a key or token saved here is the one the providers and the sync read.
  const secrets = options.secrets ?? createMemorySecretStore();
  // One registry for the AI routes and the sync (the header's Sync and the default runner categorize with it).
  const providers = options.ai?.providers ?? [];
  const registry = options.ai?.registry ?? createAiRegistry(providers);
  const opts: AppOptions = { ...options, secrets, ai: { providers, registry } };
  const shared: Shared = { store: createFileStore(opts.filesDir ?? defaultFilesDir(), db), registry };
  const app = express();
  app.disable("x-powered-by");
  app.use(loopbackOnly);
  app.use(express.json({ limit: "1mb" }));
  // Before the scope, which would otherwise take "demo" for a business's id.
  app.use("/api/companies", localCaller, companyRoutes(db), demoRoutes(db, shared.store));
  app.use("/api/companies/:companyId", scopedRoutes(db, opts, shared));
  app.use("/api/ai", localCaller, aiRoutes(db, { registry, secrets }));
  const filesDir = opts.filesDir ?? defaultFilesDir();
  const location = dataLocationRoutes({ dataDir: opts.dataDir, filesDir, reveal: opts.reveal });
  app.use("/api/data-location", localCaller, location);
  app.use("/api", notFoundHandler);
  if (opts.staticDir && existsSync(opts.staticDir)) serveClient(app, opts.staticDir);
  app.use(errorHandler);
  return app;
}
