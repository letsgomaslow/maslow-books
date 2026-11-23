import type { PdfPage } from "./extract.ts";

/**
 * A scan, or anything else with no text to read: fewer than 20 characters of text on every page (ruling D-4). Images
 * are not counted: counting them meant a second parser of the untrusted file, or pdf.js decoding them.
 */
export function isImageOnly(pages: readonly PdfPage[]): boolean {
  const chars = (p: PdfPage): number => p.items.reduce((n, i) => n + i.str.replace(/\s/g, "").length, 0);
  return pages.length > 0 && pages.every((p) => chars(p) < 20);
}
