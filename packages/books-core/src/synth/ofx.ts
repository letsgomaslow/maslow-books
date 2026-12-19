// Renders synthetic statements as a bank's OFX file (1.x SGML or 2.x XML), for round-trip tests and e2e. Pure: no
// database code. Every account id, routing number and name is made up (ruling R12).
import { createHash } from "node:crypto";
import type { Cents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import type { SynthRow, SynthStatement } from "./ledger.ts";

export interface OfxRenderOptions {
  version: "1" | "2";
  bom?: boolean;
  crlf?: boolean;
  /** Made up; "000012345678" by default. */
  acctId?: string;
  /** "999999999" by default for bank blocks. */
  bankId?: string;
  /** "periodEnd" (default): LEDGERBAL dated on the last day; "later": a month after, so it doesn't fit (R4). */
  ledgerBalAsOf?: "periodEnd" | "later";
  /** "stable" (default): a hash of the transaction; "perFileSequence": 1, 2, 3… per file; "repeated": pairs share. */
  fitidStyle?: "stable" | "perFileSequence" | "repeated";
  /** Rewrites each row's description as written to the file (Task 12: the same rows under other names). */
  describe?: (description: string) => string;
}

/** A leaf or aggregate tree, rendered closed (2.x) or with leaves left open (1.x). */
type Node = { tag: string; text: string } | { tag: string; children: Node[] };

const leaf = (tag: string, text: string): Node => ({ tag, text });
const agg = (tag: string, children: Node[]): Node => ({ tag, children });

const escapeText = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function lines(node: Node, closeLeaves: boolean): string[] {
  if ("text" in node) {
    const open = `<${node.tag}>${escapeText(node.text)}`;
    return [closeLeaves ? `${open}</${node.tag}>` : open];
  }
  return [`<${node.tag}>`, ...node.children.flatMap((c) => lines(c, closeLeaves)), `</${node.tag}>`];
}

/** `-42.17` style: a sign, whole dollars and two decimals; never through a float. */
function amount(cents: Cents): string {
  const abs = cents < 0n ? -cents : cents;
  return `${cents < 0n ? "-" : ""}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

const digits = (date: string): string => date.replaceAll("-", "");

/** A date-only stamp (1.x), or the same day at a time in Eastern time (2.x, as many banks write). */
function stamp(date: string, version: OfxRenderOptions["version"], time = "000000"): string {
  return version === "1" ? digits(date) : `${digits(date)}${time}.000[-5:EST]`;
}

/** R8's stable id: a hash of the account, date, amount and occurrence; never the file, position or description. */
function stableFitid(acctId: string, row: SynthRow, occurrence: number): string {
  const hex = createHash("sha256").update(`${acctId}|${row.date}|${row.amountCents}|${occurrence}`).digest("hex");
  return (BigInt(`0x${hex.slice(0, 15)}`) % 1_000_000_000_000n).toString().padStart(12, "0");
}

function fitids(s: SynthStatement, acctId: string, style: OfxRenderOptions["fitidStyle"]): string[] {
  if (style === "perFileSequence") return s.rows.map((_, i) => String(i + 1));
  if (style === "repeated") return s.rows.map((_, i) => String(Math.floor(i / 2) + 1));
  const seen = new Map<string, number>();
  return s.rows.map((row) => {
    const key = `${row.date}|${row.amountCents}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return stableFitid(acctId, row, n);
  });
}

function transactions(s: SynthStatement, opts: OfxRenderOptions, acctId: string): Node[] {
  const ids = fitids(s, acctId, opts.fitidStyle ?? "stable");
  return s.rows.map((row, i) =>
    agg("STMTTRN", [
      leaf("TRNTYPE", row.amountCents < 0n ? "DEBIT" : "CREDIT"),
      leaf("DTPOSTED", stamp(row.date, opts.version, "120000")),
      leaf("TRNAMT", amount(row.amountCents)),
      leaf("FITID", ids[i] ?? ""),
      leaf("NAME", opts.describe ? opts.describe(row.description) : row.description),
    ]),
  );
}

