import { type BooksDb, detectCleanupTasks, listTasks, localToday, setTaskStatus } from "@maslow/books-core";
import { Router } from "express";
import { sendJson } from "../json.ts";
import { parse, refreshBody, taskListQuery, taskPatchBody } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export function taskRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/tasks", async (req, res) => {
    sendJson(res, await listTasks(db, companyOf(res).id, parse(taskListQuery, req.query)));
  });
  router.post("/tasks/refresh", async (req, res) => {
    const { asOf } = parse(refreshBody, req.body);
    sendJson(res, await detectCleanupTasks(db, companyOf(res).id, { asOf: asOf ?? localToday() }));
  });
  router.patch("/tasks/:id", async (req, res) => {
    const { status } = parse(taskPatchBody, req.body);
    await setTaskStatus(db, companyOf(res).id, req.params.id, status, ACTOR);
    sendJson(res, { id: req.params.id, status });
  });
  return router;
}
