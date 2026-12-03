import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase } from "../src/db/client.ts";
import {
  type ArPayment,
  auditLog,
  bankTransactions,
  companies,
  customers,
  invoiceLines,
  invoices,
  journalEntries,
  journalLines,
  lineTags,
  paymentApplications,
  sourceAccounts,
  tags,
} from "../src/db/schema.ts";
import { uncategorizedLedger } from "../src/import/uncategorized.ts";
import {
  allocatePayment,
  type BooksDb,
  createCompany,
  deleteManualEntry,
  deleteTag,
  EntryValidationError,
  InvoiceMatchError,
  importMercuryExport,
  invoiceDetail,
  listInvoices,
  listTags,
  listTransactions,
  matchInvoicePayment,
  NotFoundError,
  postBatch,
  postEntry,
  previewInvoiceMatch,
  recategorizeEntry,
  setEntryTags,
  suggestDeposits,
  undoBatch,
  unmatchedDeposits,
  unmatchInvoicePayment,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb, withFixtureCopy } from "./helpers.ts";
import { booksFor, ledgerByCode, row } from "./import-helpers.ts";

interface Scene {
  db: BooksDb;
  companyId: string;
  checking: { id: string; ledgerId: string };
  card: { id: string; ledgerId: string };
  sales: string;
  uncat: string;
}

const open: BooksDb[] = [];
afterEach(async () => {
  for (const db of open.splice(0)) await closeDatabase(db);
});

/** The mini export imported as the working books (closed through 2025-12-31), with an Uncategorized Cash Inflow. */
async function scene(kind: "working" | "mirror" = "working"): Promise<Scene> {
  const db = await newTestDb();
  open.push(db);
  const { id: companyId } = await createCompany(db, { name: "Match Co", booksStartDate: "2025-01-01", kind });
  await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId, mode: kind, actor: "test" });
  const account = async (name: string) => {
    const [a] = await db
      .select({ id: sourceAccounts.id, ledgerId: sourceAccounts.ledgerId })
      .from(sourceAccounts)
      .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.name, name)));
    if (!a?.ledgerId) throw new Error(`fixture changed: no account ${name}`);
    return { id: a.id, ledgerId: a.ledgerId };
  };
  const uncat =
    kind === "working"
      ? await db.transaction((tx) => uncategorizedLedger(tx, companyId, "uncatInflow", "test"))
      : await ledgerByCode(db, companyId, "59900");
  return {
    db,
    companyId,
    checking: await account("Mercury Checking"),
    card: await account("Mercury Credit"),
    sales: await ledgerByCode(db, companyId, "41000"),
    uncat,
  };
}

interface InvoiceSpec {
  grossCents: bigint;
  lines: { description: string; ledgerId: string | null; amountCents: bigint }[];
  number?: string;
  customer?: string;
  issueDate?: string;
  dueDate?: string;
  status?: string;
  arStatus?: string;
  arPayments?: ArPayment[];
}

/** An open invoice issued 2026-02-01, due 2026-03-01 (unless given), with `lines` in this order. */
async function addOpenInvoice(db: BooksDb, companyId: string, spec: InvoiceSpec): Promise<string> {
  const customerId = crypto.randomUUID();
  await db.insert(customers).values({ id: customerId, companyId, name: spec.customer ?? "Bright Co" });
  const id = crypto.randomUUID();
  await db.insert(invoices).values({
    id,
    companyId,
    referenceNumber: spec.number ?? "INV-0002",
    customerId,
    effectiveDate: spec.issueDate ?? "2026-02-01",
    dueDate: spec.dueDate ?? "2026-03-01",
    status: spec.status ?? "open",
    grossCents: spec.grossCents,
    remainingCents: spec.grossCents,
    arStatus: spec.arStatus ?? null,
    arPayments: spec.arPayments ?? null,
    extArId: spec.arStatus ? `ar-${id}` : null,
  });
  if (spec.lines.length > 0) {
    await db.insert(invoiceLines).values(spec.lines.map((l, i) => ({ companyId, invoiceId: id, sortOrder: i, ...l })));
  }
  return id;
}

interface DepositSpec {
  date: string;
  cents: bigint;
  counterparty?: string;
  extBankId?: string;
  /** The deposit's other line(s); default: all of it on Uncategorized Cash Inflow. */
  lines?: { ledgerId: string; amountCents: bigint }[];
  account?: { id: string; ledgerId: string };
  method?: string;
}

/** A bank-feed deposit (as the sync or the export leaves one) on Checking; returns its bank transaction and entry. */
async function addDeposit(s: Scene, d: DepositSpec): Promise<{ bankTransactionId: string; entryId: string }> {
  const bankTransactionId = crypto.randomUUID();
  const account = d.account ?? s.checking;
  await s.db.insert(bankTransactions).values({
    id: bankTransactionId,
    companyId: s.companyId,
    sourceAccountId: account.id,
    extBankId: d.extBankId ?? null,
    amountCents: d.cents,
    postedAt: new Date(`${d.date}T12:00:00Z`),
    description: d.counterparty ?? "DEPOSIT",
    counterparty: d.counterparty ?? null,
  });
  const others = d.lines ?? [{ ledgerId: s.uncat, amountCents: -d.cents }];
  const { id: entryId } = await postEntry(
    s.db,
    s.companyId,
    {
      date: d.date,
      description: d.counterparty ?? "Deposit",
      creationSource: "transaction",
      ...(d.method ? { categorizationMethod: d.method } : {}),
      lines: [{ ledgerId: account.ledgerId, amountCents: d.cents, bankTransactionId }, ...others],
    },
    "test",
  );
  return { bankTransactionId, entryId };
}

async function invoiceRow(db: BooksDb, id: string) {
  const [row] = await db.select().from(invoices).where(eq(invoices.id, id));
  if (!row) throw new Error("no invoice");
  return row;
}

async function categoryLines(db: BooksDb, entryId: string) {
  const rows = await db
    .select({
      ledgerId: journalLines.ledgerId,
      amountCents: journalLines.amountCents,
      bank: journalLines.bankTransactionId,
    })
    .from(journalLines)
    .where(eq(journalLines.journalEntryId, entryId))
    .orderBy(asc(journalLines.sortOrder));
  return rows.filter((r) => r.bank === null).map(({ ledgerId, amountCents }) => ({ ledgerId, amountCents }));
}

