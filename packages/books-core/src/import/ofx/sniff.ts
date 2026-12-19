/** What a file's first bytes say it is: a bank's OFX 1.x (SGML) or 2.x (XML) file, a web page, or neither. */
export type TextSniff = "ofx1" | "ofx2" | "html" | null;

/** How far into the file the sniff looks. */
export const SNIFF_BYTES = 4096;

/** The bytes as text, one character per byte (latin-1), so the view never fails to decode. */
export function latin1View(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i] ?? 0);
  return text;
}

/** True when the bytes start with a UTF-8 byte-order mark. */
export const hasUtf8Bom = (bytes: Uint8Array): boolean => bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

/** An XML declaration (and any other `<?…?>` lines) followed directly by `<OFX>`. */
const XML_THEN_OFX = /^<\?xml[^>]*\?>\s*(?:<\?[^>]*\?>\s*)*<OFX\s*>/i;
const PAGE_START = /^<!DOCTYPE\s+html|^<html/i;
const OFX_MARKER = /OFXHEADER|<\?OFX|<OFX\s*>/i;
const PAGE_TAG = /<html|<head|<body/i;

/** Looks at the first 4 KB only. Strips a UTF-8 BOM, blank lines and leading whitespace first. */
export function sniffStatementText(bytes: Uint8Array): TextSniff {
  const start = hasUtf8Bom(bytes) ? 3 : 0;
  const text = latin1View(bytes.subarray(start, start + SNIFF_BYTES)).trimStart();
  if (/^OFXHEADER\s*:/i.test(text)) return "ofx1";
  if (/^<\?OFX/i.test(text)) return "ofx2";
  const isXml = /^<\?xml/i.test(text);
  if (isXml && /<\?OFX/i.test(text)) return "ofx2";
  if (PAGE_START.test(text) || (isXml && /<html/i.test(text))) return "html";
  if (XML_THEN_OFX.test(text)) return "ofx2";
  if (/^<OFX\s*>/i.test(text)) return "ofx1";
  if (text.startsWith("<") && !OFX_MARKER.test(text) && PAGE_TAG.test(text)) return "html";
  return null;
}
