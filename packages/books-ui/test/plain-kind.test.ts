import { describe, expect, test } from "vitest";
import { findRetiredWords } from "../src/help/retired";
import { plainKind } from "../src/screens/transactions/EntryPanel";

describe("the entry panel's Type row", () => {
  test("says the card, not the bank's debit or credit", () => {
    expect(plainKind("debitCardTransaction")).toBe("Debit card");
    expect(plainKind("creditCardTransaction")).toBe("Credit card");
    expect(plainKind("outgoingDebit")).toBe("Money out");
    expect(plainKind("incomingCredit")).toBe("Money in");
  });

  test("any other kind is spaced out, and none of the answers uses a retired word", () => {
    expect(plainKind("externalTransfer")).toBe("External transfer");
    expect(plainKind("constructor")).toBe("Constructor");
    for (const kind of [
      "debitCardTransaction",
      "creditCardTransaction",
      "creditCardPayment",
      "creditCardCredit",
      "outgoingDebit",
      "incomingCredit",
      "ach",
    ]) {
      expect(findRetiredWords(plainKind(kind))).toEqual([]);
    }
  });
});
