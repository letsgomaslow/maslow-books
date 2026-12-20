import {
  type AiRegistry,
  acknowledgeSkipped,
  addRow,
  aiSuggester,
  applyMapping,
  type BooksDb,
  categorizeGroup,
  categorizeWaitingRows,
  csvExtractor,
  csvPreviewForBatch,
  discardBatch,
  dismissHeldRow,
  type Extract,
  editRow,
  type FileStore,
  getBatchReview,
  listImportBatches,
  localPdfExtract,
  localToday,
  ofxExtractor,
  postBatch,
  postHeldRowAsCorrection,
  reextractWithAi,
  setBalances,
  setTransfer,
  stageStatement,
  undoBatch,
} from "@maslow/books-core";
import { type Request, type Response, Router } from "express";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import {
  balancesBody,
  groupCategorizeBody,
  heldCorrectionBody,
  importHistoryQuery,
  importUploadQuery,
  mappingBody,
  parse,
  rowAddBody,
  rowPatchBody,
  transferBody,
} from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";
import { rawUpload, type SniffedType, sniffMediaType, uploadedBytes, uploadFileName } from "../upload.ts";

export interface ImportDeps {
  /** Where uploaded statements are kept (`BOOKS_FILES_DIR`). */
  store: FileStore;
  /** The server's AI providers: the review names the one it can offer, and "Read with" and suggestions use it. */
  registry: AiRegistry;
}

/** The company and batch a batch route acts on. */
const target = (req: Request, res: Response) => ({ c: companyOf(res).id, batchId: String(req.params.batchId) });

/** The kinds of statement file the import reads, by their sniffed type. */
type StatementType = "application/pdf" | "text/csv" | "application/x-ofx";

const isStatementType = (t: SniffedType): t is StatementType =>
  t === "application/pdf" || t === "text/csv" || t === "application/x-ofx";

const BANK_FILE_NAME = /\.(qbo|qfx|ofx)$/i;

/**
 * The file as uploaded: a PDF, a CSV or a bank's QuickBooks/Quicken (OFX) file by its bytes, and its cleaned-up name.
 * A web page, an image or anything else is 415; so is text that isn't a bank's file but is named like one (R2).
 */
function statementFile(req: Request) {
  const bytes = uploadedBytes(req);
  const mediaType = sniffMediaType(bytes);
  if (mediaType === "text/html") {
    throw new ApiError(
      415,
      "UNSUPPORTED_FILE",
      "This is a web page, not your bank's file. Download it again from your bank.",
    );
  }
  if (!isStatementType(mediaType)) {
    throw new ApiError(
      415,
      "UNSUPPORTED_FILE",
      "Statements are brought in from your bank's QuickBooks or Quicken file (.qbo, .qfx, .ofx), a CSV or a PDF",
    );
  }
  const fileName = uploadFileName(req, mediaType);
  if (mediaType === "text/csv" && BANK_FILE_NAME.test(fileName)) {
    throw new ApiError(
      415,
      "UNSUPPORTED_FILE",
      "This file is named like your bank's QuickBooks file but isn't one. Download it again, or choose the CSV.",
    );
  }
  if (mediaType === "text/csv" && /\.pdf$/i.test(fileName)) {
    throw new ApiError(415, "UNSUPPORTED_FILE", "This file is named .pdf but isn't a PDF");
  }
  return { bytes, mediaType, fileName };
}

/** The reader for a statement file's type. The extractors write nothing; staging records what they return (R6). */
function statementReader(db: BooksDb, companyId: string, sourceAccountId: string, mediaType: StatementType): Extract {
  switch (mediaType) {
    case "application/pdf":
      return localPdfExtract;
    case "application/x-ofx":
      return ofxExtractor(db, companyId, sourceAccountId);
    case "text/csv":
      return csvExtractor(db, companyId, sourceAccountId);
    default: {
      const never: never = mediaType;
      throw new Error(`Unknown statement type ${String(never)}`);
    }
  }
}

function uploadRoutes(router: Router, db: BooksDb, deps: ImportDeps): void {
  router.post("/imports", rawUpload(), async (req, res) => {
    const file = statementFile(req);
    const { sourceAccountId, kind } = parse(importUploadQuery, req.query);
    const c = companyOf(res).id;
    const extract = statementReader(db, c, sourceAccountId, file.mediaType);
    const input = { sourceAccountId, statementKind: kind, ...file };
    const staged = await stageStatement(db, deps.store, c, input, extract, ACTOR);
    sendJson(res, staged, staged.sameFile ? 200 : 201);
  });
  router.get("/imports", async (req, res) => {
    sendJson(res, await listImportBatches(db, companyOf(res).id, parse(importHistoryQuery, req.query)));
  });
}