async function entryMethod(db: BooksDb, entryId: string) {
  const [e] = await db
    .select({ method: journalEntries.categorizationMethod })
    .from(journalEntries)
    .where(eq(journalEntries.id, entryId));
  return e?.method;
}

const applicationsOf = (db: BooksDb, invoiceId: string) =>
  db.select().from(paymentApplications).where(eq(paymentApplications.invoiceId, invoiceId));

async function rejectCode(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof InvoiceMatchError || e instanceof EntryValidationError) return e.code;
    if (e instanceof NotFoundError) return e.code;
    throw e;
  }
  throw new Error("expected a refusal");
}

/** What Mercury's reversal leaves (`applyMercuryChange` → `reverse`): an entry negating every line, no bank link. */
async function reverseDeposit(s: Scene, d: { entryId: string }, date: string): Promise<void> {
  const lines = await s.db
    .select({ ledgerId: journalLines.ledgerId, amountCents: journalLines.amountCents })
    .from(journalLines)
    .where(eq(journalLines.journalEntryId, d.entryId));
  await postEntry(
    s.db,
    s.companyId,
    {
      date,
      description: "Reversal: Deposit (Mercury says reversed)",
      creationSource: "correction",
      correctsEntryId: d.entryId,
      lines: lines.map((l) => ({ ledgerId: l.ledgerId, amountCents: -l.amountCents })),
    },
    "test",
  );
}

const ONE_LINE = (s: Scene, cents: bigint) => ({
  grossCents: cents,
  lines: [{ description: "Design", ledgerId: s.sales, amountCents: cents }],
});

describe("allocatePayment (pure)", () => {
  it("uses the exact line amounts when the payment equals their total, credit lines included", () => {
    expect(allocatePayment(90000n, [100000n, -10000n, 0n])).toEqual([100000n, -10000n, 0n]);
  });

  it("spreads a partial payment pro rata by largest remainder, ties to the earlier line", () => {
    expect(allocatePayment(100000n, [100000n, 100000n, 100000n])).toEqual([33334n, 33333n, 33333n]);
    expect(allocatePayment(1n, [100000n, 100000n, 100000n])).toEqual([1n, 0n, 0n]);
    expect(allocatePayment(5000n, [3000n, 7000n])).toEqual([1500n, 3500n]);
  });

  it("refuses a partial payment over a zero or negative line", () => {
    expect(() => allocatePayment(100n, [1000n, -10n])).toThrow(InvoiceMatchError);
    expect(() => allocatePayment(100n, [1000n, 0n])).toThrow(InvoiceMatchError);
  });
});

describe("suggestions", () => {
  it("a deposit equal to the remaining amount is suggested first with amountEqualsRemaining", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 120000n));
    const partial = await addDeposit(s, { date: "2026-02-20", cents: 50000n });
    const exact = await addDeposit(s, { date: "2026-02-10", cents: 120000n });
    await addDeposit(s, { date: "2026-02-11", cents: 130000n }); // more than remaining: never a candidate
    await addDeposit(s, { date: "2026-01-20", cents: 120000n }); // more than 7 days before the issue date
    const got = await suggestDeposits(s.db, s.companyId, invoiceId);
    expect(got.map((c) => c.bankTransactionId)).toEqual([exact.bankTransactionId, partial.bankTransactionId]);
    expect(got[0]).toMatchObject({
      entryId: exact.entryId,
      date: "2026-02-10",
      accountName: "Mercury Checking",
      amountCents: 120000n,
      score: 0.6,
      reasons: ["amountEqualsRemaining"],
    });
    expect(got[1]).toMatchObject({ score: 0.4, reasons: ["amountWithinRemaining", "nearDueDate"] });
  });

  it("names the customer when the counterparty or description is like it", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 120000n), customer: "Bright Co LLC" });
    const named = await addDeposit(s, { date: "2026-02-05", cents: 120000n, counterparty: "BRIGHT CO LLC" });
    const got = await suggestDeposits(s.db, s.companyId, invoiceId);
    expect(got[0]).toMatchObject({
      bankTransactionId: named.bankTransactionId,
      score: 0.9,
      reasons: ["amountEqualsRemaining", "nameMatches"],
    });
  });

  it("a deposit Mercury linked to a synced invoice ranks first with mercuryMatched and is not applied until matched", async () => {
    const s = await scene();
    const exact = await addDeposit(s, { date: "2026-02-28", cents: 120000n, counterparty: "Bright Co" });
    const linked = await addDeposit(s, { date: "2026-02-10", cents: 60000n, extBankId: "mx-txn-9" });
    const payment = { id: "p-9", amountCents: "60000", appliedDate: "2026-02-10", type: "transaction" };
    const invoiceId = await addOpenInvoice(s.db, s.companyId, {
      ...ONE_LINE(s, 120000n),
      arStatus: "Paid",
      arPayments: [{ ...payment, transactionId: "mx-txn-9" }],
    });
    const got = await suggestDeposits(s.db, s.companyId, invoiceId);
    expect(got.map((c) => c.bankTransactionId)).toEqual([linked.bankTransactionId, exact.bankTransactionId]);
    expect(got[0]).toMatchObject({ score: 1.3, reasons: ["mercuryMatched", "amountWithinRemaining"] });
    expect(await invoiceRow(s.db, invoiceId)).toMatchObject({ remainingCents: 120000n, status: "open" });
    expect(await applicationsOf(s.db, invoiceId)).toEqual([]);
    expect(await categoryLines(s.db, linked.entryId)).toEqual([{ ledgerId: s.uncat, amountCents: -60000n }]);
  });

  it("a closed-period deposit is never suggested", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 50000n), issueDate: "2025-06-01" });
    // The export's E2 (2025-06-10, 500.00) is in the closed year: neither it nor a new closed deposit is offered.
    await s.db.update(companies).set({ closeDate: null }).where(eq(companies.id, s.companyId));
    await addDeposit(s, { date: "2025-12-20", cents: 50000n });
    await s.db.update(companies).set({ closeDate: "2025-12-31" }).where(eq(companies.id, s.companyId));
    expect(await suggestDeposits(s.db, s.companyId, invoiceId)).toEqual([]);
  });

  it("a deposit already applied is not suggested", async () => {
    const s = await scene();
    const first = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const second = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 50000n), number: "INV-0003" });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 50000n });
    expect(await suggestDeposits(s.db, s.companyId, second)).toHaveLength(1);
    await matchInvoicePayment(s.db, s.companyId, { invoiceId: first, bankTransactionId: d.bankTransactionId }, "test");
    expect(await suggestDeposits(s.db, s.companyId, second)).toEqual([]);
  });

  it("only deposits whose other lines are on Uncategorized Cash Inflow or revenue, never cards or outflows", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const owner = await ledgerByCode(s.db, s.companyId, "32200");
    const revenue = await addDeposit(s, {
      date: "2026-02-10",
      cents: 50000n,
      lines: [{ ledgerId: s.sales, amountCents: -50000n }],
    });
    await addDeposit(s, { date: "2026-02-11", cents: 50000n, lines: [{ ledgerId: owner, amountCents: -50000n }] });
    await addDeposit(s, { date: "2026-02-12", cents: 50000n, account: s.card });
    await addDeposit(s, { date: "2026-02-13", cents: -50000n, lines: [{ ledgerId: s.uncat, amountCents: 50000n }] });
    const got = await suggestDeposits(s.db, s.companyId, invoiceId);
    expect(got.map((c) => c.bankTransactionId)).toEqual([revenue.bankTransactionId]);
  });

  it("a cancelled invoice (Mercury Cancelled, even when the books say open) gets no suggestions and no match", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 50000n), arStatus: "Cancelled" });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 50000n });
    expect(await suggestDeposits(s.db, s.companyId, invoiceId)).toEqual([]);
    const [deposit] = await unmatchedDeposits(s.db, s.companyId, {});
    expect(deposit?.bestInvoice).toBeNull();
    expect(await listInvoices(s.db, s.companyId, { open: true })).toEqual([]);
    const input = { invoiceId, bankTransactionId: d.bankTransactionId };
    expect(await rejectCode(matchInvoicePayment(s.db, s.companyId, input, "test"))).toBe("INVOICE_NOT_OPEN");
  });

  it("a deposit Mercury reversed is neither suggested nor listed as unmatched", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    // The bounced ACH and its re-sent payment tie on score; the older, bounced one must not be offered.
    const bounced = await addDeposit(s, { date: "2026-02-10", cents: 50000n, counterparty: "Bright Co" });
    const resent = await addDeposit(s, { date: "2026-02-17", cents: 50000n, counterparty: "Bright Co" });
    await reverseDeposit(s, bounced, "2026-02-12");
    const suggested = await suggestDeposits(s.db, s.companyId, invoiceId);
    expect(suggested.map((c) => c.bankTransactionId)).toEqual([resent.bankTransactionId]);
    const unmatched = await unmatchedDeposits(s.db, s.companyId, {});
    expect(unmatched.map((d) => d.bankTransactionId)).toEqual([resent.bankTransactionId]);
  });

  it("unmatchedDeposits lists open-period unmatched deposits, each with its best open invoice", async () => {
    const s = await scene();
    const small = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 50000n), number: "INV-0010" });
    await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 90000n), number: "INV-0011" });
    const a = await addDeposit(s, { date: "2026-02-10", cents: 50000n });
    const b = await addDeposit(s, { date: "2026-03-10", cents: 200000n });
    const got = await unmatchedDeposits(s.db, s.companyId, { from: "2026-02-01", to: "2026-03-31" });
    expect(got.map((d) => d.bankTransactionId)).toEqual([b.bankTransactionId, a.bankTransactionId]);
    expect(got[0]?.bestInvoice).toBeNull();
    expect(got[1]?.bestInvoice).toEqual({ invoiceId: small, number: "INV-0010", score: 0.6 });
    expect(await unmatchedDeposits(s.db, s.companyId, { to: "2026-02-28" })).toHaveLength(1);
    expect(await rejectCode(unmatchedDeposits(s.db, s.companyId, { from: "Feb 1" }))).toBe("INVALID_DATE");
  });
});

