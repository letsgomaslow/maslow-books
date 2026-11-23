import type { PdfPage } from "./extract.ts";

/** A scan: fewer than 20 characters of text on every page, and at least one image painted. */
export function isImageOnly(pages: readonly PdfPage[]): boolean {
  const chars = (p: PdfPage): number => p.items.reduce((n, i) => n + i.str.replace(/\s/g, "").length, 0);
  return pages.every((p) => chars(p) < 20) && pages.some((p) => p.imageOps > 0);
}
