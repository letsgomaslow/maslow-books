import { describe, expect, it } from "vitest";
import { child, children, leaf, type OfxElement, OfxSyntaxError, parseOfxBody } from "../src/import/ofx/tokenize.ts";
import { sgmlBankBody, sgmlTransactionBody, xmlBankBody } from "./ofx-fixtures.ts";

/** Wraps a fragment in `<OFX>…</OFX>` and returns the root. */
const parse = (fragment: string): OfxElement => parseOfxBody(`<OFX>${fragment}</OFX>`);

const L = (name: string, text: string): OfxElement => ({ name, text, children: [] });
const A = (name: string, ...kids: OfxElement[]): OfxElement => ({ name, text: null, children: kids });

/** The first STMTTRN of a parsed bank body. */
function firstTrn(root: OfxElement): OfxElement {
  const stmtrs = child(child(child(root, "BANKMSGSRSV1") ?? root, "STMTTRNRS") ?? root, "STMTRS") ?? root;
  const trn = child(child(stmtrs, "BANKTRANLIST") ?? stmtrs, "STMTTRN");
  if (!trn) throw new Error("no STMTTRN");
  return trn;
}

describe("parseOfxBody: SGML", () => {
  it("reads leaves with no end tag as separate leaves", () => {
    expect(parse("<STMTTRN><TRNAMT>-12.50<FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("TRNAMT", "-12.50"), L("FITID", "1"))),
    );
  });

  it("returns the OFX element as the root", () => {
    const root = parseOfxBody(sgmlBankBody());
    expect(root.name).toBe("OFX");
    expect(child(root, "SIGNONMSGSRSV1")).toBeDefined();
  });

  it("gives the same tree whether some, all or no leaves are closed", () => {
    const unclosed = parseOfxBody(sgmlBankBody());
    const mixed = parseOfxBody(
      sgmlBankBody()
        .replace("<NAME>Purchase", "<NAME>Purchase</NAME>")
        .replace("<TRNAMT>-42.17", "<TRNAMT>-42.17</TRNAMT>"),
    );
    expect(mixed).toEqual(unclosed);
    expect(parseOfxBody(xmlBankBody())).toEqual(unclosed);
  });

  it("keeps an empty unclosed leaf from swallowing its siblings (Review Focus 2)", () => {
    expect(parse("<STMTTRN><MEMO><FITID>9<TRNAMT>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("MEMO", ""), L("FITID", "9"), L("TRNAMT", "1"))),
    );
    const trn = firstTrn(parseOfxBody(sgmlBankBody("")));
    expect(leaf(trn, "MEMO")).toBe("");
    expect(trn.children.map((c) => c.name)).toEqual(["TRNTYPE", "DTPOSTED", "TRNAMT", "FITID", "NAME", "MEMO"]);
  });

  it("reads <MEMO></MEMO> as an empty leaf", () => {
    expect(parse("<STMTTRN><MEMO></MEMO><FITID>9</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("MEMO", ""), L("FITID", "9"))),
    );
    expect(parse("<STMTTRN><MEMO>  \n </MEMO><FITID>9</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("MEMO", ""), L("FITID", "9"))),
    );
  });

  it("does not let a stray close tag turn an empty leaf back into an aggregate", () => {
    expect(parse("<STMTTRN><MEMO></MEMO><FITID>9</MEMO><TRNAMT>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("MEMO", ""), L("FITID", "9"), L("TRNAMT", "1"))),
    );
  });

  it("trims leaf text", () => {
    expect(parse("<STMTTRN><NAME>  Corner Cafe \n<FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("NAME", "Corner Cafe"), L("FITID", "1"))),
    );
  });

  it("reads a whole transaction body from the fixture builder", () => {
    const trn = firstTrn(
      parseOfxBody(sgmlTransactionBody(["<STMTTRN><TRNTYPE>FEE<DTPOSTED>20260110<TRNAMT>-5.00<FITID>F1</STMTTRN>"])),
    );
    expect(leaf(trn, "TRNTYPE")).toBe("FEE");
    expect(leaf(trn, "TRNAMT")).toBe("-5.00");
  });
});

describe("parseOfxBody: XML and structure", () => {
  it("reads XML 2.x with every element closed", () => {
    const root = parseOfxBody(xmlBankBody());
    const trn = firstTrn(root);
    expect(leaf(trn, "FITID")).toBe("202601050001");
    expect(leaf(trn, "MEMO")).toBe("Old Mill Hardware");
    const signon = child(child(root, "SIGNONMSGSRSV1") ?? root, "SONRS");
    expect(leaf(child(signon ?? root, "STATUS") ?? root, "SEVERITY")).toBe("INFO");
  });

  it("takes CDATA verbatim, never entity-decoded", () => {
    expect(parse("<STMTTRN><NAME><![CDATA[A&B]]></NAME><FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("NAME", "A&B"), L("FITID", "1"))),
    );
    expect(parse("<STMTTRN><NAME><![CDATA[A&amp;B]]><FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("NAME", "A&amp;B"), L("FITID", "1"))),
    );
    expect(parse("<STMTTRN><NAME> AT&amp;T <![CDATA[<x>]]> Store</NAME></STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("NAME", "AT&T <x> Store"))),
    );
  });

  it("skips comments and processing instructions", () => {
    expect(parse("<STMTTRN><NAME><!-- x --><FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("NAME", ""), L("FITID", "1"))),
    );
    expect(parse("<!-- a --><?pi x?><STMTTRN><NAME>Shop<!-- note --></NAME><?x?><FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("NAME", "Shop"), L("FITID", "1"))),
    );
  });

  it("keeps dotted tags by name", () => {
    const root = parse("<SIGNONMSGSRSV1><SONRS><INTU.BID>12345<INTU.USERID>someone</SONRS></SIGNONMSGSRSV1>");
    const sonrs = child(child(root, "SIGNONMSGSRSV1") ?? root, "SONRS") ?? root;
    expect(leaf(sonrs, "INTU.BID")).toBe("12345");
    expect(leaf(sonrs, "INTU.USERID")).toBe("someone");
  });

  it("ignores a stray close tag that matches nothing open", () => {
    expect(parse("<STMTTRN><FITID>1</FOO><TRNAMT>2</STMTTRN></BAR>")).toEqual(
      A("OFX", A("STMTTRN", L("FITID", "1"), L("TRNAMT", "2"))),
    );
  });

  it("closes open leaves when their aggregate closes", () => {
    expect(parse("<BANKTRANLIST><STMTTRN><MEMO><FITID>1</STMTTRN><STMTTRN><FITID>2</STMTTRN></BANKTRANLIST>")).toEqual(
      A("OFX", A("BANKTRANLIST", A("STMTTRN", L("MEMO", ""), L("FITID", "1")), A("STMTTRN", L("FITID", "2")))),
    );
  });

  it("closes inner aggregates when an outer one closes", () => {
    expect(parse("<STMTRS><BANKTRANLIST><STMTTRN><FITID>1</STMTRS><CURDEF>USD")).toEqual(
      A("OFX", A("STMTRS", A("BANKTRANLIST", A("STMTTRN", L("FITID", "1")))), L("CURDEF", "USD")),
    );
  });

  it("reads an unknown aggregate from its close tag", () => {
    expect(parse("<INTU.XXX><STMTTRN><FITID>1</STMTTRN></INTU.XXX><CURDEF>USD")).toEqual(
      A("OFX", A("INTU.XXX", A("STMTTRN", L("FITID", "1"))), L("CURDEF", "USD")),
    );
    expect(parse("<STMTTRN><EXTRA><A>1<B>2</EXTRA><FITID>3</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", A("EXTRA", L("A", "1"), L("B", "2")), L("FITID", "3"))),
    );
  });

  it("reads tag names case-insensitively", () => {
    expect(parse("<stmttrn><FitId>1</fitid><trnamt>2</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("FITID", "1"), L("TRNAMT", "2"))),
    );
  });

  it("reads a self-closing tag as an empty leaf", () => {
    expect(parse("<STMTTRN><MEMO/><FITID>1</STMTTRN>")).toEqual(A("OFX", A("STMTTRN", L("MEMO", ""), L("FITID", "1"))));
    expect(parse("<STMTTRN><MEMO /><FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("MEMO", ""), L("FITID", "1"))),
    );
  });

  it("keeps a lone < that starts no tag as text", () => {
    expect(parse("<STMTTRN><NAME>A < B<FITID>1</STMTTRN>")).toEqual(
      A("OFX", A("STMTTRN", L("NAME", "A < B"), L("FITID", "1"))),
    );
  });

  it("does not hang on unterminated comments, CDATA, PIs or tags", () => {
    expect(parse("<STMTTRN><FITID>1</STMTTRN><!-- never ends").children).toHaveLength(1);
    expect(parseOfxBody("<OFX><STMTTRN><NAME><![CDATA[open").name).toBe("OFX");
    expect(parseOfxBody("<OFX><STMTTRN><?pi").name).toBe("OFX");
    expect(parseOfxBody("<OFX><STMTTRN><FITID").name).toBe("OFX");
  });

  it("throws when there is no OFX element", () => {
    expect(() => parseOfxBody("<HTML><BODY>nope</BODY></HTML>")).toThrow(OfxSyntaxError);
    expect(() => parseOfxBody("")).toThrow(OfxSyntaxError);
  });
});

describe("parseOfxBody: entities", () => {
  const name = (raw: string): string | null => leaf(parse(`<NAME>${raw}<FITID>1`), "NAME");
  it.each([
    ["AT&amp;T", "AT&T"],
    ["B&H PHOTO", "B&H PHOTO"],
    ["&amp;amp;", "&amp;"],
    ["Joe&#39;s", "Joe's"],
    ["Joe&#x2019;s", "Joe\u2019s"],
    ["A&nbsp;B", "A B"],
    ["&lt;x", "<x"],
    ["x&gt;", "x>"],
    ["&quot;q&quot;", '"q"'],
    ["it&apos;s", "it's"],
    ["&foo;", "&foo;"],
    ["&#x110000;", "&#x110000;"],
    ["&#0;", "&#0;"],
  ])("decodes %s once as %s", (raw, decoded) => {
    expect(name(raw)).toBe(decoded);
  });
});

describe("parseOfxBody: caps", () => {
  const nested = (depth: number): string => `${"<STMTTRN>".repeat(depth - 1)}<FITID>1${"</STMTTRN>".repeat(depth - 1)}`;

  it("allows 32 levels of nesting and refuses 33", () => {
    // `<OFX>` is the first level.
    expect(() => parse(nested(32))).not.toThrow();
    expect(() => parse(nested(33))).toThrow(OfxSyntaxError);
  });

  it("counts nesting built from close tags of unknown aggregates", () => {
    const reversed = (depth: number): string => {
      const open = Array.from({ length: depth - 1 }, (_, i) => `<X${i}>`).join("");
      const close = Array.from({ length: depth - 1 }, (_, i) => `</X${depth - 2 - i}>`).join("");
      return `${open}<FITID>1${close}`;
    };
    expect(() => parse(reversed(32))).not.toThrow();
    expect(() => parse(reversed(33))).toThrow(OfxSyntaxError);
    expect(() => parse(reversed(100_000))).toThrow(OfxSyntaxError);
  });

  it("cuts a 5,000-character leaf at 4,096 characters", () => {
    const text = leaf(parse(`<NAME>${"x".repeat(5000)}<FITID>1`), "NAME");
    expect(text).toHaveLength(4096);
  });

  it("throws past 200,000 elements", () => {
    expect(() => parse("<FITID>1".repeat(200_001))).toThrow(OfxSyntaxError);
  });

  it("reads 100,000 unknown empty tags in one transaction in linear time", () => {
    const tags = Array.from({ length: 100_000 }, (_, i) => `<X${i}>`).join("");
    const started = performance.now();
    const root = parse(`<STMTTRN>${tags}<FITID>1</STMTTRN>`);
    expect(performance.now() - started).toBeLessThan(2000);
    const trn = child(root, "STMTTRN");
    expect(trn?.children).toHaveLength(100_001);
    expect(leaf(trn ?? root, "FITID")).toBe("1");
  });

  it("promotes one wrapper over a long sibling run in linear time", () => {
    const n = 99_000;
    const tags = Array.from({ length: n }, (_, i) => `<X${i}><A>1`).join("");
    const started = performance.now();
    const root = parse(`<STMTTRN>${tags}</X0></STMTTRN>`);
    expect(performance.now() - started).toBeLessThan(2000);
    const x0 = child(child(root, "STMTTRN") ?? root, "X0");
    expect(x0?.text).toBeNull();
    // X0 holds its own A, then every later X and A.
    expect(x0?.children).toHaveLength(2 * n - 1);
  });

  it("promotes many small wrappers in linear time", () => {
    const started = performance.now();
    const root = parse(`<STMTTRN>${"<X><A>1</X>".repeat(60_000)}</STMTTRN>`);
    expect(performance.now() - started).toBeLessThan(2000);
    const xs = children(child(root, "STMTTRN") ?? root, "X");
    expect(xs).toHaveLength(60_000);
    expect(xs[0]).toEqual(A("X", L("A", "1")));
  });

  it("reads a tag name followed by a huge whitespace run in linear time", () => {
    const spaces = " ".repeat(1_000_000);
    for (const body of [`<OFX><A${spaces}</OFX>`, `<OFX><A></A${spaces}</OFX>`, `<OFX><A/${spaces}</OFX>`]) {
      const started = performance.now();
      expect(parseOfxBody(body).name).toBe("OFX");
      expect(performance.now() - started).toBeLessThan(2000);
    }
  });

  it("reads whitespace, including carriage returns, inside tags", () => {
    expect(parse("<STMTTRN><FITID \r\n>1</\r\n FITID\r\n><MEMO\r\n/\r\n></STMTTRN \r>")).toEqual(
      A("OFX", A("STMTTRN", L("FITID", "1"), L("MEMO", ""))),
    );
  });
});

describe("child, children and leaf", () => {
  const root = parse("<BANKTRANLIST><STMTTRN><FITID>1</STMTTRN><STMTTRN><FITID>2</STMTTRN></BANKTRANLIST><CURDEF>USD");
  it("find children by name", () => {
    const list = child(root, "banktranlist");
    expect(list?.name).toBe("BANKTRANLIST");
    expect(children(list ?? root, "STMTTRN").map((t) => leaf(t, "FITID"))).toEqual(["1", "2"]);
    expect(child(root, "NOPE")).toBeUndefined();
    expect(children(root, "NOPE")).toEqual([]);
  });

  it("leaf gives the text of a leaf, or null", () => {
    expect(leaf(root, "CURDEF")).toBe("USD");
    expect(leaf(root, "BANKTRANLIST")).toBeNull();
    expect(leaf(root, "NOPE")).toBeNull();
  });
});