describe("match", () => {
  it("matching books the deposit to the invoice line's ledger with the Matched badge", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 120000n));
    const d = await addDeposit(s, { date: "2026-02-10", cents: 120000n });
    const { applicationId } = await matchInvoicePayment(
      s.db,
      s.companyId,
      { invoiceId, bankTransactionId: d.bankTransactionId },
      "test",
    );
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.sales, amountCents: -120000n }]);
    const { rows } = await listTransactions(s.db, s.companyId, { from: "2026-02-10", to: "2026-02-10" });
    const row = rows.find((r) => r.bankTransactionId === d.bankTransactionId);
    expect(row?.badge).toBe("matched");
    // The grid locks a paying deposit's category and links its invoice.
    expect(row?.paidInvoice).toEqual({ invoiceId, number: "INV-0002" });
    expect(
      rows.filter((r) => r.bankTransactionId !== d.bankTransactionId).map((r) => r.paidInvoice),
    ).not.toContainEqual(expect.anything());
    expect(await invoiceRow(s.db, invoiceId)).toMatchObject({ status: "paid", remainingCents: 0n });
    const [app] = await applicationsOf(s.db, invoiceId);
    expect(app).toMatchObject({
      id: applicationId,
      method: "user",
      journalEntryId: d.entryId,
      matchedCents: 120000n,
      priorMethod: null,
      priorStatus: "open",
      priorLines: [{ ledgerId: s.uncat, amountCents: "-120000", memo: null, tagIds: [] }],
    });
    const detail = await invoiceDetail(s.db, s.companyId, invoiceId);
    expect(detail.payments).toEqual([
      {
        applicationId,
        method: "user",
        date: "2026-02-10",
        entryId: d.entryId,
        amountCents: 120000n,
        locked: false,
        unmatchable: null,
      },
    ]);
  });

  it("a partial payment spreads over two lines by largest remainder", async () => {
    const s = await scene();
    const lines = ["A", "B", "C"].map((description) => ({ description, ledgerId: s.sales, amountCents: 100000n }));
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { grossCents: 300000n, lines });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 100000n });
    await matchInvoicePayment(s.db, s.companyId, { invoiceId, bankTransactionId: d.bankTransactionId }, "test");
    const got = await categoryLines(s.db, d.entryId);
    expect(got.map((l) => l.amountCents)).toEqual([-33334n, -33333n, -33333n]);
    expect(got.reduce((sum, l) => sum + l.amountCents, 0n)).toBe(-100000n);
    expect(await invoiceRow(s.db, invoiceId)).toMatchObject({ status: "open", remainingCents: 200000n });
  });

  it("a 0.01 partial over three lines posts one line (zero allocations dropped)", async () => {
    const s = await scene();
    const lines = ["A", "B", "C"].map((description) => ({ description, ledgerId: s.sales, amountCents: 100000n }));
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { grossCents: 300000n, lines });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 1n });
    await matchInvoicePayment(s.db, s.companyId, { invoiceId, bankTransactionId: d.bankTransactionId }, "test");
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.sales, amountCents: -1n }]);
  });

  it("an invoice with a credit line can only be matched in full", async () => {
    const s = await scene();
    const lines = [
      { description: "Work", ledgerId: s.sales, amountCents: 100000n },
      { description: "Discount", ledgerId: s.sales, amountCents: -10000n },
    ];
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { grossCents: 90000n, lines });
    const part = await addDeposit(s, { date: "2026-02-10", cents: 40000n });
    const full = await addDeposit(s, { date: "2026-02-11", cents: 90000n });
    const input = { invoiceId, bankTransactionId: part.bankTransactionId };
    expect(await rejectCode(matchInvoicePayment(s.db, s.companyId, input, "test"))).toBe(
      "PARTIAL_NEEDS_POSITIVE_LINES",
    );
    await matchInvoicePayment(s.db, s.companyId, { invoiceId, bankTransactionId: full.bankTransactionId }, "test");
    expect(await categoryLines(s.db, full.entryId)).toEqual([
      { ledgerId: s.sales, amountCents: -100000n },
      { ledgerId: s.sales, amountCents: 10000n },
    ]);
  });

  it("matching more than the remaining amount is refused", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const d = await addDeposit(s, { date: "2026-02-10", cents: 50001n });
    const input = { invoiceId, bankTransactionId: d.bankTransactionId };
    expect(await rejectCode(matchInvoicePayment(s.db, s.companyId, input, "test"))).toBe("AMOUNT_EXCEEDS_REMAINING");
    expect(await applicationsOf(s.db, invoiceId)).toEqual([]);
  });

  it("a line with no ledger needs one picked; the pick is kept on the invoice line", async () => {
    const s = await scene();
    const lines = [
      { description: "Work", ledgerId: s.sales, amountCents: 100000n },
      { description: "Sales tax", ledgerId: null, amountCents: 8000n },
    ];
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { grossCents: 108000n, lines });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 108000n });
    const input = { invoiceId, bankTransactionId: d.bankTransactionId };
    expect(await rejectCode(matchInvoicePayment(s.db, s.companyId, input, "test"))).toBe("LINE_NEEDS_LEDGER");
    const other = await ledgerByCode(s.db, s.companyId, "41000");
    await matchInvoicePayment(s.db, s.companyId, { ...input, ledgerForUnmapped: other }, "test");
    expect(await categoryLines(s.db, d.entryId)).toEqual([
      { ledgerId: s.sales, amountCents: -100000n },
      { ledgerId: other, amountCents: -8000n },
    ]);
    const detail = await invoiceDetail(s.db, s.companyId, invoiceId);
    expect(detail.lines).toEqual([
      { description: "Work", ledgerId: s.sales, ledgerName: "Sales Revenue", amountCents: 100000n },
      { description: "Sales tax", ledgerId: other, ledgerName: "Sales Revenue", amountCents: 8000n },
    ]);
    // The pick changes the invoice for good (unmatch keeps it), so the match's audit row records it.
    const [audit] = await s.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "invoice.match")));
    expect(audit?.after).toMatchObject({
      ledgerForUnmapped: { ledgerId: other, lines: [{ description: "Sales tax", before: null, after: other }] },
    });
  });

  it("a picked ledger of another business is UNKNOWN_LEDGER, whether or not a line needs one; its own are as before", async () => {
    const s = await scene();
    const { id: otherId } = await createCompany(s.db, {
      name: "Other",
      booksStartDate: "2025-01-01",
      chart: "starter",
    });
    const theirs = await ledgerByCode(s.db, otherId, "43600");
    const own = { description: "Work", ledgerId: s.sales, amountCents: 100000n };
    const none = { description: "Sales tax", ledgerId: null, amountCents: 8000n };
    const mapped = await addOpenInvoice(s.db, s.companyId, { grossCents: 100000n, lines: [own] });
    const unmapped = await addOpenInvoice(s.db, s.companyId, { grossCents: 108000n, lines: [own, none] });
    const full = await addDeposit(s, { date: "2026-02-10", cents: 100000n });
    const taxed = await addDeposit(s, { date: "2026-02-11", cents: 108000n });
    const match = (invoiceId: string, bankTransactionId: string, ledgerForUnmapped: string) =>
      matchInvoicePayment(s.db, s.companyId, { invoiceId, bankTransactionId, ledgerForUnmapped }, "test");
    for (const foreign of [theirs, "nope"]) {
      expect(await rejectCode(match(mapped, full.bankTransactionId, foreign))).toBe("UNKNOWN_LEDGER");
      expect(await rejectCode(match(unmapped, taxed.bankTransactionId, foreign))).toBe("UNKNOWN_LEDGER");
    }
    expect(await applicationsOf(s.db, mapped)).toEqual([]);
    // Its own ledger that isn't revenue: refused where a line needs one, ignored where none does.
    const bank = await ledgerByCode(s.db, s.companyId, "1101");
    expect(await rejectCode(match(unmapped, taxed.bankTransactionId, bank))).toBe("LINE_NEEDS_LEDGER");
    await match(mapped, full.bankTransactionId, bank);
    expect(await categoryLines(s.db, full.entryId)).toEqual([{ ledgerId: s.sales, amountCents: -100000n }]);
  });

  it("a $0 line with no ledger asks for none on a full payment (nothing is booked to it)", async () => {
    const s = await scene();
    const lines = [
      { description: "Work", ledgerId: s.sales, amountCents: 120000n },
      { description: "Note", ledgerId: null, amountCents: 0n },
    ];
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { grossCents: 120000n, lines });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 120000n });
    const input = { invoiceId, bankTransactionId: d.bankTransactionId };
    const preview = await previewInvoiceMatch(s.db, s.companyId, input);
    expect(preview).toMatchObject({ needsLedger: false, depositCents: 120000n, remainingCents: 120000n });
    expect(preview.lines).toEqual([
      { description: "Work", ledgerId: s.sales, ledgerName: "Sales Revenue", amountCents: 120000n },
    ]);
    await matchInvoicePayment(s.db, s.companyId, input, "test");
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.sales, amountCents: -120000n }]);
    // No pick was made, so the $0 line keeps no ledger.
    expect((await invoiceDetail(s.db, s.companyId, invoiceId)).lines[1]?.ledgerId).toBeNull();
  });

  it("a tiny sales-tax line with a zero share of a small partial payment asks for no ledger", async () => {
    const s = await scene();
    const lines = [
      { description: "Work", ledgerId: s.sales, amountCents: 100000n },
      { description: "Sales tax", ledgerId: null, amountCents: 1n },
    ];
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { grossCents: 100001n, lines });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 100n });
    const input = { invoiceId, bankTransactionId: d.bankTransactionId };
    const preview = await previewInvoiceMatch(s.db, s.companyId, input);
    expect(preview).toMatchObject({ needsLedger: false, lines: [{ ledgerId: s.sales, amountCents: 100n }] });
    await matchInvoicePayment(s.db, s.companyId, input, "test");
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.sales, amountCents: -100n }]);
  });

  it("the preview lists exactly what the match books, and refuses what the match refuses", async () => {
    const s = await scene();
    const lines = [
      { description: "A", ledgerId: s.sales, amountCents: 100000n },
      { description: "B", ledgerId: s.sales, amountCents: 100000n },
      { description: "Sales tax", ledgerId: null, amountCents: 100000n },
    ];
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { grossCents: 300000n, lines });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 100000n });
    const input = { invoiceId, bankTransactionId: d.bankTransactionId };
    const preview = await previewInvoiceMatch(s.db, s.companyId, input);
    expect(preview.needsLedger).toBe(true);
    expect(preview.lines.map((l) => l.amountCents)).toEqual([33334n, 33333n, 33333n]);
    const other = await ledgerByCode(s.db, s.companyId, "41000");
    await matchInvoicePayment(s.db, s.companyId, { ...input, ledgerForUnmapped: other }, "test");
    expect(await categoryLines(s.db, d.entryId)).toEqual(
      preview.lines.map((l) => ({ ledgerId: l.ledgerId ?? other, amountCents: -l.amountCents })),
    );
    expect(await rejectCode(previewInvoiceMatch(s.db, s.companyId, input))).toBe("ALREADY_MATCHED");
  });

  it("a deposit Mercury reversed is refused with DEPOSIT_REVERSED by the match and its preview, writing nothing", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const d = await addDeposit(s, { date: "2026-02-10", cents: 50000n });
    await reverseDeposit(s, d, "2026-02-12");
    const input = { invoiceId, bankTransactionId: d.bankTransactionId };
    expect(await rejectCode(previewInvoiceMatch(s.db, s.companyId, input))).toBe("DEPOSIT_REVERSED");
    expect(await rejectCode(matchInvoicePayment(s.db, s.companyId, input, "test"))).toBe("DEPOSIT_REVERSED");
    expect(await applicationsOf(s.db, invoiceId)).toEqual([]);
    expect((await invoiceRow(s.db, invoiceId)).remainingCents).toBe(50000n);
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.uncat, amountCents: -50000n }]);
  });

  it("refuses a non-deposit, a deposit already matched, and an unknown invoice or deposit", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 90000n));
    const other = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 90000n), number: "INV-0009" });
    const out = await addDeposit(s, {
      date: "2026-02-10",
      cents: -500n,
      lines: [{ ledgerId: s.uncat, amountCents: 500n }],
    });
    const cardRow = await addDeposit(s, { date: "2026-02-10", cents: 500n, account: s.card });
    const d = await addDeposit(s, { date: "2026-02-10", cents: 500n });
    const match = (inv: string, bt: string) =>
      rejectCode(matchInvoicePayment(s.db, s.companyId, { invoiceId: inv, bankTransactionId: bt }, "test"));
    expect(await match(invoiceId, out.bankTransactionId)).toBe("NOT_A_DEPOSIT");
    expect(await match(invoiceId, cardRow.bankTransactionId)).toBe("NOT_A_DEPOSIT");
    await matchInvoicePayment(s.db, s.companyId, { invoiceId, bankTransactionId: d.bankTransactionId }, "test");
    expect(await match(other, d.bankTransactionId)).toBe("ALREADY_MATCHED");
    expect(await match("no-such-invoice", d.bankTransactionId)).toBe("NOT_FOUND");
    expect(await match(other, "no-such-row")).toBe("NOT_FOUND");
  });
});

