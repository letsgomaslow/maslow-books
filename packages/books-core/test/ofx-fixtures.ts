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

/** One made-up transaction for `ofxStatementBody`. A string is written into the list as it is. */
export interface TxnSpec {
  type?: string;
  posted: string;
  amount: string;
  /** `null` leaves FITID out; default `T` + a running number. */
  fitid?: string | null;
  name?: string;
  memo?: string;
  extdName?: string;
  payeeName?: string;
  checkNum?: string;
  /** Raw OFX put at the end of the transaction (for example a `<CURRENCY>` aggregate). */
  extra?: string;
}

export interface StatusSpec {
  code: string;
  severity?: string;
  message?: string;
}

/** One made-up statement response (`STMTTRNRS` or `CCSTMTTRNRS`). */
export interface StmtSpec {
  kind?: "bank" | "card";
  /** `null` leaves ACCTID out. Default `000012345678`. */
  acctId?: string | null;
  acctType?: string;
  /** Bank blocks only; `null` leaves it out. Default `999999999`. */
  bankId?: string | null;
  /** `null` leaves CURDEF out. Default `USD`. */
  curdef?: string | null;
  dtStart?: string | null;
  dtEnd?: string | null;
  txns?: (TxnSpec | string)[];
  /** Pending transactions, in a `BANKTRANLISTP`. */
  pending?: TxnSpec[];
  /** Leave the `BANKTRANLIST` out entirely. */
  noTranList?: boolean;
  /** `null` leaves LEDGERBAL out. */
  ledgerBal?: { amount: string; asOf: string } | null;
  status?: StatusSpec;
  /** An error response: no `STMTRS`/`CCSTMTRS` at all. */
  noStmt?: boolean;
}

export interface OfxBodySpec {
  style?: "sgml" | "xml";
  signOn?: StatusSpec;
  intuBid?: string;
  fi?: { org?: string; fid?: string };
  statements: StmtSpec[];
  /** Raw message sets put after the statements (for example an investment one). */
  extraSets?: string;
}

type Leaf = (name: string, value: string) => string;

const leafWriter =
  (style: "sgml" | "xml"): Leaf =>
  (name, value) =>
    style === "sgml" ? `<${name}>${value}` : `<${name}>${value}</${name}>`;

function statusOf(w: Leaf, s: StatusSpec = { code: "0", severity: "INFO" }): string {
  const parts = [w("CODE", s.code)];
  if (s.severity !== undefined) parts.push(w("SEVERITY", s.severity));
  if (s.message !== undefined) parts.push(w("MESSAGE", s.message));
  return `<STATUS>${parts.join("")}</STATUS>`;
}

function txnOf(w: Leaf, t: TxnSpec | string, n: number, tag = "STMTTRN"): string {
  if (typeof t === "string") return t;
  const lines = [`<${tag}>`, w("TRNTYPE", t.type ?? (t.amount.startsWith("-") ? "DEBIT" : "CREDIT"))];
  lines.push(w("DTPOSTED", t.posted), w("TRNAMT", t.amount));
  const fitid = t.fitid === undefined ? `T${n}` : t.fitid;
  if (fitid !== null) lines.push(w("FITID", fitid));
  if (t.checkNum !== undefined) lines.push(w("CHECKNUM", t.checkNum));
  if (t.name !== undefined) lines.push(w("NAME", t.name));
  if (t.payeeName !== undefined) lines.push(`<PAYEE>${w("NAME", t.payeeName)}</PAYEE>`);
  if (t.extdName !== undefined) lines.push(w("EXTDNAME", t.extdName));
  if (t.memo !== undefined) lines.push(w("MEMO", t.memo));
  if (t.extra !== undefined) lines.push(t.extra);
  lines.push(`</${tag}>`);
  return lines.join("\n");
}

