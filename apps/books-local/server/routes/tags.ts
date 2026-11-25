import {
  type BooksDb,
  createTag,
  createTagGroup,
  deleteTag,
  deleteTagGroup,
  listTags,
  renameTagGroup,
  setEntryTags,
  updateTag,
} from "@maslow/books-core";
import { Router } from "express";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { entryTagsBody, parse, tagCreateBody, tagGroupBody, tagPatchBody } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/**
 * The most distinct entries one `POST /entries/tags` may name: well above the owner's ~1.3k entries (a "select all").
 * books-core writes the `line_tags` rows in chunks, so the lines × tags they come to never meet Postgres's parameter
 * limit; the entry ids themselves (5,000 parameters) stay far under it.
 */
export const MAX_TAG_ENTRIES = 5000;

/** Tag groups: create, rename and delete (an empty group only). */
function tagGroupRoutes(db: BooksDb, router: Router): void {
  router.post("/tag-groups", async (req, res) => {
    const input = parse(tagGroupBody, req.body);
    sendJson(res, await createTagGroup(db, companyOf(res).id, input, ACTOR), 201);
  });
  router.patch("/tag-groups/:groupId", async (req, res) => {
    const { name } = parse(tagGroupBody, req.body);
    await renameTagGroup(db, companyOf(res).id, req.params.groupId, name, ACTOR);
    res.status(204).end();
  });
  router.delete("/tag-groups/:groupId", async (req, res) => {
    await deleteTagGroup(db, companyOf(res).id, req.params.groupId, ACTOR);
    res.status(204).end();
  });
}

/** Tags: create, rename / move / enable / disable, and delete (an unused tag only). */
function tagItemRoutes(db: BooksDb, router: Router): void {
  router.post("/tags", async (req, res) => {
    const input = parse(tagCreateBody, req.body);
    sendJson(res, await createTag(db, companyOf(res).id, input, ACTOR), 201);
  });
  router.patch("/tags/:tagId", async (req, res) => {
    const patch = parse(tagPatchBody, req.body);
    await updateTag(db, companyOf(res).id, req.params.tagId, patch, ACTOR);
    res.status(204).end();
  });
  router.delete("/tags/:tagId", async (req, res) => {
    await deleteTag(db, companyOf(res).id, req.params.tagId, ACTOR);
    res.status(204).end();
  });
}

/**
 * Tag groups and their tags (with how many entries use each), the writes that manage them, and tagging transactions.
 * Tags are labels: `POST /entries/tags` is allowed on closed-period entries, whose categories stay locked.
 */
export function tagRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/tags", async (_req, res) => sendJson(res, await listTags(db, companyOf(res).id)));
  tagGroupRoutes(db, router);
  tagItemRoutes(db, router);
  router.post("/entries/tags", async (req, res) => {
    const input = parse(entryTagsBody, req.body);
    if (new Set(input.entryIds).size > MAX_TAG_ENTRIES) {
      throw new ApiError(400, "TOO_MANY_ENTRIES", "Tag at most 5,000 transactions at a time.");
    }
    sendJson(res, await setEntryTags(db, companyOf(res).id, input, ACTOR));
  });
  return router;
}