describe("unmatch", () => {
  async function matched(s: Scene, opts: { method?: string; tagged?: boolean; status?: string } = {}) {
    const invoiceId = await addOpenInvoice(s.db, s.companyId, {
      ...ONE_LINE(s, 50000n),
      ...(opts.status ? { status: opts.status } : {}),
    });
    const d = await addDeposit(s, {
      date: "2026-02-10",
      cents: 50000n,
      ...(opts.method ? { method: opts.method } : {}),
    });
    let tagId: string | null = null;
    if (opts.tagged) {
      tagId = crypto.randomUUID();
      await s.db.insert(tags).values({ id: tagId, companyId: s.companyId, name: "Client A" });
      const [line] = await s.db
        .select({ id: journalLines.id })
        .from(journalLines)
        .where(and(eq(journalLines.journalEntryId, d.entryId), eq(journalLines.ledgerId, s.uncat)));
      await s.db.insert(lineTags).values({ companyId: s.companyId, journalLineId: line?.id ?? "", tagId });
    }
    const { applicationId } = await matchInvoicePayment(
      s.db,
      s.companyId,
      { invoiceId, bankTransactionId: d.bankTransactionId },
      "test",
    );
    return { invoiceId, applicationId, tagId, ...d };
  }

  it("unmatching restores the previous category, method and status", async () => {
    const s = await scene();
    const m = await matched(s, { method: "rule", tagged: true, status: "overdue" });
    expect(await entryMethod(s.db, m.entryId)).toBe("matched");
    await unmatchInvoicePayment(s.db, s.companyId, m.applicationId, "test");
    expect(await categoryLines(s.db, m.entryId)).toEqual([{ ledgerId: s.uncat, amountCents: -50000n }]);
    expect(await entryMethod(s.db, m.entryId)).toBe("rule");
    expect(await invoiceRow(s.db, m.invoiceId)).toMatchObject({ status: "overdue", remainingCents: 50000n });
    expect(await applicationsOf(s.db, m.invoiceId)).toEqual([]);
    const tagged = await s.db
      .select({ tagId: lineTags.tagId })
      .from(lineTags)
      .innerJoin(journalLines, eq(journalLines.id, lineTags.journalLineId))
      .where(eq(journalLines.journalEntryId, m.entryId));
    expect(tagged).toEqual([{ tagId: m.tagId }]);
    expect(await suggestDeposits(s.db, s.companyId, m.invoiceId)).toHaveLength(1);
  });

  it("a tag kept only by a matched deposit's prior lines stays in use until the unmatch puts it back", async () => {
    const s = await scene();
    const m = await matched(s, { tagged: true });
    const tagId = m.tagId ?? "";
    const carried = () =>
      s.db
        .select({ tagId: lineTags.tagId })
        .from(lineTags)
        .innerJoin(journalLines, eq(journalLines.id, lineTags.journalLineId))
        .where(eq(journalLines.journalEntryId, m.entryId));
    const usage = async () =>
      (await listTags(s.db, s.companyId)).groups.flatMap((g) => g.tags).find((t) => t.id === tagId)?.usageCount;
    // Tags are the entry's: the Sales line the match books keeps the deposit's tag (Task 15 fix round 1, I1).
    expect(await carried()).toEqual([{ tagId }]);
    // Taken off the deposit while matched, only the kept prior lines still use it.
    await setEntryTags(s.db, s.companyId, { entryIds: [m.entryId], remove: [tagId] }, "test");
    expect(await carried()).toEqual([]);
    expect(await usage()).toBe(1);
    await expect(deleteTag(s.db, s.companyId, tagId, "test")).rejects.toMatchObject({ code: "TAG_IN_USE" });
    await unmatchInvoicePayment(s.db, s.companyId, m.applicationId, "test");
    expect(await carried()).toEqual([{ tagId }]);
    expect(await usage()).toBe(1);
  });

  it("unmatch succeeds through the MATCHED_TO_INVOICE guard, and a failure in the restore leaves the application", async () => {
    const s = await scene();
    const m = await matched(s);
    await s.db
      .update(paymentApplications)
      .set({ priorLines: [{ ledgerId: "no-such-ledger", amountCents: "-50000", memo: null, tagIds: [] }] })
      .where(eq(paymentApplications.id, m.applicationId));
    expect(await rejectCode(unmatchInvoicePayment(s.db, s.companyId, m.applicationId, "test"))).toBe("UNKNOWN_LEDGER");
    expect(await applicationsOf(s.db, m.invoiceId)).toHaveLength(1);
    expect(await invoiceRow(s.db, m.invoiceId)).toMatchObject({ status: "paid", remainingCents: 0n });
    await s.db
      .update(paymentApplications)
      .set({ priorLines: [{ ledgerId: s.uncat, amountCents: "-50000", memo: null, tagIds: [] }] })
      .where(eq(paymentApplications.id, m.applicationId));
    await unmatchInvoicePayment(s.db, s.companyId, m.applicationId, "test");
    expect(await categoryLines(s.db, m.entryId)).toEqual([{ ledgerId: s.uncat, amountCents: -50000n }]);
  });

  it("unmatching an imported 2026 application books the deposit to Uncategorized Cash Inflow", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 50000n), status: "paid" });
    await s.db.update(invoices).set({ remainingCents: 0n }).where(eq(invoices.id, invoiceId));
    const d = await addDeposit(s, {
      date: "2026-02-10",
      cents: 50000n,
      method: "llmClassifier",
      lines: [{ ledgerId: s.sales, amountCents: -50000n }],
    });
    const bankLine = await bankLineOf(s.db, d.entryId);
    const [app] = await s.db
      .insert(paymentApplications)
      .values({ companyId: s.companyId, invoiceId, journalLineId: bankLine, matchedCents: 50000n, status: "applied" })
      .returning();
    expect(app?.method).toBe("import");
    await unmatchInvoicePayment(s.db, s.companyId, app?.id ?? "", "test");
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.uncat, amountCents: -50000n }]);
    expect(await entryMethod(s.db, d.entryId)).toBeNull();
    // F8: an imported application had no prior status; owed again means open.
    expect(await invoiceRow(s.db, invoiceId)).toMatchObject({ status: "open", remainingCents: 50000n });
  });

  it("a deposit carrying two imported applications is refused with SHARED_DEPOSIT before anything changes", async () => {
    const s = await scene();
    const a = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 30000n), status: "paid" });
    const b = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 20000n), number: "INV-0003", status: "paid" });
    await s.db.update(invoices).set({ remainingCents: 0n }).where(eq(invoices.companyId, s.companyId));
    const d = await addDeposit(s, {
      date: "2026-02-10",
      cents: 50000n,
      lines: [{ ledgerId: s.sales, amountCents: -50000n }],
    });
    const bankLine = await bankLineOf(s.db, d.entryId);
    const [appA, appB] = await s.db
      .insert(paymentApplications)
      .values([
        { companyId: s.companyId, invoiceId: a, journalLineId: bankLine, matchedCents: 30000n, status: "applied" },
        { companyId: s.companyId, invoiceId: b, journalLineId: bankLine, matchedCents: 20000n, status: "applied" },
      ])
      .returning();
    const audits = () => s.db.$count(auditLog, eq(auditLog.companyId, s.companyId));
    const before = await audits();
    for (const app of [appA, appB]) {
      expect(await rejectCode(unmatchInvoicePayment(s.db, s.companyId, app?.id ?? "", "test"))).toBe("SHARED_DEPOSIT");
    }
    expect(await applicationsOf(s.db, a)).toHaveLength(1);
    expect(await applicationsOf(s.db, b)).toHaveLength(1);
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.sales, amountCents: -50000n }]);
    expect(await invoiceRow(s.db, a)).toMatchObject({ status: "paid", remainingCents: 0n });
    expect(await audits()).toBe(before);
  });

  it("invoiceDetail says why a payment can't be unmatched: a shared deposit, or a closed period", async () => {
    const s = await scene();
    const a = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 30000n), status: "paid" });
    const b = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 20000n), number: "INV-0003", status: "paid" });
    const c = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 10000n), number: "INV-0004" });
    const shared = await addDeposit(s, {
      date: "2026-02-10",
      cents: 50000n,
      lines: [{ ledgerId: s.sales, amountCents: -50000n }],
    });
    const bankLine = await bankLineOf(s.db, shared.entryId);
    await s.db.insert(paymentApplications).values([
      { companyId: s.companyId, invoiceId: a, journalLineId: bankLine, matchedCents: 30000n, status: "applied" },
      { companyId: s.companyId, invoiceId: b, journalLineId: bankLine, matchedCents: 20000n, status: "applied" },
    ]);
    const single = await addDeposit(s, { date: "2026-02-11", cents: 10000n });
    await matchInvoicePayment(s.db, s.companyId, { invoiceId: c, bankTransactionId: single.bankTransactionId }, "test");
    const payment = async (invoiceId: string) => (await invoiceDetail(s.db, s.companyId, invoiceId)).payments[0];
    expect(await payment(a)).toMatchObject({ locked: false, unmatchable: { reason: "sharedDeposit" } });
    expect(await payment(b)).toMatchObject({ unmatchable: { reason: "sharedDeposit" } });
    expect(await payment(c)).toMatchObject({ locked: false, unmatchable: null });
    const [mini] = await s.db.select().from(invoices).where(eq(invoices.referenceNumber, "INV-0001"));
    expect(await payment(mini?.id ?? "")).toMatchObject({ locked: true, unmatchable: { reason: "closedPeriod" } });
  });

  it("refuses an application of another invoice when the invoice is named (404 for the route)", async () => {
    const s = await scene();
    const m = await matched(s);
    const other = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 100n), number: "INV-0009" });
    const p = unmatchInvoicePayment(s.db, s.companyId, m.applicationId, "test", { invoiceId: other });
    expect(await rejectCode(p)).toBe("NOT_FOUND");
    expect(await rejectCode(unmatchInvoicePayment(s.db, s.companyId, "nope", "test"))).toBe("NOT_FOUND");
    await unmatchInvoicePayment(s.db, s.companyId, m.applicationId, "test", { invoiceId: m.invoiceId });
    expect(await applicationsOf(s.db, m.invoiceId)).toEqual([]);
  });
});