function reviewRoutes(router: Router, db: BooksDb, deps: ImportDeps): void {
  router.get("/imports/:batchId", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await getBatchReview(db, c, batchId, { ai: deps.registry }));
  });
  router.get("/imports/:batchId/csv-preview", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await csvPreviewForBatch(db, deps.store, c, batchId));
  });
  router.put("/imports/:batchId/mapping", async (req, res) => {
    const { c, batchId } = target(req, res);
    const { mapping, saveProfile } = parse(mappingBody, req.body);
    sendJson(res, await applyMapping(db, deps.store, c, batchId, mapping, { saveProfile }, ACTOR));
  });
  router.put("/imports/:batchId/balances", async (req, res) => {
    const { c, batchId } = target(req, res);
    await setBalances(db, c, batchId, parse(balancesBody, req.body), ACTOR);
    res.status(204).end();
  });
  router.post("/imports/:batchId/acknowledge", async (req, res) => {
    const { c, batchId } = target(req, res);
    await acknowledgeSkipped(db, c, batchId, ACTOR);
    res.status(204).end();
  });
}

function rowRoutes(router: Router, db: BooksDb): void {
  router.patch("/imports/:batchId/rows/:rowId", async (req, res) => {
    const { c, batchId } = target(req, res);
    await editRow(db, c, batchId, String(req.params.rowId), parse(rowPatchBody, req.body), ACTOR);
    res.status(204).end();
  });
  router.post("/imports/:batchId/rows", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await addRow(db, c, batchId, parse(rowAddBody, req.body), ACTOR), 201);
  });
  router.put("/imports/:batchId/rows/:rowId/transfer", async (req, res) => {
    const { c, batchId } = target(req, res);
    await setTransfer(db, c, batchId, String(req.params.rowId), parse(transferBody, req.body), ACTOR);
    res.status(204).end();
  });
  router.post("/imports/:batchId/groups", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await categorizeGroup(db, c, batchId, parse(groupCategorizeBody, req.body), ACTOR));
  });
  router.post("/imports/:batchId/held/:rowId/dismiss", async (req, res) => {
    const { c, batchId } = target(req, res);
    await dismissHeldRow(db, c, batchId, String(req.params.rowId), ACTOR);
    res.status(204).end();
  });
  router.post("/imports/:batchId/held/:rowId/correction", async (req, res) => {
    const { c, batchId } = target(req, res);
    const input = parse(heldCorrectionBody, req.body);
    sendJson(res, await postHeldRowAsCorrection(db, c, batchId, String(req.params.rowId), input, ACTOR), 201);
  });
}

/** The AI routes run only when the user clicks for them (ruling P17): nothing else here contacts a provider. */
function aiRoutes(router: Router, db: BooksDb, deps: ImportDeps): void {
  router.post("/imports/:batchId/read-with-ai", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await reextractWithAi(db, deps.store, deps.registry, c, batchId, ACTOR));
  });
  router.post("/imports/:batchId/suggest-categories", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await aiSuggester(db, deps.registry, c, batchId));
  });
}

function lifecycleRoutes(router: Router, db: BooksDb, deps: ImportDeps): void {
  router.post("/imports/:batchId/post", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await postBatch(db, c, batchId, ACTOR));
  });
  // "Categorize for you" on demand, as Mercury's sync runs it: the review calls it right after adding a file (so adding
  // never waits on AI), and Questions' "Suggest categories" for rows waiting from earlier files.
  router.post("/categorize-waiting", async (_req, res) => {
    sendJson(res, await categorizeWaitingRows(db, deps.registry, companyOf(res).id, { today: localToday() }, ACTOR));
  });
  router.post("/imports/:batchId/discard", async (req, res) => {
    const { c, batchId } = target(req, res);
    await discardBatch(db, c, batchId, ACTOR);
    res.status(204).end();
  });
  router.post("/imports/:batchId/undo", async (req, res) => {
    const { c, batchId } = target(req, res);
    sendJson(res, await undoBatch(db, c, batchId, ACTOR));
  });
}

/** Statement imports: upload, history, the review and its edits, AI reading and suggestions, post, discard, undo. */
export function importRoutes(db: BooksDb, deps: ImportDeps): Router {
  const router = Router({ mergeParams: true });
  uploadRoutes(router, db, deps);
  reviewRoutes(router, db, deps);
  rowRoutes(router, db);
  aiRoutes(router, db, deps);
  lifecycleRoutes(router, db, deps);
  return router;
}
