/**
 * Ruling F17: books-core repeats books-ui's CSV quoting and decimals (it can't import books-ui), so the two must agree
 * byte for byte. Checked under the client tsconfig (Bundler resolution), which reads books-ui's sources as they are.
 */
import { centsToDecimal as coreDecimal, csvField as coreField } from "@maslow/books-core";
import { describe, expect, it } from "vitest";
import {
  centsToDecimal as uiDecimal,
  csvField as uiField,
} from "../../../packages/books-ui/src/screens/reports/csv.ts";

const FIELDS = [
  "",
  "plain",
  "Suggested mapping, not tax advice. Review it with your tax professional.",
  'Say "hi"',
  "two\nlines",
  "carriage\rreturn",
  "crlf\r\nend",
  " leading and trailing ",
  "semi;colon",
  "Other deductions — meals",
  "https://www.irs.gov/pub/irs-pdf/i1120s.pdf",
];

const CENTS = [0n, 1n, -1n, 5n, 99n, 100n, -100n, 123_450n, -123_450n, 100_000_000n, -987_654_321_012n];

describe("CSV parity: books-core and books-ui", () => {
  it("quote fields the same", () => {
    expect(FIELDS.map(coreField)).toEqual(FIELDS.map(uiField));
  });

  it("write cents as the same decimals", () => {
    expect(CENTS.map(coreDecimal)).toEqual(CENTS.map((c) => uiDecimal(c.toString())));
    expect(coreDecimal(-123_450n)).toBe("-1234.50");
  });
});
