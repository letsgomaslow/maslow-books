import type { FileStore } from "@maslow/books-core";
import { Router } from "express";
import { companyOf, requireRole } from "../scope.ts";

/** An ASCII stand-in for the name (the `filename*` parameter carries the real one). */
const asciiName = (name: string): string => name.replace(/[^\x20-\x7e]|["\\]/g, "_");

/**
 * `GET /files/:fileId`: a stored original (a statement or receipt) with its media type, shown inline. Only the
 * company's own files (another company's id is 404); `nosniff` keeps the browser to the stored type.
 */
export function fileRoutes(store: FileStore): Router {
  const router = Router({ mergeParams: true });
  router.get("/files/:fileId", requireRole("viewer"), async (req, res) => {
    const { bytes, file } = await store.read(companyOf(res).id, String(req.params.fileId));
    res.set({
      "Content-Type": file.mediaType,
      "Content-Disposition": `inline; filename="${asciiName(file.fileName)}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    res.status(200).end(Buffer.from(bytes));
  });
  return router;
}