/** One statement's transaction response: `STMTTRNRS` (bank) or `CCSTMTTRNRS` (card). */
function statementNode(s: SynthStatement, opts: OfxRenderOptions, n: number): Node {
  const v = opts.version;
  const acctId = opts.acctId ?? "000012345678";
  const from =
    s.kind === "bank"
      ? agg("BANKACCTFROM", [
          leaf("BANKID", opts.bankId ?? "999999999"),
          leaf("ACCTID", acctId),
          leaf("ACCTTYPE", "CHECKING"),
        ])
      : agg("CCACCTFROM", [leaf("ACCTID", acctId)]);
  // A card's balance is written as banks do: the amount owed is negative.
  const balance = s.kind === "bank" ? s.endingCents : -s.endingCents;
  const asOf = opts.ledgerBalAsOf === "later" ? addDays(s.periodEnd, 30) : s.periodEnd;
  const body = agg(s.kind === "bank" ? "STMTRS" : "CCSTMTRS", [
    leaf("CURDEF", "USD"),
    from,
    agg("BANKTRANLIST", [
      leaf("DTSTART", stamp(s.periodStart, v)),
      // DTEND is exclusive: midnight on the day after the last day.
      leaf("DTEND", stamp(addDays(s.periodEnd, 1), v)),
      ...transactions(s, opts, acctId),
    ]),
    agg("LEDGERBAL", [leaf("BALAMT", amount(balance)), leaf("DTASOF", stamp(asOf, v, "235959"))]),
  ]);
  return agg(s.kind === "bank" ? "STMTTRNRS" : "CCSTMTTRNRS", [
    leaf("TRNUID", String(n + 1)),
    agg("STATUS", [leaf("CODE", "0"), leaf("SEVERITY", "INFO")]),
    body,
  ]);
}

function header(version: OfxRenderOptions["version"]): string[] {
  if (version === "2") {
    return [
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>',
      '<?OFX OFXHEADER="200" VERSION="220" SECURITY="NONE" OLDFILEUID="NONE" NEWFILEUID="NONE"?>',
    ];
  }
  const fields = ["OFXHEADER:100", "DATA:OFXSGML", "VERSION:102", "SECURITY:NONE", "ENCODING:UTF-8", "CHARSET:NONE"];
  return [...fields, "COMPRESSION:NONE", "OLDFILEUID:NONE", "NEWFILEUID:NONE", ""];
}

function ofxNode(list: SynthStatement[], optsOf: (i: number) => OfxRenderOptions): Node {
  const last =
    list
      .map((s) => s.periodEnd)
      .sort()
      .at(-1) ?? "2026-01-01";
  const signOn = agg("SIGNONMSGSRSV1", [
    agg("SONRS", [
      agg("STATUS", [leaf("CODE", "0"), leaf("SEVERITY", "INFO")]),
      leaf("DTSERVER", `${digits(addDays(last, 1))}120000[0:GMT]`),
      leaf("LANGUAGE", "ENG"),
    ]),
  ]);
  const sets: Node[] = [];
  for (const [kind, set] of [
    ["bank", "BANKMSGSRSV1"],
    ["card", "CREDITCARDMSGSRSV1"],
  ] as const) {
    const responses = list.flatMap((s, i) => (s.kind === kind ? [statementNode(s, optsOf(i), i)] : []));
    if (responses.length > 0) sets.push(agg(set, responses));
  }
  return agg("OFX", [signOn, ...sets]);
}

/** One or more SynthStatements (one block each, in order) as an OFX file. Pure: no database code. */
export function renderOfx(
  statements: SynthStatement | SynthStatement[],
  opts: OfxRenderOptions | OfxRenderOptions[],
): Uint8Array {
  const list = Array.isArray(statements) ? statements : [statements];
  const all = Array.isArray(opts) ? opts : [opts];
  const first = all[0];
  if (first === undefined) throw new Error("renderOfx needs options");
  const optsOf = (i: number): OfxRenderOptions => all[i] ?? first;
  const body = lines(ofxNode(list, optsOf), first.version === "2");
  const text = [...header(first.version), ...body].join(first.crlf ? "\r\n" : "\n");
  const bytes = new TextEncoder().encode(text);
  if (!first.bom) return bytes;
  const out = new Uint8Array(bytes.length + 3);
  out.set([0xef, 0xbb, 0xbf]);
  out.set(bytes, 3);
  return out;
}
