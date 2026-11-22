import { type BooksDb, listCompanies } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";

export function companyRoutes(db: BooksDb): Router {
  const router = Router();
  router.get("/", async (_req, res) => sendJson(res, await listCompanies(db)));
  return router;
}
