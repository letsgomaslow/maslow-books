import {
  type BooksDb,
  type CompanySummary,
  completeOnboarding,
  createCompany,
  listCompanies,
  NotFoundError,
  renameCompany,
} from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { companyCreateBody, companyRenameBody, parse } from "../schemas.ts";
import { ACTOR } from "../scope.ts";

async function summary(db: BooksDb, id: string): Promise<CompanySummary> {
  const company = (await listCompanies(db)).find((c) => c.id === id);
  if (!company) throw new NotFoundError(`Company ${id} not found`);
  return company;
}

/** The business list, creating a business (with the starter chart), renaming one and finishing onboarding. */
export function companyRoutes(db: BooksDb): Router {
  const router = Router();
  router.get("/", async (_req, res) => sendJson(res, await listCompanies(db)));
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
