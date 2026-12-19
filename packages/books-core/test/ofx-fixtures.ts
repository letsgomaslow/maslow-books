/**
 * String builders for bank-file (OFX) quirk cases. Every value is made up: account ids look like `000012345678`,
 * routing numbers are `999999999`, and no name belongs to a real person or bank (ruling R12).
 *
 * Builders return strings with `\n` line ends; `crlf`/`cr` change the line ends, `latin1Bytes`/`utf8Bytes` turn a
 * string into bytes (`latin1Bytes` keeps `\xE9`-style escapes as single bytes), and `withBom` adds a UTF-8 BOM.
 */

/** A small made-up checking statement body, SGML style (leaves left unclosed). */
export function sgmlBankBody(memo = "Old Mill Hardware"): string {
  return [
    "<OFX>",
    "<SIGNONMSGSRSV1><SONRS>",
    "<STATUS><CODE>0<SEVERITY>INFO</STATUS>",
    "<DTSERVER>20260201120000[0:GMT]",
    "<LANGUAGE>ENG",
    "</SONRS></SIGNONMSGSRSV1>",
    "<BANKMSGSRSV1><STMTTRNRS>",
    "<TRNUID>1",
    "<STATUS><CODE>0<SEVERITY>INFO</STATUS>",
    "<STMTRS>",
    "<CURDEF>USD",
    "<BANKACCTFROM><BANKID>999999999<ACCTID>000012345678<ACCTTYPE>CHECKING</BANKACCTFROM>",
    "<BANKTRANLIST>",
    "<DTSTART>20260101",
    "<DTEND>20260201",
    "<STMTTRN>",
    "<TRNTYPE>DEBIT",
    "<DTPOSTED>20260105",
    "<TRNAMT>-42.17",
    "<FITID>202601050001",
    "<NAME>Purchase",
    `<MEMO>${memo}`,
    "</STMTTRN>",
    "</BANKTRANLIST>",
    "<LEDGERBAL><BALAMT>1957.83<DTASOF>20260131</LEDGERBAL>",
    "</STMTRS>",
    "</STMTTRNRS></BANKMSGSRSV1>",
    "</OFX>",
  ].join("\n");
}

/** The SGML checking statement with its one `<STMTTRN>` replaced by the given raw transactions. */
export function sgmlTransactionBody(transactions: string[]): string {
  return sgmlBankBody().replace(/<STMTTRN>[\s\S]*<\/STMTTRN>/, transactions.join("\n"));
}

/** The same statement as XML (every element closed). */
export function xmlBankBody(memo = "Old Mill Hardware"): string {
  return [
    "<OFX>",
    "<SIGNONMSGSRSV1><SONRS>",
    "<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>",
    "<DTSERVER>20260201120000[0:GMT]</DTSERVER>",
    "<LANGUAGE>ENG</LANGUAGE>",
    "</SONRS></SIGNONMSGSRSV1>",
    "<BANKMSGSRSV1><STMTTRNRS>",
    "<TRNUID>1</TRNUID>",
    "<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>",
    "<STMTRS>",
    "<CURDEF>USD</CURDEF>",
    "<BANKACCTFROM><BANKID>999999999</BANKID><ACCTID>000012345678</ACCTID><ACCTTYPE>CHECKING</ACCTTYPE></BANKACCTFROM>",
    "<BANKTRANLIST>",
    "<DTSTART>20260101</DTSTART>",
    "<DTEND>20260201</DTEND>",
    "<STMTTRN>",
    "<TRNTYPE>DEBIT</TRNTYPE>",
    "<DTPOSTED>20260105</DTPOSTED>",
    "<TRNAMT>-42.17</TRNAMT>",
    "<FITID>202601050001</FITID>",
    "<NAME>Purchase</NAME>",
    `<MEMO>${memo}</MEMO>`,
    "</STMTTRN>",
    "</BANKTRANLIST>",
    "<LEDGERBAL><BALAMT>1957.83</BALAMT><DTASOF>20260131</DTASOF></LEDGERBAL>",
    "</STMTRS>",
    "</STMTTRNRS></BANKMSGSRSV1>",
    "</OFX>",
  ].join("\n");
}

