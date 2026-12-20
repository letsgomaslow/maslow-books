import { describe, expect, it } from "vitest";
import { decodeOfx } from "../src/import/ofx/decode.ts";
import { sniffStatementText } from "../src/index.ts";
import {
  cr,
  crlf,
  latin1Bytes,
  sgml1x,
  sgmlBankBody,
  utf8Bytes,
  utf16le,
  withBom,
  xml2x,
  xmlBankBody,
} from "./ofx-fixtures.ts";

/** A bank export in the shape the server tests use (`SRV-T/imports.test.ts`, `bankCsv`), copied. */
function bankCsv(tag: string): string {
  const lines = ["Posting Date,Description,Amount,Balance"];
  let balance = 100_000;
  for (let n = 1; n <= 6; n++) {
    const amount = n % 3 === 0 ? 25_000 : -(1_000 + n * 37);
    balance += amount;
    const money = (c: number) => (c / 100).toFixed(2);
    lines.push(
      `03/${String(n + 10).padStart(2, "0")}/2026,Purchase ${n} Old Mill Hardware ${tag},${money(amount)},${money(balance)}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

const sniff = (text: string) => sniffStatementText(utf8Bytes(text));

describe("sniffStatementText", () => {
  it("recognizes OFX 1.x in its usual shapes", () => {
    expect(sniff(sgml1x())).toBe("ofx1");
    expect(sniffStatementText(withBom(utf8Bytes(sgml1x())))).toBe("ofx1");
    expect(sniff(crlf(sgml1x()))).toBe("ofx1");
    expect(sniff(cr(sgml1x()))).toBe("ofx1");
    expect(sniff(sgml1x({ blankLinesBefore: 3 }))).toBe("ofx1");
    expect(sniff(crlf(sgml1x({ blankLinesBefore: 3 })))).toBe("ofx1");
    expect(sniff(sgml1x({ lowerCaseKeys: true }))).toBe("ofx1");
  });

  it("recognizes OFX 2.x in its usual shapes", () => {
    expect(sniff(xml2x())).toBe("ofx2");
    expect(sniffStatementText(withBom(utf8Bytes(xml2x())))).toBe("ofx2");
    expect(sniff(xml2x({ sameLine: true }))).toBe("ofx2");
    expect(sniff(xml2x({ encoding: null }))).toBe("ofx2");
    expect(sniff(xml2x({ noOfxPi: true }))).toBe("ofx2");
  });

  it("falls back to OFX 1.x for a headerless file that starts at <OFX>", () => {
    expect(sniff(sgml1x({ headerless: true }))).toBe("ofx1");
    expect(sniff(`  \n${sgml1x({ headerless: true })}`)).toBe("ofx1");
  });

  it("recognizes a web page saved under the bank file's name", () => {
    expect(sniff("<!DOCTYPE html>\n<html><head><title>Sign in</title></head><body></body></html>")).toBe("html");
    expect(sniffStatementText(withBom(utf8Bytes("<html><body>Session expired</body></html>")))).toBe("html");
    expect(
      sniff('<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head></head></html>'),
    ).toBe("html");
    expect(sniff("<!-- login --><head><title>Sign in</title></head>")).toBe("html");
    expect(sniff("<head><title>Timed out</title></head><body></body>")).toBe("html");
    expect(sniff('<meta charset="utf-8"><title>Sign in</title><body></body>')).toBe("html");
    expect(sniff("<script>location.href='/login'</script><body></body>")).toBe("html");
    expect(sniff("<body>Please sign in again.</body>")).toBe("html");
  });

  it("says nothing for files that are not bank files or web pages", () => {
    expect(sniff(bankCsv("a"))).toBeNull();
    expect(sniffStatementText(new Uint8Array())).toBeNull();
    expect(sniff("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n")).toBeNull();
    expect(sniff("   \n\n")).toBeNull();
    // Ruling R19: a UTF-16 bank file is not decoded, so it is not recognized either.
    expect(sniffStatementText(utf16le(sgml1x()))).toBeNull();
  });

  it("looks at the first 4 KB only", () => {
    expect(sniff(`${" ".repeat(5000)}${sgml1x()}`)).toBeNull();
    const longPage = `<div>${"x".repeat(5000)}</div><body></body>`;
    expect(sniff(longPage)).toBeNull();
  });
});

describe("decodeOfx headers", () => {
  const cases: [string, string][] = [
    ["one line, fields split by spaces", sgml1x({ headerStyle: "spaced" })],
    ["one line, no separators at all", sgml1x({ headerStyle: "joined" })],
    ["spaces after the colons", sgml1x({ afterColon: " " })],
    ["no COMPRESSION", sgml1x({ header: { COMPRESSION: null } })],
    ["no blank line before <OFX>", sgml1x({ blankLineBeforeBody: false })],
    ["header and body on one line", sgml1x({ headerStyle: "spaced", blankLineBeforeBody: false }).replace("\n", " ")],
    ["CRLF line ends", crlf(sgml1x())],
  ];
  it.each(cases)("reads a 1.x header: %s", (_name, text) => {
    const result = decodeOfx(utf8Bytes(text));
    if ("error" in result) throw new Error(result.error);
    expect(result.header.version).toBe("102");
    expect(result.header.charset).toBe("1252");
    expect(result.header.encoding).toBe("USASCII");
    expect(result.body.startsWith("<OFX>")).toBe(true);
  });

  it("normalizes CRLF and bare CR line ends to \\n", () => {
    for (const text of [crlf(sgml1x()), cr(sgml1x())]) {
      const result = decodeOfx(utf8Bytes(text));
      if ("error" in result) throw new Error(result.error);
      expect(result.body).not.toContain("\r");
      expect(result.body).toContain("<STMTTRN>\n<TRNTYPE>DEBIT");
    }
  });

  it("reads a 2.x header from the <?OFX and <?xml declarations", () => {
    const result = decodeOfx(utf8Bytes(xml2x({ version: "211" })));
    if ("error" in result) throw new Error(result.error);
    expect(result.header).toEqual({ version: "211", charset: null, encoding: "UTF-8" });
    expect(result.body.startsWith("<OFX>")).toBe(true);
  });

  it("reads a headerless file from <OFX> on", () => {
    const result = decodeOfx(utf8Bytes(sgml1x({ headerless: true })));
    if ("error" in result) throw new Error(result.error);
    expect(result.header).toEqual({ version: null, charset: null, encoding: null });
    expect(result.body.startsWith("<OFX>")).toBe(true);
  });

  it("strips a UTF-8 byte-order mark", () => {
    const result = decodeOfx(withBom(utf8Bytes(sgml1x())));
    if ("error" in result) throw new Error(result.error);
    expect(result.header.version).toBe("102");
  });

  it("gives an error when the file has no <OFX> anywhere", () => {
    const header = sgml1x().split("<OFX>")[0] ?? "";
    const result = decodeOfx(utf8Bytes(header));
    expect("error" in result).toBe(true);
  });
});

describe("decodeOfx character sets", () => {
  const memoOf = (body: string): string => /<MEMO>([^\n<]*)/.exec(body)?.[1] ?? "";
  const bodyOf = (bytes: Uint8Array): string => {
    const result = decodeOfx(bytes);
    if ("error" in result) throw new Error(result.error);
    return result.body;
  };

  it("decodes CHARSET:1252 as Windows-1252 (é and a curly apostrophe)", () => {
    const text = sgml1x({ body: sgmlBankBody("Caf\xE9\x92s") });
    expect(memoOf(bodyOf(latin1Bytes(text)))).toBe("Café’s");
  });

  it("decodes CHARSET:ISO-8859-1", () => {
    const text = sgml1x({ header: { CHARSET: "ISO-8859-1" }, body: sgmlBankBody("Caf\xE9") });
    expect(memoOf(bodyOf(latin1Bytes(text)))).toBe("Café");
  });

  it("decodes a 2.x file declared UTF-8", () => {
    const text = xml2x({ body: xmlBankBody("Café") });
    expect(memoOf(bodyOf(utf8Bytes(text)))).toBe("Café");
  });

  it("falls back to Windows-1252 when a UTF-8 file holds bytes that are not UTF-8", () => {
    const text = sgml1x({ header: { ENCODING: "UTF-8", CHARSET: "NONE" }, body: sgmlBankBody("Caf\xE9") });
    const body = bodyOf(latin1Bytes(text));
    expect(memoOf(body)).toBe("Café");
    expect(body).not.toContain("\uFFFD");
  });

  it("reads UTF-8 bytes as UTF-8 even when the header says 1252", () => {
    const text = sgml1x({ body: sgmlBankBody("Café") });
    expect(memoOf(bodyOf(utf8Bytes(text)))).toBe("Café");
  });

  it("treats a missing CHARSET with USASCII as Windows-1252", () => {
    const text = sgml1x({ header: { CHARSET: null }, body: sgmlBankBody("Caf\xE9\x92s") });
    expect(memoOf(bodyOf(latin1Bytes(text)))).toBe("Café’s");
  });
});
