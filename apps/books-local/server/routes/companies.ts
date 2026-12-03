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
import { ACTOR } from "../scope.ts";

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
    const { companyId } = await createDemoBusiness(db, store, { today: localToday() }, ACTOR);
    sendJson(res, await summary(db, companyId), 201);
  } catch (e) {
    if (!(e instanceof DemoError) || e.code !== "DEMO_EXISTS") throw e;
    sendJson(res, await summary(db, e.companyId));
  }
}

/** The business list, creating a business (with the starter chart) or the demo, renaming one and finishing onboarding. */
export function companyRoutes(db: BooksDb, deps: { store: FileStore }): Router {
  const router = Router();
  router.get("/", async (_req, res) => sendJson(res, await listCompanies(db)));
  router.post("/demo", async (req, res) => {
    const { reset } = parse(demoBody, req.body ?? {});
    await openDemo(db, deps.store, reset === true, res);
  });
  router.post("/", async (req, res) => {
    const body = parse(companyCreateBody, req.body);
    const { id } = await createCompany(db, { ...body, chart: "starter" }, ACTOR);
    sendJson(res, await summary(db, id), 201);
  });
  router.put("/:companyId/name", async (req, res) => {
    const { name } = parse(companyRenameBody, req.body);
    sendJson(res, await renameCompany(db, req.params.companyId, name, ACTOR));
  });
  router.post("/:companyId/onboarding/complete", async (req, res) => {
    await completeOnboarding(db, req.params.companyId, ACTOR);
    res.status(204).end();
  });
  return router;
}
