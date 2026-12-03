import {
  type BooksDb,
  type CompanySummary,
  completeOnboarding,
  createCompany,
  createDemoBusiness,
  DemoError,
  type FileStore,
  findDemoCompany,
  listCompanies,
  localToday,
  NotFoundError,
  renameCompany,
  resetDemo,
} from "@maslow/books-core";
import { type Response, Router } from "express";
import { sendJson } from "../json.ts";
import { companyCreateBody, companyRenameBody, demoBody, parse } from "../schemas.ts";
import { access, actorOf, companyOf, requireRole } from "../scope.ts";

async function summary(db: BooksDb, id: string): Promise<CompanySummary> {
  const company = (await listCompanies(db)).find((c) => c.id === id);
  if (!company) throw new NotFoundError(`Company ${id} not found`);
  return company;
}

/**
 * `POST /companies/demo`: builds the Demo business (201), or answers with the one there is (200, `DEMO_EXISTS`).
 * `reset: true` deletes the demo's rows first (only a demo's: NOT_A_DEMO otherwise) and builds it again.
 */
async function openDemo(db: BooksDb, store: FileStore, reset: boolean, res: Response): Promise<void> {
  const existing = await findDemoCompany(db);
  if (existing && reset) {
    await resetDemo(db, existing).catch((e: unknown) => {
      if (!(e instanceof NotFoundError)) throw e; // another reset deleted it first
    });
  }
  try {
    const { companyId } = await createDemoBusiness(db, store, { today: localToday() }, actorOf(res));
    sendJson(res, await summary(db, companyId), 201);
  } catch (e) {
    if (!(e instanceof DemoError) || e.code !== "DEMO_EXISTS") throw e;
    sendJson(res, await summary(db, e.companyId));
  }
}

/** Outside any business: the business list, and creating a business (with the starter chart). */
export function companyRoutes(db: BooksDb): Router {
  const router = Router();
  router.get("/", access("signedIn"), async (_req, res) => sendJson(res, await listCompanies(db)));
  router.post("/", access("approvedCreator"), async (req, res) => {
    const body = parse(companyCreateBody, req.body);
    const { id } = await createCompany(db, { ...body, chart: "starter" }, actorOf(res));
    sendJson(res, await summary(db, id), 201);
  });
  return router;
}

/** The local app's demo business: there is one per database. */
export function demoRoutes(db: BooksDb, store: FileStore): Router {
  const router = Router();
  router.post("/demo", access("localOnly"), async (req, res) => {
    const { reset } = parse(demoBody, req.body ?? {});
    await openDemo(db, store, reset === true, res);
  });
  return router;
}

/** The business itself: renaming it and finishing its onboarding. */
export function companySettingsRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.put("/name", requireRole("owner"), async (req, res) => {
    const { name } = parse(companyRenameBody, req.body);
    sendJson(res, await renameCompany(db, companyOf(res).id, name, actorOf(res)));
  });
  router.post("/onboarding/complete", requireRole("owner"), async (_req, res) => {
    await completeOnboarding(db, companyOf(res).id, actorOf(res));
    res.status(204).end();
  });
  return router;
}
