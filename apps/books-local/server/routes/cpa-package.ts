import { type BooksDb, buildCpaPackage, type FileStore } from "@maslow/books-core";
import { Router } from "express";
import { refuseTaxIds } from "../errors.ts";
import { cpaPackageQuery, parse } from "../schemas.ts";
import { actorOf, companyOf, requireRole } from "../scope.ts";

/**
 * The CPA package: one zip of the year's reports, tax summary, ledger, 1099 contractors, corrections and (by default)
 * receipts. Tax IDs are always masked, so asking to include them is refused. Reads the books only: the mirror and the
 * Demo have one too. Audited `cpa_package.download`.
 */
export function cpaPackageRoutes(db: BooksDb, store: FileStore): Router {
  const router = Router({ mergeParams: true });
  router.get("/cpa-package", requireRole("viewer"), async (req, res) => {
    refuseTaxIds(req);
    const { year, includeReceipts } = parse(cpaPackageQuery, req.query);
    const opts = { taxYear: year, includeReceipts };
    const { fileName, bytes } = await buildCpaPackage(db, store, companyOf(res).id, opts, actorOf(res));
    res.set({
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    });
    res.status(200).send(Buffer.from(bytes));
  });
  return router;
}