async function bankLineOf(db: BooksDb, entryId: string): Promise<string> {
  const lines = await db.select().from(journalLines).where(eq(journalLines.journalEntryId, entryId));
  const bank = lines.find((l) => l.bankTransactionId !== null);
  if (!bank) throw new Error("no bank line");
  return bank.id;
}

describe("guards", () => {
  it("matching or unmatching a closed-period deposit is refused", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const d = await addDeposit(s, { date: "2026-02-10", cents: 50000n });
    const [mini] = await s.db.select().from(invoices).where(eq(invoices.referenceNumber, "INV-0001"));
    const [imported] = await applicationsOf(s.db, mini?.id ?? "");
    expect(imported?.method).toBe("import");
    expect(await rejectCode(unmatchInvoicePayment(s.db, s.companyId, imported?.id ?? "", "test"))).toBe(
      "CLOSED_PERIOD",
    );
    const { applicationId } = await matchInvoicePayment(
      s.db,
      s.companyId,
      { invoiceId, bankTransactionId: d.bankTransactionId },
      "test",
    );
    await s.db.update(companies).set({ closeDate: "2026-02-28" }).where(eq(companies.id, s.companyId));
    expect(await rejectCode(unmatchInvoicePayment(s.db, s.companyId, applicationId, "test"))).toBe("CLOSED_PERIOD");
    const late = await addOpenInvoice(s.db, s.companyId, { ...ONE_LINE(s, 50000n), number: "INV-0004" });
    await s.db.update(companies).set({ closeDate: null }).where(eq(companies.id, s.companyId));
    const d2 = await addDeposit(s, { date: "2026-02-11", cents: 50000n });
    await s.db.update(companies).set({ closeDate: "2026-02-28" }).where(eq(companies.id, s.companyId));
    const input = { invoiceId: late, bankTransactionId: d2.bankTransactionId };
    expect(await rejectCode(matchInvoicePayment(s.db, s.companyId, input, "test"))).toBe("CLOSED_PERIOD");
    const detail = await invoiceDetail(s.db, s.companyId, invoiceId);
    expect(detail.payments[0]?.locked).toBe(true);
  });

  it("recategorizing a matched deposit is refused with MATCHED_TO_INVOICE", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const d = await addDeposit(s, { date: "2026-02-10", cents: 50000n });
    await matchInvoicePayment(s.db, s.companyId, { invoiceId, bankTransactionId: d.bankTransactionId }, "test");
    const splits = [{ ledgerId: s.uncat, amountCents: -50000n }];
    expect(await rejectCode(recategorizeEntry(s.db, s.companyId, d.entryId, splits, "test"))).toBe(
      "MATCHED_TO_INVOICE",
    );
    expect(await categoryLines(s.db, d.entryId)).toEqual([{ ledgerId: s.sales, amountCents: -50000n }]);
  });

  it("a manual entry carrying a matched deposit can't be deleted until it is unmatched", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const bankTransactionId = crypto.randomUUID();
    await s.db.insert(bankTransactions).values({
      id: bankTransactionId,
      companyId: s.companyId,
      sourceAccountId: s.checking.id,
      amountCents: 50000n,
      description: "Typed-in deposit",
    });
    const { id: entryId } = await postEntry(
      s.db,
      s.companyId,
      {
        date: "2026-02-10",
        description: "Typed-in deposit",
        creationSource: "manual",
        lines: [
          { ledgerId: s.checking.ledgerId, amountCents: 50000n, bankTransactionId },
          { ledgerId: s.uncat, amountCents: -50000n },
        ],
      },
      "test",
    );
    await matchInvoicePayment(s.db, s.companyId, { invoiceId, bankTransactionId }, "test");
    expect(await rejectCode(deleteManualEntry(s.db, s.companyId, entryId, "test"))).toBe("MATCHED_TO_INVOICE");
  });

  it("a statement deposit that pays an invoice can't be undone with its batch until it is unmatched", async () => {
    const s = await scene();
    const books = await booksFor(s.db, s.companyId);
    try {
      const bank = await books.account("Bank", "checking");
      const batchId = await books.stage(bank.id, [row("2026-02-10", "BRIGHT CO PAYMENT", 50000n)]);
      await postBatch(s.db, s.companyId, batchId, "test");
      const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
      const [deposit] = await suggestDeposits(s.db, s.companyId, invoiceId);
      expect(deposit).toMatchObject({ accountName: "Bank", reasons: ["amountEqualsRemaining", "nameMatches"] });
      const input = { invoiceId, bankTransactionId: deposit?.bankTransactionId ?? "" };
      const { applicationId } = await matchInvoicePayment(s.db, s.companyId, input, "test");
      expect(await rejectCode(undoBatch(s.db, s.companyId, batchId, "test"))).toBe("MATCHED_TO_INVOICE");
      await unmatchInvoicePayment(s.db, s.companyId, applicationId, "test");
      expect(await undoBatch(s.db, s.companyId, batchId, "test")).toEqual({ removed: 1 });
    } finally {
      await books.close();
    }
  });

  it("the mirror refuses match and unmatch", async () => {
    const s = await scene("mirror");
    const [mini] = await s.db.select().from(invoices).where(eq(invoices.companyId, s.companyId));
    const [imported] = await applicationsOf(s.db, mini?.id ?? "");
    const bankTransactionId =
      (await s.db.select().from(bankTransactions).where(eq(bankTransactions.companyId, s.companyId)))[0]?.id ?? "";
    const input = { invoiceId: mini?.id ?? "", bankTransactionId };
    expect(await rejectCode(matchInvoicePayment(s.db, s.companyId, input, "test"))).toBe("READ_ONLY_COMPANY");
    expect(await rejectCode(unmatchInvoicePayment(s.db, s.companyId, imported?.id ?? "", "test"))).toBe(
      "READ_ONLY_COMPANY",
    );
  });

  it("match and unmatch are audited", async () => {
    const s = await scene();
    const invoiceId = await addOpenInvoice(s.db, s.companyId, ONE_LINE(s, 50000n));
    const d = await addDeposit(s, { date: "2026-02-10", cents: 50000n });
    const { applicationId } = await matchInvoicePayment(
      s.db,
      s.companyId,
      { invoiceId, bankTransactionId: d.bankTransactionId },
      "owner",
    );
    await unmatchInvoicePayment(s.db, s.companyId, applicationId, "owner");
    const rows = await s.db
      .select({
        action: auditLog.action,
        actor: auditLog.actor,
        entityId: auditLog.entityId,
        before: auditLog.before,
        after: auditLog.after,
      })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.entityType, "invoice")))
      .orderBy(asc(auditLog.id));
    expect(rows).toEqual([
      {
        action: "invoice.match",
        actor: "owner",
        entityId: invoiceId,
        before: { remainingCents: "50000", status: "open" },
        after: {
          applicationId,
          method: "user",
          bankTransactionId: d.bankTransactionId,
          entryId: d.entryId,
          amountCents: "50000",
          remainingCents: "0",
          status: "paid",
        },
      },
      {
        action: "invoice.unmatch",
        actor: "owner",
        entityId: invoiceId,
        before: {
          applicationId,
          method: "user",
          entryId: d.entryId,
          amountCents: "50000",
          remainingCents: "0",
          status: "paid",
        },
        after: { remainingCents: "50000", status: "open" },
      },
    ]);
    const recats = await s.db
      .select({ after: auditLog.after })
      .from(auditLog)
      .where(and(eq(auditLog.companyId, s.companyId), eq(auditLog.action, "entry.recategorize")));
    expect(recats.map((r) => (r.after as { reason: string }).reason)).toEqual(["invoicePayment", "invoiceUnmatch"]);
  });
});

