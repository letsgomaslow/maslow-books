import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AiProvider,
  type AiRegistry,
  type BooksDb,
  type CommandRunner,
  createAiRegistry,
  createAnthropicProvider,
  createClaudeCodeProvider,
  createCodexProvider,
  createFakeAiProvider,
  createFileStore,
  createGeminiCliProvider,
  createGeminiProvider,
  createLocalModelProvider,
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
import { companyRoutes } from "./routes/companies.ts";
import { cpaPackageRoutes } from "./routes/cpa-package.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { dataLocationRoutes } from "./routes/data-location.ts";
import { entryRoutes } from "./routes/entries.ts";
import { fileRoutes } from "./routes/files.ts";
import { importRoutes } from "./routes/imports.ts";
import { invoiceRoutes } from "./routes/invoices.ts";
import { journalRoutes } from "./routes/journal.ts";
import { ledgerRoutes } from "./routes/ledgers.ts";
import { lineRoutes } from "./routes/lines.ts";
import { type MercuryDeps, mercuryRoutes } from "./routes/mercury.ts";
import { needsYouRoutes } from "./routes/needs-you.ts";
import { payeeRoutes } from "./routes/payees.ts";
import { quickBooksFilesRoutes } from "./routes/quickbooks-files.ts";
import { receiptRoutes } from "./routes/receipts.ts";
import { reconciliationRoutes } from "./routes/reconciliation.ts";
import { reportRoutes } from "./routes/reports.ts";
import { ruleRoutes } from "./routes/rules.ts";
import { sourceAccountRoutes } from "./routes/source-accounts.ts";
import { tagRoutes } from "./routes/tags.ts";
import { taskRoutes } from "./routes/tasks.ts";
import { taxRoutes } from "./routes/tax.ts";
import { transactionRoutes } from "./routes/transactions.ts";
import { companyScope } from "./scope.ts";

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

/** `BOOKS_AI_LOCAL=on` adds the local model to the fake (e2e, ruling R14); unset or empty leaves it out. */
function localModelWanted(env: NodeJS.ProcessEnv): boolean {
  const raw = env.BOOKS_AI_LOCAL;
  if (raw === undefined || raw === "") return false;
  if (raw === "on") return true;
  throw new Error(`BOOKS_AI_LOCAL must be "on" or unset, got "${raw}"`);
}

/**
 * The AI providers from env: `BOOKS_AI_PROVIDERS=fake` registers only the fake, answering from
 * `BOOKS_AI_FAKE_DIR/<sha256>.json` (e2e, and any run that must never reach a real provider), plus the local model
 * with `BOOKS_AI_LOCAL=on`. Unset: the real adapters, the local model last, which contact nobody until the owner turns
 * one on or clicks "Check again". API keys come from `secrets`; `fetch` (the API providers' and the local model's) and
 * `run` (the CLIs') are for tests.
 */
export function aiProvidersFromEnv(
  env: NodeJS.ProcessEnv,
  secrets: SecretStore,
  fetch?: typeof globalThis.fetch,
  run?: CommandRunner,
): AiProvider[] {
  const choice = env.BOOKS_AI_PROVIDERS;
  const withLocal = localModelWanted(env);
  if (choice === "fake") {
    const dir = env.BOOKS_AI_FAKE_DIR;
    const fake = createFakeAiProvider({ answers: dir ? fakeAnswersFromDir(dir) : new Map() });
    return withLocal ? [fake, createLocalModelProvider({ secrets, fetch })] : [fake];
  }
  if (choice !== undefined && choice !== "") {
    throw new Error(`BOOKS_AI_PROVIDERS must be "fake" or unset, got "${choice}"`);
  }
  return [
    createClaudeCodeProvider({ run }),
    createCodexProvider({ run }),
    createGeminiCliProvider({ run }),
    ...apiKeyProviders(secrets, fetch),
    createLocalModelProvider({ secrets, fetch }),
  ];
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

/** What the company routes share: the one file store and the one AI registry of this server. */
interface Shared {
  store: FileStore;
  registry: AiRegistry;
}

function scopedRoutes(db: BooksDb, opts: AppOptions, shared: Shared): express.Router {
  const router = express.Router({ mergeParams: true });
  router.use(companyScope(db));
  for (const routes of [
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
  ]) {
    router.use(routes(db));
  }
  router.use(importRoutes(db, shared));
  router.use(receiptRoutes(db, shared));
  router.use(fileRoutes(shared.store));
  router.use(cpaPackageRoutes(db, shared.store));
  router.use(quickBooksFilesRoutes(db));
  router.use(mercuryRoutes(db, mercuryDeps(db, opts)));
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
  app.use("/api/companies", companyRoutes(db, shared));
  app.use("/api/companies/:companyId", scopedRoutes(db, opts, shared));
  app.use("/api/ai", aiRoutes(db, { registry, secrets }));
  const filesDir = opts.filesDir ?? defaultFilesDir();
  app.use("/api/data-location", dataLocationRoutes({ dataDir: opts.dataDir, filesDir, reveal: opts.reveal }));
  app.use("/api", notFoundHandler);
  if (opts.staticDir && existsSync(opts.staticDir)) serveClient(app, opts.staticDir);
  app.use(errorHandler);
  return app;
}
