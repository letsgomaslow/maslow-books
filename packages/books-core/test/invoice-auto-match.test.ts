import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase } from "../src/db/client.ts";
import {
  bankTransactions,
  customers,
  invoiceLines,
  invoices,
  journalEntries,
  journalLines,
  paymentApplications,
} from "../src/db/schema.ts";
import { uncategorizedLedger } from "../src/import/uncategorized.ts";
import {
  autoMatchInvoices,
  type BooksDb,
  createCompany,
  matchInvoicePayment,
  postEntry,
  suggestDeposits,
  unmatchInvoicePayment,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, booksFor } from "./import-helpers.ts";

interface Scene {
  db: BooksDb;
  companyId: string;
  checking: { id: string; ledgerId: string };
  sales: string;
  uncat: string;
}

const open: Books[] = [];
afterEach(async () => {
  for (const books of open.splice(0)) {
    await books.close();
    await closeDatabase(books.db);
  }
});

/** A starter business from 2026 with one checking account, no invoices and no deposits. */
async function scene(): Promise<Scene> {
  const db = await newTestDb();
  const { id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2026-01-01", chart: "starter" });
  const books = await booksFor(db, companyId);
  open.push(books);
  return {
    db,
    companyId,
    checking: await books.account("Checking", "checking"),
    sales: await books.ledger("41000"),
    uncat: await db.transaction((tx) => uncategorizedLedger(tx, companyId, "uncatInflow", "test")),
  };
}

interface InvoiceSpec {
  cents: bigint;
  number: string;
  customer?: string;
  issueDate?: string;
  /** Mercury's own payment link: the Mercury transaction id of a deposit paying it. */
  paidBy?: string;
  /** The line's ledger; null for a line with none (a synced "Sales tax" line). */
  ledgerId?: string | null;
}

/** An open invoice issued `issueDate` (default 2026-02-01), due a month later, with one line for the whole amount. */
async function addInvoice(s: Scene, spec: InvoiceSpec): Promise<string> {
  const customerId = crypto.randomUUID();
  await s.db.insert(customers).values({ id: customerId, companyId: s.companyId, name: spec.customer ?? spec.number });
  const id = crypto.randomUUID();
  const issueDate = spec.issueDate ?? "2026-02-01";
  const arPayments = spec.paidBy
    ? [
        {
          id: `p-${spec.number}`,
          amountCents: spec.cents.toString(),
          appliedDate: issueDate,
          type: "transaction",
          transactionId: spec.paidBy,
        },
      ]
    : null;
  await s.db.insert(invoices).values({
    id,
    companyId: s.companyId,
    referenceNumber: spec.number,
    customerId,
    effectiveDate: issueDate,
    dueDate: issueDate.replace(/-01$/, "-28"),
    status: "open",
    grossCents: spec.cents,
    remainingCents: spec.cents,
    arStatus: spec.paidBy ? "Paid" : null,
    arPayments,
    extArId: spec.paidBy ? `ar-${id}` : null,
  });
  const ledgerId = spec.ledgerId === undefined ? s.sales : spec.ledgerId;
  await s.db.insert(invoiceLines).values({
    companyId: s.companyId,
    invoiceId: id,
    sortOrder: 0,
    description: "Work",
    ledgerId,
    amountCents: spec.cents,
  });
  return id;
}

interface DepositSpec {
  date: string;
  cents: bigint;
  extBankId?: string;
  counterparty?: string;
  /** The category ledger; default Uncategorized Cash Inflow. */
  ledgerId?: string;
  method?: string;
  reviewStatus?: "reviewed" | "unreviewed";
}

/** A bank-feed deposit on Checking (default: on Uncategorized Cash Inflow); returns its bank transaction and entry. */
async function addDeposit(s: Scene, d: DepositSpec): Promise<{ bankTransactionId: string; entryId: string }> {
  const bankTransactionId = crypto.randomUUID();
  await s.db.insert(bankTransactions).values({
    id: bankTransactionId,
    companyId: s.companyId,
    sourceAccountId: s.checking.id,
    extBankId: d.extBankId ?? null,
    amountCents: d.cents,
    postedAt: new Date(`${d.date}T12:00:00Z`),
    description: d.counterparty ?? "DEPOSIT",
    counterparty: d.counterparty ?? null,
  });
  const { id: entryId } = await postEntry(
    s.db,
    s.companyId,
    {
      date: d.date,
      description: d.counterparty ?? "Deposit",
      creationSource: "transaction",
      ...(d.method ? { categorizationMethod: d.method } : {}),
      ...(d.reviewStatus ? { reviewStatus: d.reviewStatus } : {}),
      lines: [
        { ledgerId: s.checking.ledgerId, amountCents: d.cents, bankTransactionId },
        { ledgerId: d.ledgerId ?? s.uncat, amountCents: -d.cents },
      ],
    },
    "test",
  );
  return { bankTransactionId, entryId };
}

async function entryOf(db: BooksDb, entryId: string) {
  const [e] = await db
    .select({ method: journalEntries.categorizationMethod, reviewStatus: journalEntries.reviewStatus })
    .from(journalEntries)
    .where(eq(journalEntries.id, entryId));
  return e;
}

async function categoryLedgers(db: BooksDb, entryId: string): Promise<string[]> {
  const rows = await db
    .select({ ledgerId: journalLines.ledgerId, bank: journalLines.bankTransactionId })
    .from(journalLines)
    .where(eq(journalLines.journalEntryId, entryId));
  return rows.filter((r) => r.bank === null).map((r) => r.ledgerId);
}

async function invoiceOf(db: BooksDb, id: string) {
  const [row] = await db
    .select({ remainingCents: invoices.remainingCents, status: invoices.status })
    .from(invoices)
    .where(eq(invoices.id, id));
  return row;
}

const applications = (db: BooksDb) => db.select().from(paymentApplications);

describe("autoMatchInvoices", () => {
  it("matches a deposit Mercury links to the invoice for exactly the amount owed", async () => {
    const s = await scene();
    const invoiceId = await addInvoice(s, { cents: 120_000n, number: "INV-1", paidBy: "mx-1" });
    const deposit = await addDeposit(s, { date: "2026-02-10", cents: 120_000n, extBankId: "mx-1" });
    expect(await autoMatchInvoices(s.db, s.companyId, "mercury-sync")).toEqual({ matched: 1 });
    expect(await entryOf(s.db, deposit.entryId)).toMatchObject({ method: "matched", reviewStatus: "unreviewed" });
    expect(await invoiceOf(s.db, invoiceId)).toEqual({ remainingCents: 0n, status: "paid" });
    // The application says the sync matched it (M7), not the owner.
    expect(await applications(s.db)).toMatchObject([{ invoiceId, journalEntryId: deposit.entryId, method: "auto" }]);
    // Nothing is left open: a second run matches nothing.
    expect(await autoMatchInvoices(s.db, s.companyId, "mercury-sync")).toEqual({ matched: 0 });
  });

  it("an automatic match unmatches as the owner's own does: the prior category, method and status come back", async () => {
    const s = await scene();
    const invoiceId = await addInvoice(s, { cents: 120_000n, number: "INV-1", paidBy: "mx-1" });
    const deposit = await addDeposit(s, { date: "2026-02-10", cents: 120_000n, extBankId: "mx-1", method: "rule" });
    const before = await entryOf(s.db, deposit.entryId);
    await autoMatchInvoices(s.db, s.companyId, "mercury-sync");
    const [app] = await applications(s.db);
    await unmatchInvoicePayment(s.db, s.companyId, app?.id ?? "", "owner", { invoiceId });
    expect(await entryOf(s.db, deposit.entryId)).toEqual(before);
    expect(await categoryLedgers(s.db, deposit.entryId)).toEqual([s.uncat]);
    expect(await invoiceOf(s.db, invoiceId)).toEqual({ remainingCents: 120_000n, status: "open" });
  });

  it("never matches on amount and name alone, on a partial amount, or when another invoice also fits", async () => {
    // Amount and name alone: the exact amount from a payer named like the customer, with no Mercury link.
    const named = await scene();
    await addInvoice(named, { cents: 120_000n, number: "INV-1", customer: "Bright Co" });
    await addDeposit(named, { date: "2026-02-10", cents: 120_000n, counterparty: "Bright Co" });
    expect(await autoMatchInvoices(named.db, named.companyId, "mercury-sync")).toEqual({ matched: 0 });

    // A partial amount: Mercury links the deposit, but it is less than the invoice still owes.
    const partial = await scene();
    await addInvoice(partial, { cents: 120_000n, number: "INV-1", paidBy: "mx-1" });
    await addDeposit(partial, { date: "2026-02-10", cents: 60_000n, extBankId: "mx-1" });
    expect(await autoMatchInvoices(partial.db, partial.companyId, "mercury-sync")).toEqual({ matched: 0 });

    // Another open invoice lists the same deposit as a candidate.
    const shared = await scene();
    await addInvoice(shared, { cents: 120_000n, number: "INV-1", paidBy: "mx-1" });
    await addInvoice(shared, { cents: 150_000n, number: "INV-2" });
    await addDeposit(shared, { date: "2026-02-10", cents: 120_000n, extBankId: "mx-1" });
    expect(await autoMatchInvoices(shared.db, shared.companyId, "mercury-sync")).toEqual({ matched: 0 });

    for (const s of [named, partial, shared]) expect(await applications(s.db)).toEqual([]);
  });

  it("never matches when another invoice could take the deposit, even outside that invoice's top five", async () => {
    const s = await scene();
    const other = await addInvoice(s, { cents: 500_000n, number: "INV-2", issueDate: "2026-01-01" });
    for (const day of ["05", "06", "07", "08", "09"]) await addDeposit(s, { date: `2026-01-${day}`, cents: 10_000n });
    await addInvoice(s, { cents: 120_000n, number: "INV-1", paidBy: "mx-1", issueDate: "2026-03-01" });
    const linked = await addDeposit(s, { date: "2026-03-10", cents: 120_000n, extBankId: "mx-1" });
    // The linked deposit fits under INV-2 too, but its five older candidates fill the owner's list.
    const shown = await suggestDeposits(s.db, s.companyId, other);
    expect(shown).toHaveLength(5);
    expect(shown.map((c) => c.bankTransactionId)).not.toContain(linked.bankTransactionId);
    expect(await autoMatchInvoices(s.db, s.companyId, "mercury-sync")).toEqual({ matched: 0 });
    expect(await applications(s.db)).toEqual([]);
  });

  it("never matches when another deposit is also a candidate for the invoice", async () => {
    const s = await scene();
    await addInvoice(s, { cents: 120_000n, number: "INV-1", paidBy: "mx-1" });
    await addDeposit(s, { date: "2026-02-10", cents: 120_000n, extBankId: "mx-1" });
    await addDeposit(s, { date: "2026-02-12", cents: 40_000n });
    expect(await autoMatchInvoices(s.db, s.companyId, "mercury-sync")).toEqual({ matched: 0 });
    expect(await applications(s.db)).toEqual([]);
  });

  it("never rebooks a deposit the owner reviewed or categorized", async () => {
    const owners: { why: string; spec: Partial<DepositSpec>; reviewStatus: "reviewed" | "unreviewed" }[] = [
      // The owner approved a rule's pick of Sales.
      { why: "reviewed", spec: { method: "rule", reviewStatus: "reviewed" }, reviewStatus: "reviewed" },
      // The owner picked the category in import review, not yet marked reviewed.
      { why: "user", spec: { method: "user" }, reviewStatus: "unreviewed" },
      // The owner applied a "Suggest categories" answer.
      { why: "ai", spec: { method: "ai" }, reviewStatus: "unreviewed" },
    ];
    for (const { why, spec, reviewStatus } of owners) {
      const s = await scene();
      await addInvoice(s, { cents: 120_000n, number: "INV-1", paidBy: "mx-1" });
      const d = { date: "2026-02-10", cents: 120_000n, extBankId: "mx-1", ledgerId: s.sales, ...spec };
      const own = await addDeposit(s, d);
      expect(await autoMatchInvoices(s.db, s.companyId, "mercury-sync"), why).toEqual({ matched: 0 });
      expect(await entryOf(s.db, own.entryId), why).toEqual({ method: spec.method, reviewStatus });
      expect(await categoryLedgers(s.db, own.entryId), why).toEqual([s.sales]);
      expect(await applications(s.db), why).toEqual([]);
    }
  });

  it("the match itself refuses a deposit the owner decided about since the pairs were read; the owner's own doesn't", async () => {
    const s = await scene();
    const invoiceId = await addInvoice(s, { cents: 50_000n, number: "INV-1", paidBy: "mx-1" });
    const own = await addDeposit(s, { date: "2026-02-10", cents: 50_000n, extBankId: "mx-1", method: "user" });
    const pair = { invoiceId, bankTransactionId: own.bankTransactionId };
    await expect(matchInvoicePayment(s.db, s.companyId, pair, "mercury-sync", "auto")).rejects.toThrow(
      "The owner has reviewed or categorized this deposit",
    );
    expect(await applications(s.db)).toEqual([]);
    await matchInvoicePayment(s.db, s.companyId, pair, "owner");
    expect(await applications(s.db)).toHaveLength(1);
  });

  it("skips a pair the matcher refuses without failing", async () => {
    const s = await scene();
    // Certain on every count, but its line has no ledger: the matcher refuses with LINE_NEEDS_LEDGER.
    const refused = await addInvoice(s, {
      cents: 50_000n,
      number: "INV-1",
      paidBy: "mx-1",
      issueDate: "2026-05-01",
      ledgerId: null,
    });
    await addDeposit(s, { date: "2026-05-10", cents: 50_000n, extBankId: "mx-1" });
    expect(await autoMatchInvoices(s.db, s.companyId, "mercury-sync")).toEqual({ matched: 0 });
    expect(await invoiceOf(s.db, refused)).toEqual({ remainingCents: 50_000n, status: "open" });
    expect(await applications(s.db)).toEqual([]);

    // A certain pair elsewhere is still matched in the same run; the refused one is skipped again.
    const certain = await addInvoice(s, { cents: 30_000n, number: "INV-2", paidBy: "mx-2" });
    await addDeposit(s, { date: "2026-02-10", cents: 30_000n, extBankId: "mx-2" });
    expect(await autoMatchInvoices(s.db, s.companyId, "mercury-sync")).toEqual({ matched: 1 });
    expect(await invoiceOf(s.db, certain)).toEqual({ remainingCents: 0n, status: "paid" });
    expect(await invoiceOf(s.db, refused)).toEqual({ remainingCents: 50_000n, status: "open" });
  });
});