describe("invoiceDetail", () => {
  it("an exported paid invoice shows its imported, locked payment and no Mercury section", async () => {
    const s = await scene();
    const [mini] = await s.db.select().from(invoices).where(eq(invoices.referenceNumber, "INV-0001"));
    const detail = await invoiceDetail(s.db, s.companyId, mini?.id ?? "");
    expect(detail.invoice).toMatchObject({ number: "INV-0001", status: "paid", balanceCents: 0n });
    expect(detail.lines).toEqual([
      { description: "Design services", ledgerId: s.sales, ledgerName: "Sales Revenue", amountCents: 50000n },
    ]);
    expect(detail.payments).toEqual([
      expect.objectContaining({ method: "import", date: "2025-06-10", amountCents: 50000n, locked: true }),
    ]);
    expect(detail.mercury).toBeNull();
  });

  it("a synced invoice carries Mercury's status and payments", async () => {
    const s = await scene();
    const payment = { id: "p-1", amountCents: "1000", appliedDate: "2026-02-03", type: "transaction" };
    const invoiceId = await addOpenInvoice(s.db, s.companyId, {
      ...ONE_LINE(s, 1000n),
      arStatus: "Paid",
      arPayments: [{ ...payment, transactionId: "mx-1" }],
    });
    const detail = await invoiceDetail(s.db, s.companyId, invoiceId);
    expect(detail.mercury).toEqual({
      status: "Paid",
      payments: [{ amountCents: 1000n, appliedDate: "2026-02-03", type: "transaction", transactionId: "mx-1" }],
    });
  });

  it("an unknown invoice, or another company's, is not found", async () => {
    const s = await scene();
    expect(await rejectCode(invoiceDetail(s.db, s.companyId, "nope"))).toBe("NOT_FOUND");
    expect(await rejectCode(suggestDeposits(s.db, s.companyId, "nope"))).toBe("NOT_FOUND");
  });
});

