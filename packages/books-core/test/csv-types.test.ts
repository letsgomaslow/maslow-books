import { describe, expect, it } from "vitest";
import { guessMapping, parseCsv, type StatementKind } from "../src/index.ts";

const HEADER = ["Date", "Description", "Amount", "Type"];
const typed = (types: readonly [string, string][]): string[][] => [
  HEADER,
  ...types.map(([type, amount], i) => [`01/${String(13 + i).padStart(2, "0")}/2026`, `Row ${i + 1}`, amount, type]),
];
const amounts = (records: string[][], kind: StatementKind) => {
  const guess = guessMapping(records, kind);
  const csv = records.map((r) => r.join(",")).join("\n");
  const result = parseCsv(new TextEncoder().encode(`${csv}\n`), guess.mapping, kind);
  if (result.kind !== "rows") throw new Error(result.kind);
  return { guess, amounts: result.rows.map((r) => r.amountCents) };
};

describe("type words say which way the money went (whole words only)", () => {
  it("bank types: deposits, ACH credits, interest and refunds are money in; the rest money out", () => {
    const records = typed([
      ["Deposit", "100.00"],
      ["ATM Deposit", "40.00"],
      ["Check Deposit", "250.00"],
      ["ACH Credit", "75.00"],
      ["Interest", "1.23"],
      ["Refund", "19.99"],
      ["Bill Payment", "60.00"],
      ["POS Purchase", "12.50"],
      ["ACH Debit", "30.00"],
      ["Fee", "5.00"],
      ["ATM Withdrawal", "80.00"],
    ]);
    const { guess, amounts: got } = amounts(records, "bank");
    expect(guess).toMatchObject({ confidence: "high", reasons: [] });
    expect(guess.mapping.amount).toMatchObject({ mode: "amountWithType", typeColumn: 3 });
    expect(got).toEqual([10000n, 4000n, 25000n, 7500n, 123n, 1999n, -6000n, -1250n, -3000n, -500n, -8000n]);
  });

  it("card types: a payment and a refund are money in; purchases, fees and interest are charges", () => {
    const records = typed([
      ["Sale", "45.00"],
      ["Payment", "200.00"],
      ["Return", "10.00"],
      ["Fee", "39.00"],
      ["Interest", "12.34"],
    ]);
    const { guess, amounts: got } = amounts(records, "card");
    expect(guess.confidence).toBe("high");
    expect(got).toEqual([-4500n, 20000n, 1000n, -3900n, -1234n]);
  });

  it("a type that says both ways, or neither, lowers confidence instead of picking a sign", () => {
    for (const odd of ["Debit Card Refund", "Transfer", "Check", "Misc"]) {
      const guess = guessMapping(
        typed([
          ["Deposit", "10.00"],
          [odd, "5.00"],
        ]),
        "bank",
      );
      expect(guess.confidence, odd).toBe("low");
      expect(guess.reasons.join(" "), odd).toContain(odd);
    }
  });

  it("a running balance that contradicts the type column lowers confidence", () => {
    const records = [
      ["Date", "Description", "Amount", "Type", "Balance"],
      ["01/13/2026", "Paycheck", "100.00", "Deposit", "900.00"],
      ["01/14/2026", "Rent", "50.00", "Withdrawal", "950.00"],
      ["01/15/2026", "Coffee", "5.00", "Withdrawal", "955.00"],
    ];
    const guess = guessMapping(records, "bank");
    expect(guess.confidence).toBe("low");
    expect(guess.reasons.join(" ")).toMatch(/running balance/);
  });
});

describe("type words are read from every row, not a sample", () => {
  it("a Fee first seen after row 600 is money out", () => {
    const records = [
      HEADER,
      ...Array.from({ length: 600 }, (_, i) => [
        `01/${String((i % 28) + 1).padStart(2, "0")}/2026`,
        `Row ${i}`,
        "10.00",
        i % 2 === 0 ? "Deposit" : "Withdrawal",
      ]),
      ["01/28/2026", "Annual service", "95.00", "Fee"],
    ];
    const { guess, amounts: got } = amounts(records, "bank");
    expect(guess.mapping.amount).toMatchObject({ mode: "amountWithType", debitWords: ["withdrawal", "fee"] });
    expect(got.at(-1)).toBe(-9500n);
  });
});