export interface Sgml1xOptions {
  /** Header fields in order; a `null` value leaves the field out. Defaults to a usual 1.02 header. */
  header?: Record<string, string | null>;
  /** `lines` (default): one field per line. `spaced`: one line, fields split by a space. `joined`: no separator. */
  headerStyle?: "lines" | "spaced" | "joined";
  /** Text put between each colon and its value (for example `" "`). */
  afterColon?: string;
  /** Lower-cases the header field names. */
  lowerCaseKeys?: boolean;
  /** Blank lines before `OFXHEADER`. */
  blankLinesBefore?: number;
  /** Put a blank line between the header and the body (default true). */
  blankLineBeforeBody?: boolean;
  /** Leave the header out entirely (the file starts at `<OFX>`). */
  headerless?: boolean;
  body?: string;
}

const SGML_HEADER: Record<string, string | null> = {
  OFXHEADER: "100",
  DATA: "OFXSGML",
  VERSION: "102",
  SECURITY: "NONE",
  ENCODING: "USASCII",
  CHARSET: "1252",
  COMPRESSION: "NONE",
  OLDFILEUID: "NONE",
  NEWFILEUID: "NONE",
};

/** An OFX 1.x (SGML) file as a string. */
export function sgml1x(opts: Sgml1xOptions = {}): string {
  const body = opts.body ?? sgmlBankBody();
  if (opts.headerless) return `${body}\n`;
  const fields = Object.entries({ ...SGML_HEADER, ...opts.header })
    .filter((e): e is [string, string] => e[1] !== null)
    .map(([k, v]) => `${opts.lowerCaseKeys ? k.toLowerCase() : k}:${opts.afterColon ?? ""}${v}`);
  const style = opts.headerStyle ?? "lines";
  const header = fields.join(style === "lines" ? "\n" : style === "spaced" ? " " : "");
  const gap = opts.blankLineBeforeBody === false ? "\n" : "\n\n";
  return `${"\n".repeat(opts.blankLinesBefore ?? 0)}${header}${gap}${body}\n`;
}

export interface Xml2xOptions {
  /** The `<?xml ...?>` declaration's encoding; `null` leaves the declaration out. Default `"UTF-8"`. */
  encoding?: string | null;
  /** Leave out the `<?OFX ...?>` processing instruction. */
  noOfxPi?: boolean;
  /** Put `<?OFX ...?>` on the same line as `<?xml ...?>`. */
  sameLine?: boolean;
  version?: string;
  body?: string;
}

/** An OFX 2.x (XML) file as a string. */
export function xml2x(opts: Xml2xOptions = {}): string {
  const xmlDecl =
    opts.encoding === null ? "" : `<?xml version="1.0" encoding="${opts.encoding ?? "UTF-8"}" standalone="no"?>`;
  const ofxPi = opts.noOfxPi
    ? ""
    : `<?OFX OFXHEADER="200" VERSION="${opts.version ?? "220"}" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>`;
  const prolog = [xmlDecl, ofxPi].filter((p) => p !== "").join(opts.sameLine ? "" : "\n");
  return `${prolog}\n${opts.body ?? xmlBankBody()}\n`;
}

/** `\n` line ends as `\r\n`. */
export const crlf = (text: string): string => text.replace(/\n/g, "\r\n");

/** `\n` line ends as bare `\r` (old Mac style). */
export const cr = (text: string): string => text.replace(/\n/g, "\r");

/** Each character as one byte (its code must be below 256), so `"\xE9"` becomes the single byte `0xE9`. */
export function latin1Bytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0xff) throw new Error(`latin1Bytes: character ${code} at ${i} is not one byte`);
    bytes[i] = code;
  }
  return bytes;
}

/** The text as UTF-8 bytes. */
export const utf8Bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The bytes with a UTF-8 byte-order mark in front. */
export function withBom(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(bytes, 3);
  return out;
}

/** The text as UTF-16 LE with its byte-order mark (`FF FE`). */
export function utf16le(text: string): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  out.set([0xff, 0xfe]);
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    out[2 + i * 2] = unit & 0xff;
    out[3 + i * 2] = unit >> 8;
  }
  return out;
}
