import {
  type AiRegistry,
  applySuggestedCategory,
  attachReceipt,
  type BooksDb,
  detachReceipt,
  dismissReceipt,
  extractReceipt,
  type FileStore,
  getReceipt,
  listReceipts,
  RECEIPT_MEDIA_TYPES,
  updateReceipt,
  uploadReceipt,
} from "@maslow/books-core";
import { type Request, type Response, Router } from "express";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { parse, receiptAttachBody, receiptFieldsBody, receiptListQuery } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";
import { rawUpload, sniffMediaType, uploadedBytes, uploadFileName } from "../upload.ts";

export interface ReceiptDeps {
  store: FileStore;
  /** Reads a receipt only when the owner turned a receipt provider on (ruling P17). */
  registry: AiRegistry;
}

/** The file as uploaded: an image or a PDF by its bytes (anything else is 415), and its cleaned-up name. */
function receiptFile(req: Request) {
  const bytes = uploadedBytes(req);
  const mediaType = sniffMediaType(bytes);
  if (!(RECEIPT_MEDIA_TYPES as readonly string[]).includes(mediaType)) {
    throw new ApiError(415, "UNSUPPORTED_FILE", "Receipts are images (PNG, JPEG, WebP, GIF) or PDFs");
  }
  return { bytes, mediaType, fileName: uploadFileName(req, mediaType) };
}

const target = (req: Request, res: Response) => ({ c: companyOf(res).id, id: String(req.params.id) });

/** Receipts: upload (read and matched), the inbox, the owner's figures, attach and detach, category, dismiss. */
export function receiptRoutes(db: BooksDb, deps: ReceiptDeps): Router {
  const router = Router({ mergeParams: true });
  router.post("/receipts", rawUpload(), async (req, res) => {
    const file = receiptFile(req);
    const view = await uploadReceipt(db, deps.store, deps.registry, companyOf(res).id, file, ACTOR);
    sendJson(res, view, view.duplicate ? 200 : 201);
  });
  router.get("/receipts", async (req, res) => {
    sendJson(res, await listReceipts(db, companyOf(res).id, parse(receiptListQuery, req.query)));
  });
  router.get("/receipts/:id", async (req, res) => {
    const { c, id } = target(req, res);
    sendJson(res, await getReceipt(db, c, id));
  });
  router.put("/receipts/:id", async (req, res) => {
    const { c, id } = target(req, res);
    sendJson(res, await updateReceipt(db, c, id, parse(receiptFieldsBody, req.body), ACTOR));
  });
  router.post("/receipts/:id/extract", async (req, res) => {
    const { c, id } = target(req, res);
    sendJson(res, await extractReceipt(db, deps.store, deps.registry, c, id, ACTOR));
  });
  router.post("/receipts/:id/attach", async (req, res) => {
    const { c, id } = target(req, res);
    const { entryId } = parse(receiptAttachBody, req.body);
    sendJson(res, await attachReceipt(db, c, id, entryId, ACTOR));
  });
  const simple = { detach: detachReceipt, "apply-category": applySuggestedCategory, dismiss: dismissReceipt };
  for (const [path, run] of Object.entries(simple)) {
    router.post(`/receipts/:id/${path}`, async (req, res) => {
      const { c, id } = target(req, res);
      sendJson(res, await run(db, c, id, ACTOR));
    });
  }
  return router;
}
