import type { EntryDetail, LedgerNode } from "../../src/index";

function ledger(id: string, sortCode: string, name: string, type: LedgerNode["type"]): LedgerNode {
  return {
    id,
    companyId: "co-working",
    sortCode,
    name,
    type,
    subType: null,
    normalSide: type === "asset" || type === "expense" ? "debit" : "credit",
    parentId: null,
    requiredPurpose: null,
    financialAccountType: null,
    isRequired: false,
    reportCashFlow: false,
    archived: false,
    extBooksId: null,
    openingBalanceCents: "0",
    balanceCents: "0",
    children: [],
  };
}

export const TWO_LINE_LEDGERS: LedgerNode[] = [
  ledger("checking", "10100", "Checking", "asset"),
  ledger("office", "60200", "Office supplies", "expense"),
  ledger("meals", "60300", "Meals", "expense"),
  ledger("travel", "60400", "Travel", "expense"),
];

const line = (id: string, ledgerId: string, code: string, name: string, cents: string, bank: string | null) => ({
  id,
  ledgerId,
  ledgerName: name,
  ledgerCode: code,
  amountCents: cents,
  memo: null,
  bankTransactionId: bank,
  tags: [],
});

/** A locked Nov 14, 2025 card charge split across two categories: Office supplies $45.00 and Meals $12.00. */
export const TWO_LINE_ENTRY: EntryDetail = {
  entry: {
    id: "x1",
    date: "2025-11-14",
    at: null,
    description: "Staples and lunch",
    creationSource: "transaction",
    reviewStatus: "reviewed",
    badge: "auto",
    isOpeningBalance: false,
    priorPeriodCorrection: false,
    correctsEntryId: null,
    locked: true,
  },
  lines: [
    line("l1", "office", "60200", "Office supplies", "4500", null),
    line("l2", "meals", "60300", "Meals", "1200", null),
    line("l3", "checking", "10100", "Checking", "-5700", "bt-x1"),
  ],
  bankTransactions: [],
  autocat: null,
  history: [],
  attachments: [],
  invoicePayments: [],
  tags: [],
};

/**
 * What today's debit/credit editor sent for this entry with Travel picked on both lines and the note "Both were
 * travel": captured from the editor before the plain form existed (Task 10; the capture is in its report).
 */
export const OLD_EDITOR_PAYLOAD = {
  correctsEntryId: "x1",
  date: "2026-01-01",
  lines: [
    { ledgerId: "office", amountCents: "-4500" },
    { ledgerId: "travel", amountCents: "4500" },
    { ledgerId: "meals", amountCents: "-1200" },
    { ledgerId: "travel", amountCents: "1200" },
  ],
  note: "Both were travel",
};
