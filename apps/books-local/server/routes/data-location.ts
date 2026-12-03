import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { parse } from "../schemas.ts";
import { access } from "../scope.ts";

const run = promisify(execFile);

/** Shows `path` in Finder. No shell: the path is one argument, never text a shell reads. */
export const revealInFinder = async (path: string): Promise<void> => {
  await run("open", ["-R", path]);
};

export interface DataLocationDeps {
  /** The PGlite folder (`books.db`), as `main.ts` resolved it; absent on a server with no folder (in-memory tests). */
  dataDir?: string;
  /** The file store's folder (statements and receipts). */
  filesDir: string;
  /** Shows a path in Finder; absent means this server can't (the route says so, and runs nothing). */
  reveal?: (path: string) => Promise<void>;
}

/** The only two things the client may name: it never sends a path. */
const revealBody = z.object({ which: z.enum(["booksFile", "receiptsFolder"]) }).strict();

/** Where the books and the receipts really live (`GET /api/data-location`), and "Show in Finder" for each. */
export function dataLocationRoutes(deps: DataLocationDeps): Router {
  const router = Router();
  const paths = () => {
    if (deps.dataDir === undefined) throw new ApiError(404, "NOT_AVAILABLE", "This server keeps its books in memory.");
    return { booksFile: resolve(deps.dataDir), receiptsFolder: resolve(deps.filesDir) };
  };
  router.get("/", access("localOnly"), (_req, res) => {
    sendJson(res, paths());
  });
  router.post("/reveal", access("localOnly"), async (req, res) => {
    const { which } = parse(revealBody, req.body);
    const path = paths()[which];
    if (!deps.reveal) throw new ApiError(501, "NOT_AVAILABLE", "This server can't open Finder.");
    try {
      await deps.reveal(path);
    } catch {
      throw new ApiError(500, "REVEAL_FAILED", "Could not show that in Finder.");
    }
    res.status(204).end();
  });
  return router;
}
