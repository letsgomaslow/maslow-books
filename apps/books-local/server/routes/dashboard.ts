import { type BooksDb, dashboardMetrics } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { dashboardQuery, parse } from "../schemas.ts";
import { companyOf } from "../scope.ts";

export function dashboardRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/dashboard", async (req, res) => {
    const { from, to, compare } = parse(dashboardQuery, req.query);
    sendJson(res, await dashboardMetrics(db, companyOf(res).id, { from, to }, undefined, { compare }));
  });
  return router;
}
