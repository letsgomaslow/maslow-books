import { existsSync } from "node:fs";
import { join } from "node:path";
import type { BooksDb } from "@maslow/books-core";
import express from "express";
import { errorHandler, notFoundHandler } from "./errors.ts";
import { loopbackOnly } from "./host-guard.ts";
import { businessProfileRoutes } from "./routes/business-profile.ts";
import { closeRoutes } from "./routes/close.ts";
import { companyRoutes } from "./routes/companies.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { entryRoutes } from "./routes/entries.ts";
import { importRoutes } from "./routes/imports.ts";
import { invoiceRoutes } from "./routes/invoices.ts";
import { journalRoutes } from "./routes/journal.ts";
import { ledgerRoutes } from "./routes/ledgers.ts";
import { lineRoutes } from "./routes/lines.ts";
import { reportRoutes } from "./routes/reports.ts";
import { ruleRoutes } from "./routes/rules.ts";
import { sourceAccountRoutes } from "./routes/source-accounts.ts";
import { tagRoutes } from "./routes/tags.ts";
import { taskRoutes } from "./routes/tasks.ts";
import { transactionRoutes } from "./routes/transactions.ts";
import { companyScope } from "./scope.ts";

export interface AppOptions {
  /** Built client (`apps/books-local/dist`). Served with an SPA fallback only when the directory exists. */
  staticDir?: string;
}

function scopedRoutes(db: BooksDb): express.Router {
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
    taskRoutes,
    closeRoutes,
    invoiceRoutes,
    tagRoutes,
    businessProfileRoutes,
    sourceAccountRoutes,
    ruleRoutes,
    importRoutes,
  ]) {
    router.use(routes(db));
  }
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
export function createApp(db: BooksDb, opts: AppOptions = {}): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(loopbackOnly);
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/companies", companyRoutes(db));
  app.use("/api/companies/:companyId", scopedRoutes(db));
  app.use("/api", notFoundHandler);
  if (opts.staticDir && existsSync(opts.staticDir)) serveClient(app, opts.staticDir);
  app.use(errorHandler);
  return app;
}
