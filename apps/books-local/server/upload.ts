import { sniffStatementText } from "@maslow/books-core";
import express, { type Request, type RequestHandler } from "express";
import { ApiError } from "./errors.ts";

/** The request types an upload route reads as raw bytes; the real type is then sniffed from the bytes. */
const UPLOAD_TYPES = [
  "text/csv",
  "text/plain",
  "application/pdf",
  "application/x-ofx",
  "application/vnd.intu.qbo",
  "application/vnd.intu.qfx",
  "application/vnd.ms-excel",
  "application/octet-stream",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
];

const isTooLarge = (e: unknown): boolean =>
  typeof e === "object" && e !== null && "type" in e && e.type === "entity.too.large";

/**
 * The body as bytes (`req.body` a Buffer), up to `maxBytes`: larger is 413 `FILE_TOO_LARGE`. Only this route's
 * bodies are read raw; the app's JSON parser leaves these types alone.
 */
export function rawUpload(maxBytes = 20 * 1024 * 1024): RequestHandler {
  const parse = express.raw({ type: UPLOAD_TYPES, limit: maxBytes });
  return (req, res, next) => {
    parse(req, res, (e?: unknown) => {
      if (isTooLarge(e)) {
        const mb = Math.round(maxBytes / (1024 * 1024));
        return next(new ApiError(413, "FILE_TOO_LARGE", `The file is larger than ${mb} MB`));
      }
      next(e);
    });
  };
}

export type SniffedType =
  | "application/pdf"
  | "image/png"
  | "image/jpeg"
  | "image/gif"
  | "image/webp"
  | "application/x-ofx"
  | "text/html"
  | "text/csv"
  | "application/octet-stream";

const startsWith = (bytes: Uint8Array, sig: readonly number[], at = 0): boolean =>
  sig.every((b, i) => bytes[at + i] === b);

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** A UTF-16 byte-order mark: text whose ASCII characters each carry a NUL byte (books-core decodes it). */
const utf16Bom = (bytes: Uint8Array): boolean => startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff]);

/** A NUL in the first 8 KB means binary (a spreadsheet, an archive …), unless a UTF-16 byte-order mark says text. */
const looksBinary = (bytes: Uint8Array): boolean => !utf16Bom(bytes) && bytes.subarray(0, 8192).includes(0);

/**
 * The file's type by its first bytes (never the name or the request's Content-Type): PDF, an image, a bank's OFX
 * file, a web page, or text.
 */
export function sniffMediaType(bytes: Uint8Array): SniffedType {
  if (startsWith(bytes, ascii("%PDF-"))) return "application/pdf";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"))) return "image/gif";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  const text = sniffStatementText(bytes);
  if (text === "ofx1" || text === "ofx2") return "application/x-ofx";
  if (text === "html") return "text/html";
  return looksBinary(bytes) ? "application/octet-stream" : "text/csv";
}

const MAX_NAME = 200;
const EXTENSIONS: Record<SniffedType, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "application/x-ofx": "ofx",
  "text/html": "html",
  "text/csv": "csv",
  "application/octet-stream": "bin",
};

function decodeName(header: string): string {
  try {
    return decodeURIComponent(header);
  } catch {
    throw new ApiError(400, "VALIDATION_ERROR", "X-File-Name must be URI-encoded");
  }
}

/** Keeps the stem's start and the extension when a name is longer than 200 characters. */
function shorten(name: string): string {
  if (name.length <= MAX_NAME) return name;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 && name.length - dot <= 10 ? name.slice(dot) : "";
  return name.slice(0, MAX_NAME - ext.length) + ext;
}

/**
 * The uploaded file's name from `X-File-Name` (URI-encoded): only its last path part, without control characters,
 * at most 200 characters; `statement.<ext>` when there is none.
 */
export function uploadFileName(req: Request, type: SniffedType): string {
  const header = req.get("x-file-name") ?? "";
  const decoded = decodeName(header);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is stripped.
  const last = (decoded.split(/[/\\]/).pop() ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const name = last === "" || last === "." || last === ".." ? `statement.${EXTENSIONS[type]}` : last;
  return shorten(name);
}

/** The uploaded bytes (415 `UNSUPPORTED_FILE` when the body wasn't a file this route reads). */
export function uploadedBytes(req: Request): Uint8Array {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    throw new ApiError(415, "UNSUPPORTED_FILE", "Send the file itself");
  }
  return new Uint8Array(req.body.buffer, req.body.byteOffset, req.body.length);
}
