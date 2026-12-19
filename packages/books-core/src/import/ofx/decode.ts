import { hasUtf8Bom, latin1View, SNIFF_BYTES } from "./sniff.ts";

export interface OfxHeader {
  version: string | null;
  charset: string | null;
  encoding: string | null;
}

/** Said when the file holds no `<OFX>` element, so there is no statement to read. */
export const NO_STATEMENT_MESSAGE = "This file has no statement in it. Download it again from your bank.";

/** The 1.x header's field names. Known names let a header with no separators at all (`OFXHEADER:100DATA:…`) split. */
const HEADER_KEYS = "OFXHEADER|DATA|VERSION|SECURITY|ENCODING|CHARSET|COMPRESSION|OLDFILEUID|NEWFILEUID";
const HEADER_FIELD = new RegExp(`(${HEADER_KEYS})\\s*:\\s*([^\\s<]*?)(?=\\s|<|$|(?:${HEADER_KEYS})\\s*:)`, "gi");

/** The 1.x `KEY:VALUE` header, which runs up to the first `<`. */
function sgmlHeader(prolog: string): OfxHeader {
  const fields = new Map<string, string>();
  for (const [, key, value] of prolog.matchAll(HEADER_FIELD)) {
    if (key && value !== undefined) fields.set(key.toUpperCase(), value);
  }
  const field = (key: string): string | null => {
    const value = fields.get(key);
    return value === undefined || value === "" ? null : value;
  };
  return { version: field("VERSION"), charset: field("CHARSET"), encoding: field("ENCODING") };
}

/** One attribute of a `<?name …?>` declaration, or null. */
function piAttribute(text: string, pi: string, attribute: string): string | null {
  const declaration = new RegExp(`<\\?${pi}\\b([^>]*)\\?>`, "i").exec(text)?.[1];
  if (declaration === undefined) return null;
  const value = new RegExp(`\\b${attribute}\\s*=\\s*["']([^"']*)["']`, "i").exec(declaration)?.[1];
  return value === undefined || value === "" ? null : value.trim();
}

/** The header as declared: 2.x from `<?OFX …?>` and `<?xml …?>`, else 1.x `KEY:VALUE` lines (none if headerless). */
function readHeader(view: string): OfxHeader {
  const text = view.trimStart();
  if (text.startsWith("<?")) {
    const ofxAt = text.search(/<OFX\s*>/i);
    const prolog = ofxAt === -1 ? text : text.slice(0, ofxAt);
    return {
      version: piAttribute(prolog, "OFX", "VERSION"),
      charset: null,
      encoding: piAttribute(prolog, "xml", "encoding"),
    };
  }
  const end = text.indexOf("<");
  return sgmlHeader(end === -1 ? text : text.slice(0, end));
}

type Codec = "windows-1252" | "iso-8859-1" | "utf-8";

/** The codec the header asks for: `1252` (or no charset with `USASCII`), `ISO-8859-1`, else UTF-8. */
function declaredCodec(header: OfxHeader): Codec {
  // 1.x declares CHARSET; 2.x has only the XML encoding.
  const declared = (header.charset ?? header.encoding ?? "").trim();
  if (/^(?:1252|windows-1252|cp1252)$/i.test(declared)) return "windows-1252";
  if (/^(?:iso-?8859-1|latin-?1)$/i.test(declared)) return "iso-8859-1";
  if (header.charset === null && /^us-?ascii$/i.test(header.encoding ?? "")) return "windows-1252";
  return "utf-8";
}

/** Strict UTF-8, or null when the bytes are not valid UTF-8. */
function strictUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The text. A declared single-byte charset yields to clean UTF-8 (some banks declare 1252 but send UTF-8). */
function decodeBytes(bytes: Uint8Array, codec: Codec): string {
  if (codec !== "utf-8") {
    const utf8 = bytes.some((b) => b >= 0x80) ? strictUtf8(bytes) : null;
    return utf8 ?? new TextDecoder(codec).decode(bytes);
  }
  return strictUtf8(bytes) ?? new TextDecoder("windows-1252").decode(bytes);
}

/** The header (1.x `KEY:VALUE` lines, or 2.x `<?OFX ...?>` attributes) and the body as a string from `<OFX>` on. */
export function decodeOfx(bytes: Uint8Array): { header: OfxHeader; body: string } | { error: string } {
  const bom = hasUtf8Bom(bytes);
  const content = bom ? bytes.subarray(3) : bytes;
  const header = readHeader(latin1View(content.subarray(0, SNIFF_BYTES)));
  const text = decodeBytes(content, bom ? "utf-8" : declaredCodec(header)).replace(/\r\n?/g, "\n");
  const start = text.search(/<OFX\s*>/i);
  if (start === -1) return { error: NO_STATEMENT_MESSAGE };
  return { header, body: text.slice(start) };
}