function tranListOf(w: Leaf, s: StmtSpec): string[] {
  if (s.noTranList) return [];
  const out = ["<BANKTRANLIST>"];
  if (s.dtStart !== null) out.push(w("DTSTART", s.dtStart ?? "20260101"));
  if (s.dtEnd !== null) out.push(w("DTEND", s.dtEnd ?? "20260201"));
  out.push(...(s.txns ?? []).map((t, i) => txnOf(w, t, i + 1)), "</BANKTRANLIST>");
  if (s.pending !== undefined) {
    out.push("<BANKTRANLISTP>", ...s.pending.map((t, i) => txnOf(w, t, 900 + i, "STMTTRNP")), "</BANKTRANLISTP>");
  }
  return out;
}

function stmtResponseOf(w: Leaf, s: StmtSpec): string {
  const card = s.kind === "card";
  const out = [card ? "<CCSTMTTRNRS>" : "<STMTTRNRS>", w("TRNUID", "1"), statusOf(w, s.status)];
  if (!s.noStmt) {
    out.push(card ? "<CCSTMTRS>" : "<STMTRS>");
    if (s.curdef !== null) out.push(w("CURDEF", s.curdef ?? "USD"));
    const acct = s.acctId === null ? "" : w("ACCTID", s.acctId ?? "000012345678");
    if (card) out.push(`<CCACCTFROM>${acct}</CCACCTFROM>`);
    else {
      const bankId = s.bankId === null ? "" : w("BANKID", s.bankId ?? "999999999");
      out.push(`<BANKACCTFROM>${bankId}${acct}${w("ACCTTYPE", s.acctType ?? "CHECKING")}</BANKACCTFROM>`);
    }
    out.push(...tranListOf(w, s));
    if (s.ledgerBal !== null && s.ledgerBal !== undefined) {
      out.push(`<LEDGERBAL>${w("BALAMT", s.ledgerBal.amount)}${w("DTASOF", s.ledgerBal.asOf)}</LEDGERBAL>`);
    }
    out.push(card ? "</CCSTMTRS>" : "</STMTRS>");
  }
  out.push(card ? "</CCSTMTTRNRS>" : "</STMTTRNRS>");
  return out.join("\n");
}

/** A whole made-up `<OFX>` body: sign-on, then the bank statements, then the card statements. */
export function ofxStatementBody(spec: OfxBodySpec): string {
  const w = leafWriter(spec.style ?? "sgml");
  const fi =
    spec.fi === undefined
      ? ""
      : `<FI>${spec.fi.org === undefined ? "" : w("ORG", spec.fi.org)}${spec.fi.fid === undefined ? "" : w("FID", spec.fi.fid)}</FI>`;
  const signOn = [
    "<SIGNONMSGSRSV1><SONRS>",
    statusOf(w, spec.signOn),
    w("DTSERVER", "20260201120000[0:GMT]"),
    w("LANGUAGE", "ENG"),
    fi,
    spec.intuBid === undefined ? "" : w("INTU.BID", spec.intuBid),
    "</SONRS></SIGNONMSGSRSV1>",
  ];
  const set = (kind: "bank" | "card", tag: string): string[] => {
    const own = spec.statements.filter((s) => (s.kind ?? "bank") === kind);
    return own.length === 0 ? [] : [`<${tag}>`, ...own.map((s) => stmtResponseOf(w, s)), `</${tag}>`];
  };
  const sets = [...set("bank", "BANKMSGSRSV1"), ...set("card", "CREDITCARDMSGSRSV1"), spec.extraSets ?? ""];
  return ["<OFX>", ...signOn, ...sets, "</OFX>"].filter((l) => l !== "").join("\n");
}

/** A whole made-up bank file as bytes: 1.x SGML by default, 2.x XML with `style: "xml"`. */
export function ofxFile(spec: OfxBodySpec): Uint8Array {
  const body = ofxStatementBody(spec);
  return utf8Bytes(spec.style === "xml" ? xml2x({ body }) : sgml1x({ body }));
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
