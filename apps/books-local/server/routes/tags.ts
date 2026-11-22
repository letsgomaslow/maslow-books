import { type BooksDb, listTags } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { companyOf } from "../scope.ts";

/** Tag groups and their tags, read-only. */
export function tagRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/tags", async (_req, res) => sendJson(res, await listTags(db, companyOf(res).id)));
  return router;
}
