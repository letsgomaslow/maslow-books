import { PDFDict, PDFDocument, PDFName, PDFStream } from "pdf-lib";
import type { PdfPage } from "./extract.ts";

/** A scan: fewer than 20 characters of text on every page, and at least one image on a page. */
export function isImageOnly(pages: readonly PdfPage[]): boolean {
  const chars = (p: PdfPage): number => p.items.reduce((n, i) => n + i.str.replace(/\s/g, "").length, 0);
  return pages.every((p) => chars(p) < 20) && pages.some((p) => p.imageOps > 0);
}

const XOBJECT = PDFName.of("XObject");
const SUBTYPE = PDFName.of("Subtype");
const IMAGE = PDFName.of("Image");
const FORM = PDFName.of("Form");
const RESOURCES = PDFName.of("Resources");

/** Image XObjects in a resource dictionary, following Form XObjects `depth` levels down. */
function imagesIn(resources: PDFDict | undefined, depth: number): number {
  const xobjects = resources?.lookupMaybe(XOBJECT, PDFDict);
  if (!xobjects) return 0;
  let n = 0;
  for (const [name] of xobjects.entries()) {
    const object = xobjects.lookupMaybe(name, PDFStream);
    const subtype = object?.dict.lookupMaybe(SUBTYPE, PDFName);
    if (subtype === IMAGE) n++;
    else if (object && subtype === FORM && depth > 0)
      n += imagesIn(object.dict.lookupMaybe(RESOURCES, PDFDict), depth - 1);
  }
  return n;
}

/**
 * Each page's image count, read from its resources with pdf-lib: the image streams stay compressed, so nothing is
 * decoded however many or large they are. Pages pdf-lib can't read count as 0.
 */
export async function countPageImages(bytes: Uint8Array): Promise<number[]> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.getPages().map((page) => imagesIn(page.node.Resources(), 1));
  } catch {
    return [];
  }
}
