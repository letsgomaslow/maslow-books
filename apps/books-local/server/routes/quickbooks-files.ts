import { type BooksDb, buildQuickBooksZip } from "@maslow/books-core";
import { Router } from "express";
import { refuseTaxIds } from "../errors.ts";
import { parse, quickBooksFilesQuery } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

/**
 * Files for QuickBooks: one zip of the range's entries as a QuickBooks Desktop IIF file and QuickBooks Online CSVs,
 * with a README. Tax IDs are never in it, so asking to include them is refused. Reads the books only: the mirror and
 * the Demo have it too. Audited `quickbooks_files.download` (R13).
 */
export function quickBooksFilesRoutes(db: BooksDb): Router {
  const router = Router({ mergeParams: true });
  router.get("/quickbooks-files", async (req, res) => {
    refuseTaxIds(req);
    const range = parse(quickBooksFilesQuery, req.query);
    const { fileName, bytes } = await buildQuickBooksZip(db, companyOf(res).id, range, ACTOR);
    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    });
    res.status(200).send(Buffer.from(bytes));
  });
  return router;
}