describe("invoice line order", () => {
  it("the export importer orders an invoice's lines by amount, then description, whatever the file's order", async () => {
    await withFixtureCopy(
      async (dir) => {
        const file = join(dir, "invoices.json");
        const list = JSON.parse(await readFile(file, "utf8")) as { lines: Record<string, unknown>[] }[];
        const [inv] = list;
        const first = inv?.lines[0];
        if (!inv || !first) throw new Error("fixture changed: INV-0001 has no line");
        inv.lines = [
          { ...first, id: "l-1", description: "Hosting", amount: 100, unitPrice: 100 },
          { ...first, id: "l-2", description: "Design", amount: 300, unitPrice: 300 },
          { ...first, id: "l-3", description: "Analysis", amount: 100, unitPrice: 100 },
        ];
        await writeFile(file, JSON.stringify(list));
      },
      async (dir) => {
        const db = await newTestDb();
        open.push(db);
        const { id: companyId } = await createCompany(db, { name: "Order Co", booksStartDate: "2025-01-01" });
        await importMercuryExport(db, { exportDir: dir, companyId, mode: "working", actor: "test" });
        const [inv] = await db.select().from(invoices).where(eq(invoices.companyId, companyId));
        const detail = await invoiceDetail(db, companyId, inv?.id ?? "");
        expect(detail.lines.map((l) => [l.description, l.amountCents])).toEqual([
          ["Design", 30000n],
          ["Analysis", 10000n],
          ["Hosting", 10000n],
        ]);
        const rows = await db
          .select()
          .from(invoiceLines)
          .where(eq(invoiceLines.invoiceId, inv?.id ?? ""));
        expect(rows.map((r) => r.sortOrder).sort()).toEqual([0, 1, 2]);
      },
    );
  });
});
