// Two businesses with the same kinds of books side by side in one database: what the gate's suites attack and compare.
// Their rows come from core's own functions (the mini Mercury export, uploads, a sync with the mock Mercury), so each is
// one the app could have written. Both have the same shape, and every name of B's says "bravo", so any trace of B in an
// answer to someone in A can be seen.
import {
  addDays,
  applyMapping,
  attachReceipt,
  type BooksDb,
  type CsvMapping,
  confirmMapping,
  createAiRegistry,
  createCompany,
  createFakeAiProvider,
  createMemorySecretStore,
  createMercuryClient,
  createSourceAccount,
  createTag,
  createTagGroup,
  csvExtractor,
  detectCleanupTasks,
  editRow,
  type FileStore,
  getBatchReview,
  importMercuryExport,
  inviteMember,
  listSourceAccounts,
  listTransactions,
  localPdfExtract,
  localToday,
  markInviteSent,
  markReconciled,
  matchInvoicePayment,
  postBatch,
  postEntry,
  postPriorPeriodCorrection,
  recategorizeEntry,
  refreshMercuryAccounts,
  revokeMember,
  saveMercuryToken,
  savePayee,
  saveRule,
  schema,
  setEntryTags,
  setInstallmentPaid,
  setLedgerTaxLine,
  setReviewStatus,
  setTaskStatus,
  setTransfer,
  setTypedStatementBalance,
  stageStatement,
  syncMercury,
  updateAiSettings,
  updateBusinessProfile,
  updateReceipt,
  updateTaxMoneySettings,
  uploadReceipt,
  upsertLedgers,
  withRole,
} from "@maslow/books-core";
import { FIXTURE } from "@maslow/books-local/server/test/helpers.ts";
import type { IdKind } from "@maslow/books-local/server/test/route-rules.ts";
import { and, eq } from "drizzle-orm";
import { renderReceipt } from "../../../../../packages/books-core/src/synth/receipts.ts";
import {
  type MercuryWorld,
  type MockArInvoice,
  sent,
  serveWorld,
} from "../../../../../packages/books-core/test/support/mercury-world.ts";
import { startMercuryMock } from "../../../../../packages/books-core/test/support/mock-server.ts";
import { emailOf, joins, ledgerIdOf } from "../helpers.ts";

/** The same things as in `Ids`, further along: for the routes that need them in another state. */
export interface More {
  /** The business itself, for its URL. */
  company: string;
  /** Someone who was invited and hasn't joined. */
  invited: string;
  /** A posted statement. `entry` is one of its transactions, in `ledger`, with `usedTag`. */
  postedBatch: string;
  /** A PDF that the app couldn't read. */
  pdfBatch: string;
  /** A statement from the locked year, and one of its rows. */
  heldBatch: string;
  heldRow: string;
  lockedEntry: string;
  /** An entry of a transaction that Mercury has. */
  mercuryEntry: string;
  /** The invoice that `application` pays. */
  paidInvoice: string;
  /** A receipt on an entry, with a category suggested for it. */
  attachedReceipt: string;
  /** The posted transaction on the other side of `row`'s transfer. */
  transferSide: string;
  /** A receipt whose figures the owner typed. */
  typedReceipt: string;
  /** An account whose two statements are off from the books by the same amount. */
  gapAccount: string;
  /** The card that `task` paid. */
  card: string;
  /** A category like `ledger`, with nothing in it. */
  otherLedger: string;
  otherRule: string;
  /** `tag` is on nothing; this one is. */
  usedTag: string;
  /** The payee of a group in `batch`. */
  payeeKey: string;
}

/** A real id of every kind. The member is a joined one who isn't the owner. */
export type Ids = Record<IdKind, string> & { more: More };

/** Every id but the EIN token, which an app instance hands out and forgets: the gate asks for one when a case needs it. */
export type SeededIds = Omit<Ids, "einToken">;

const USERS = {
  ownerA: "user_ownerA",
  bookkeeperA: "user_bookkeeperA",
  accountantA: "user_accountantA",
  viewerA: "user_viewerA",
  ownerB: "user_ownerB",
  /** Was a bookkeeper in A until the owner removed them. */
  revokedA: "user_revokedA",
  /** In A's Clerk organization, with no row here. */
  clerkOnlyA: "user_clerkOnlyA",
  stranger: "user_stranger",
};
export type UserName = keyof typeof USERS;

export interface Seeded {
  a: SeededIds;
  b: SeededIds;
  users: Record<UserName, string>;
}

type Side = "alpha" | "bravo";

/** The text that every name of B's contains, and nothing of A's. */
export const B_MARK = "bravo";
export const tokenOf = (side: Side): string => `secret-token:TEST-${side}-000001`;
/** Made up: no real one starts with 00. */
const einOf = (side: Side): string => (side === "alpha" ? "00-1111111" : "00-2222222");
/** How `statementCsv` is laid out. */
export const CSV_MAPPING: CsvMapping = {
  headerRow: 0,
  date: 0,
  description: [1],
  amount: { mode: "signed", column: 2 },
  balance: 3,
  reference: null,
  dateFormat: "MM/DD/YYYY",
  signConvention: "moneyInPositive",
  decimal: ".",
};
/** Two months in which nothing happened, whose typed balance matches the books. The second is marked reconciled. */
export const MATCHING_END = "2026-06-30";
export const MARKED_END = "2026-07-31";
/** What A's checking account comes to once `LATER` is in, so the statement confirms how Mercury signs amounts. */
const LATEST_BALANCE = 1_763.5;
export const TAX_LINE = "s.otherDeductions";

/** Both businesses connected one Mercury login, so they share this account and most of its transactions. */
export const CHECKING = "mx-checking";
/** Mercury changed this transaction after both had posted it. Only B's owner has answered. */
export const SHARED_CHANGE = "mx-txn-both";
/** In both from the mini export (E9), for 250.00. Mercury says another amount. */
const EXPORTED = "273adccf-a80b-4cf2-a09a-83f733f12125";
const savingsId = (side: Side) => `mx-savings-${side}`;
const changedId = (side: Side) => `mx-txn-changed-${side}`;

function arInvoice(side: Side, name: string, amount: number): MockArInvoice {
  return {
    id: `ar-${name}`,
    invoiceNumber: `INV-${name}-${side}`,
    invoiceDate: "2026-04-01",
    dueDate: "2026-05-01",
    amount,
    currencyCode: "USD",
    status: "Unpaid",
    customerId: "ar-customer",
    createdAt: "2026-04-01T10:00:00Z",
    updatedAt: "2026-04-01T10:00:00Z",
    canceledAt: null,
    lineItems: [{ name: `Work ${side}`, unitPrice: amount, quantity: 1, salesTaxRate: null }],
    payments: [],
  };
}

/** What Mercury held for one business when the seed synced it. `worldNow` is what it holds when the gate asks. */
function worldOf(side: Side): MercuryWorld {
  const txn = (name: string, date: string, amount: number, id = `mx-txn-${name}`) =>
    sent(id, CHECKING, date, amount, { counterpartyName: `${name} ${side}` });
  const customer = { id: "ar-customer", name: `Customer ${side}`, email: `${side}@example.com`, address: null };
  return {
    depository: [
      { id: CHECKING, name: `Mercury Checking ${side}`, kind: "checking" },
      { id: savingsId(side), name: `Mercury Savings ${side}`, kind: "savings" },
      { id: "mx-spare", name: "Spare", kind: "savings" },
      { id: "mx-gone", name: "Gone", kind: "savings" },
    ],
    credit: [],
    txns: [
      txn("changed", "2026-03-20", -15, changedId(side)),
      txn("both", "2026-03-21", -18, SHARED_CHANGE),
      txn("wire", "2026-04-03", 400),
      txn("paid", "2026-04-10", 300),
      txn("cardpay", "2026-04-15", -80),
    ],
    statements: {
      [CHECKING]: [{ id: `mx-st-${side}`, startDate: "2026-03-01", endDate: "2026-03-31", endingBalance: 1_000 }],
    },
    ignoreAccountFilter: false,
    ignoreDates: false,
    ar: { customers: [customer], invoices: [arInvoice(side, "open", 400), arInvoice(side, "paid", 300)] },
    organization: {
      id: `org-${side}`,
      legalBusinessName: `${side} Studio LLC`,
      dbas: [{ dbaName: `${side} Studio`, dbaIsDefault: true }],
      // Not the one in the business details, so that Mercury's has something to suggest.
      ein: side === "alpha" ? "00-3333333" : "00-4444444",
    },
  };
}

/** B has synced these two already; to A they are new. */
const LATER = [
  sent("mx-txn-late", CHECKING, "2026-05-05", -22, { counterpartyName: "Late Charge" }),
  sent(EXPORTED, CHECKING, "2026-05-06", -99, { counterpartyName: "Booked By The Export" }),
];

export const SYNCED_LATER = LATER.map((t) => t.id);

/** Mercury since A last synced: two transactions, a statement, one account less, and changed invoices. */
export function worldNow(): MercuryWorld {
  const world = worldOf("alpha");
  // The sync reads only the last 89 days' statements, so this one is dated by the clock. Nothing happened since May.
  const [startDate, endDate] = [addDays(localToday(), -30), addDays(localToday(), -1)];
  const latest = { id: "mx-st-latest", startDate, endDate, endingBalance: LATEST_BALANCE };
  return {
    ...world,
    depository: world.depository?.filter((d) => d.id !== "mx-gone"),
    txns: [...world.txns, ...LATER],
    statements: { [CHECKING]: [...(world.statements[CHECKING] ?? []), latest] },
    ar: {
      customers: (world.ar?.customers ?? []).map((c) => ({ ...c, name: "Customer renamed" })),
      invoices: (world.ar?.invoices ?? []).map((i) => ({
        ...i,
        dueDate: "2026-05-15",
        updatedAt: "2026-05-02T10:00:00Z",
      })),
    },
  };
}

/** Organizations, which the gate serves to each token. */
export const organizationOf = (side: Side) => worldOf(side).organization;

/** One of the businesses while its books are made. */
interface Making {
  db: BooksDb;
  store: FileStore;
  side: Side;
  id: string;
}

const ACTOR = "seed";
const named = (m: Making, text: string): string => `${text} ${m.side}`;

/** Both businesses pay this one, under the same name. Only A has given one of its payments a category. */
const SHARED_PAYEE = "Northwind Cloud";

/** A bank's export for one month, with running balances from $1,000.00, so it ties out. */
export function statementCsv(month: string, year: string, side: string, more: [string, number][] = []): Uint8Array {
  const rows: [string, number][] = [
    [`Old Mill Hardware ${side}`, -1_037],
    [`Client Deposit ${side}`, 25_000],
    [`Corner Bistro ${side}`, -2_111],
    [`Copperline Telecom ${side}`, -4_210],
    [SHARED_PAYEE, -3_333],
    ...more,
  ];
  const money = (c: number) => (c / 100).toFixed(2);
  let balance = 100_000;
  const lines = rows.map(([description, cents], i) => {
    balance += cents;
    return `${month}/${11 + i}/${year},${description},${money(cents)},${money(balance)}`;
  });
  return new TextEncoder().encode(`${["Posting Date,Description,Amount,Balance", ...lines].join("\n")}\n`);
}

/** What the gate's requests add to A. B has all of it already (`seedSameNames`). */
export const NEW = {
  ledgerCode: "57100",
  tagGroup: "New group",
  tag: "New tag",
  payee: "New Payee",
  alias: "new payee",
  email: "new.person@example.com",
  statement: statementCsv("08", "2026", "new"),
  receipt: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  ),
};

async function stage(m: Making, sourceAccountId: string, month: string, year: string, more?: [string, number][]) {
  const bytes = statementCsv(month, year, m.side, more);
  const file = { fileName: `${m.side}-${year}-${month}.csv`, mediaType: "text/csv", bytes };
  const input = { sourceAccountId, statementKind: "bank" as const, ...file };
  const extract = csvExtractor(m.db, m.id, sourceAccountId);
  return (await stageStatement(m.db, m.store, m.id, input, extract, ACTOR)).batchId;
}

async function stagePdf(m: Making, sourceAccountId: string): Promise<string> {
  const page = {
    merchant: named(m, "Not a statement"),
    date: "2026-09-01",
    lineItems: [],
    taxCents: 0n,
    totalCents: 1n,
  };
  const file = { fileName: `${m.side}.pdf`, mediaType: "application/pdf", bytes: await renderReceipt(page, "pdf") };
  const input = { sourceAccountId, statementKind: "bank" as const, ...file };
  return (await stageStatement(m.db, m.store, m.id, input, localPdfExtract, ACTOR)).batchId;
}

async function rowStarting(m: Making, batchId: string, text: string): Promise<string> {
  const row = (await getBatchReview(m.db, m.id, batchId)).rows.find((r) => r.description.startsWith(text));
  if (!row) throw new Error(`no row "${text}" in the statement`);
  return row.id;
}

/** The one transaction that `search` finds. */
async function transactionOf(m: Making, search: string, batchId?: string) {
  const { rows } = await listTransactions(m.db, m.id, { search, batchId });
  const [found, ...others] = rows;
  if (!found || others.length > 0) throw new Error(`expected one transaction "${search}", found ${rows.length}`);
  return found;
}

/** A statement whose transfer goes to the clearing category, so that the other account's side can meet it there. */
async function postTransferSide(m: Making, accountId: string, month: string, what: string, cents: number) {
  const batchId = await stage(m, accountId, month, "2026", [[named(m, what), cents]]);
  const ledgerId = await ledgerIdOf(m.db, m.id, "19000");
  await editRow(m.db, m.id, batchId, await rowStarting(m, batchId, what), { ledgerId }, ACTOR);
  await postBatch(m.db, m.id, batchId, ACTOR);
  return (await transactionOf(m, named(m, what))).bankTransactionId;
}

/** Both sides of a transfer, posted and matched. */
async function postTransfer(m: Making, from: string, to: string): Promise<void> {
  const counterpartId = await postTransferSide(m, to, "04", "Swept In", 31_300);
  const batchId = await stage(m, from, "04", "2026", [[named(m, "Swept Out"), -31_300]]);
  await setTransfer(m.db, m.id, batchId, await rowStarting(m, batchId, "Swept Out"), { counterpartId }, ACTOR);
  const { transfersMatched } = await postBatch(m.db, m.id, batchId, ACTOR);
  if (transfersMatched !== 1) throw new Error("the transfer wasn't matched");
}

/** Three accounts, and statements in every state: posted, waiting, from the locked year, and unreadable. */
async function seedStatements(m: Making) {
  const account = async (name: string, kind: "checking" | "creditCard") =>
    (await createSourceAccount(m.db, m.id, { name: named(m, name), kind }, ACTOR)).id;
  const [everyday, reserve] = [await account("Everyday", "checking"), await account("Reserve", "checking")];
  const postedBatch = await stage(m, everyday, "03", "2026");
  await applyMapping(m.db, m.store, m.id, postedBatch, CSV_MAPPING, { saveProfile: true }, ACTOR);
  await postBatch(m.db, m.id, postedBatch, ACTOR);
  await postTransfer(m, everyday, reserve);
  const transferSide = await postTransferSide(m, reserve, "05", "Moved In", 77_050);
  const heldBatch = await stage(m, reserve, "12", "2025");
  const batch = await stage(m, everyday, "05", "2026", [[named(m, "Moved Out"), -77_050]]);
  const { groups } = await getBatchReview(m.db, m.id, batch);
  return {
    sourceAccount: everyday,
    reserve,
    gapAccount: await account("Cash Box", "checking"),
    card: await account("Travel Card", "creditCard"),
    postedBatch,
    batch,
    row: await rowStarting(m, batch, "Moved Out"),
    payeeKey: groups[0]?.payeeKey ?? "",
    transferSide,
    heldBatch,
    heldRow: await rowStarting(m, heldBatch, "Old Mill"),
    pdfBatch: await stagePdf(m, everyday),
  };
}

async function seedReconciliation(m: Making, sourceAccountId: string, gapAccount: string): Promise<void> {
  const account = (await listSourceAccounts(m.db, m.id)).find((a) => a.id === sourceAccountId);
  const endingCents = account?.balanceCents ?? 0n;
  for (const endDate of [MATCHING_END, MARKED_END]) {
    await setTypedStatementBalance(m.db, m.id, { sourceAccountId, endDate, endingCents }, ACTOR);
  }
  await markReconciled(m.db, m.id, { sourceAccountId, endDate: MARKED_END }, ACTOR);
  for (const endDate of [MATCHING_END, MARKED_END]) {
    const typed = { sourceAccountId: gapAccount, endDate, endingCents: m.side === "alpha" ? 12_300n : 45_600n };
    await setTypedStatementBalance(m.db, m.id, typed, ACTOR);
  }
}

/** Maps Mercury's checking account to the export's, with its sign confirmed as a check against the books would. */
async function mapChecking(m: Making): Promise<void> {
  const source = (await listSourceAccounts(m.db, m.id)).find((a) => a.name === "Mercury Checking");
  if (!source) throw new Error("the mini export has no Mercury Checking");
  await confirmMapping(m.db, m.id, CHECKING, { sourceAccountId: source.id }, ACTOR);
  const { mercuryAccounts: t } = schema;
  const cardSignEvidence = [{ method: "overlap", matches: 4, agreeing: 4, detail: "seed" }];
  await m.db
    .update(t)
    .set({ cardSign: "asIs", cardSignEvidence })
    .where(and(eq(t.companyId, m.id), eq(t.mercuryAccountId, CHECKING)));
}

/**
 * Mercury connected and synced twice: in between, Mercury changes the amounts of two posted transactions. B syncs once
 * more, for `LATER`.
 */
async function seedMercury(m: Making): Promise<void> {
  const { db, id, store, side } = m;
  const mock = await startMercuryMock();
  try {
    const world = worldOf(side);
    const { txns } = world;
    serveWorld(mock, world);
    // The gate gives every case a secret store of its own, with both tokens in it; this one is for the connection's row.
    await saveMercuryToken(db, createMemorySecretStore(), id, tokenOf(side), ACTOR);
    const opts = { baseUrl: mock.baseUrl, token: tokenOf(side), baseDelayMs: 1, maxRetries: 0 };
    const client = createMercuryClient(opts);
    await refreshMercuryAccounts(db, client, id);
    await mapChecking(m);
    const changes = new Set([changedId(side), SHARED_CHANGE]);
    const first = txns.map((t) => (changes.has(t.id) ? { ...t, amount: t.amount + 3 } : t));
    for (const held of [first, txns, ...(side === "bravo" ? [[...txns, ...LATER]] : [])]) {
      world.txns = held;
      const result = await syncMercury(db, { client, store }, id, { today: localToday() });
      if (!result.ok) throw new Error(`the seed's sync failed: ${result.errorCode}`);
    }
  } finally {
    await mock.close();
  }
}

/** One open invoice whose deposit waits for it, and one that has its payment. */
async function seedInvoices(m: Making) {
  const rows = await m.db.select().from(schema.invoices).where(eq(schema.invoices.companyId, m.id));
  const invoiceOf = (name: string) => {
    const found = rows.find((r) => r.referenceNumber === `INV-${name}-${m.side}`);
    if (!found?.customerId) throw new Error(`no invoice ${name}`);
    return { id: found.id, customer: found.customerId };
  };
  const [open, paid] = [invoiceOf("open"), invoiceOf("paid")];
  const { bankTransactionId } = await transactionOf(m, named(m, "paid"));
  const match = await matchInvoicePayment(m.db, m.id, { invoiceId: paid.id, bankTransactionId }, ACTOR);
  return {
    invoice: open.id,
    customer: open.customer,
    bankTransaction: (await transactionOf(m, named(m, "wire"))).bankTransactionId,
    paidInvoice: paid.id,
    application: match.applicationId,
  };
}

/** An open month's card payment that was booked to the cards' balance: a cleanup task. */
async function seedTask(m: Making): Promise<string> {
  const payment = await transactionOf(m, named(m, "cardpay"));
  const splits = [{ ledgerId: await ledgerIdOf(m.db, m.id, "21000"), amountCents: -payment.amountCents }];
  await recategorizeEntry(m.db, m.id, payment.entryId, splits, ACTOR, { reviewed: true });
  const { open } = await detectCleanupTasks(m.db, m.id, { asOf: localToday() });
  const task = open.find((t) => t.kind === "cardPaymentToCardPayable" && t.journalEntryId === payment.entryId);
  if (!task) throw new Error("the card payment raised no task");
  return task.id;
}

/** A receipt that waits, and one that an AI read (so it suggests a category) and that is on `entryId`. */
async function seedReceipts(m: Making, entryId: string, suggestedCategory: string) {
  const { db, store, id, side } = m;
  const read = { date: "2026-05-20", total: "19.75", tax: "0.00", currency: "USD", lineItems: [], suggestedCategory };
  const answers = () => ({ merchant: named(m, "Read Merchant"), ...read });
  const upload = async (merchant: string, registry: ReturnType<typeof createAiRegistry>) => {
    const drawn = { merchant: named(m, merchant), date: read.date, lineItems: [], taxCents: 0n, totalCents: 1_975n };
    const bytes = await renderReceipt(drawn, "png");
    const file = { fileName: `${merchant}-${side}.png`, mediaType: "image/png", bytes };
    return uploadReceipt(db, store, registry, id, file, ACTOR);
  };
  const waiting = await upload("Waiting", createAiRegistry([]));
  const attached = await upload("Attached", createAiRegistry([createFakeAiProvider({ answers })]));
  await attachReceipt(db, id, attached.id, entryId, ACTOR);
  const typed = await upload("Typed", createAiRegistry([]));
  await updateReceipt(db, id, typed.id, { merchant: named(m, "Typed"), totalCents: 98_765n }, ACTOR);
  return { receipt: waiting.id, file: waiting.fileId, attachedReceipt: attached.id, typedReceipt: typed.id };
}

async function seedLabels(m: Making, entryId: string) {
  const { db, id, side } = m;
  const groupOf = async (name: string) => (await createTagGroup(db, id, { name: named(m, name) }, ACTOR)).id;
  const [tagGroup, projects] = [await groupOf("Empty group"), await groupOf("Projects")];
  const tagOf = async (name: string) =>
    (await createTag(db, id, { name: named(m, name), groupId: projects }, ACTOR)).id;
  const [tag, usedTag] = [await tagOf("Unused"), await tagOf("Used")];
  await setEntryTags(db, id, { entryIds: [entryId], add: [usedTag] }, ACTOR);
  const tax = { is1099: true, tinType: "ein" as const, tin: einOf(side) };
  const payee = { name: named(m, "Ada Contracting"), aliasKeys: [named(m, "ada contracting")], ...tax };
  return { tagGroup, tag, usedTag, payee: (await savePayee(db, id, payee, ACTOR)).id };
}

async function seedRules(m: Making, ledgerId: string, sourceAccountId: string) {
  const ruleOf = async (word: string, match: { sourceAccountId?: string } = {}) => {
    const input = { name: named(m, word), match: { descriptionContains: [word], ...match }, ledgerId };
    return (await saveRule(m.db, m.id, input, ACTOR)).id;
  };
  // The first fits both businesses' transactions.
  return { rule: await ruleOf("Corner Bistro"), otherRule: await ruleOf("Copperline", { sourceAccountId }) };
}

async function seedTaxes(m: Making, ledgerId: string, taxAccountId: string): Promise<void> {
  const { db, id, side } = m;
  const profile = { legalName: `${side} Studio LLC`, taxClassification: "s_corp_1120s", ein: einOf(side) };
  await updateBusinessProfile(db, id, profile, ACTOR);
  const line = { ledgerId, form: "s_corp_1120s", taxYear: null, lineKey: TAX_LINE } as const;
  await setLedgerTaxLine(db, id, line, ACTOR);
  const amounts = [{ installment: 1 as const, amountCents: 50_000n }];
  const settings = { taxYear: 2026, taxAccountId, rateBasisPoints: 2_500, accountantName: `Pat ${side}`, amounts };
  await updateTaxMoneySettings(db, id, settings, ACTOR);
  await setInstallmentPaid(db, id, 2026, 1, "2026-04-15", ACTOR);
}

async function seedManualEntry(m: Making, debit: string, credit: string): Promise<string> {
  const lines = [
    { ledgerId: debit, amountCents: 5_000n },
    { ledgerId: credit, amountCents: -5_000n },
  ];
  const entry = { date: "2026-06-05", description: named(m, "Typed in"), creationSource: "manual" as const, lines };
  return (await postEntry(m.db, m.id, entry, ACTOR)).id;
}

/** A correction of an entry in the locked year, dated the first open day. */
async function seedCorrection(m: Making, debit: string, credit: string): Promise<string> {
  const lines = [
    { ledgerId: debit, amountCents: 700n },
    { ledgerId: credit, amountCents: -700n },
  ];
  const correctsEntryId = (await transactionOf(m, "E2")).entryId;
  return (await postPriorPeriodCorrection(m.db, m.id, { correctsEntryId, note: m.side, lines }, ACTOR)).id;
}

/**
 * What only B has, under the codes, names and contents that the gate's requests in A use: a lookup by one of those that
 * forgets the business finds B's.
 */
async function seedSameNames(m: Making, sourceAccountId: string): Promise<void> {
  const { db, id, store } = m;
  const expense = { type: "expense", subType: "operatingExpenses", normalSide: "debit" } as const;
  await upsertLedgers(db, id, [{ sortCode: NEW.ledgerCode, name: "Also new", ...expense }], ACTOR);
  const groupId = (await createTagGroup(db, id, { name: NEW.tagGroup }, ACTOR)).id;
  for (const group of [groupId, null]) await createTag(db, id, { name: NEW.tag, groupId: group }, ACTOR);
  await savePayee(db, id, { name: NEW.payee, is1099: false, aliasKeys: [NEW.alias] }, ACTOR);
  await inviteMember(db, id, { email: NEW.email, role: "viewer" }, ACTOR);
  const png = { fileName: "same.png", mediaType: "image/png", bytes: NEW.receipt };
  await uploadReceipt(db, store, createAiRegistry([]), id, png, ACTOR);
  const csv = { fileName: "same.csv", mediaType: "text/csv", bytes: NEW.statement };
  const input = { sourceAccountId, statementKind: "bank" as const, ...csv };
  await stageStatement(db, store, id, input, csvExtractor(db, id, sourceAccountId), ACTOR);
}

/** B's owner answered the shared change, which no sync has seen yet, and B has an open task of a kind that is retired. */
async function seedUnsettled(m: Making, ledgerId: string): Promise<void> {
  const { entryId } = await transactionOf(m, named(m, "both"));
  const { tasks } = schema;
  const open = await m.db
    .select()
    .from(tasks)
    .where(and(eq(tasks.companyId, m.id), eq(tasks.journalEntryId, entryId)));
  const change = open.find((t) => t.kind === "mercuryChangedAfterPost");
  if (!change) throw new Error("the shared change raised no task");
  await setTaskStatus(m.db, m.id, change.id, "resolved", ACTOR);
  const retired = { kind: "uncategorizedBalance", title: "From an older version", ledgerId };
  await m.db.insert(tasks).values({ companyId: m.id, ...retired });
}

/** Everything in a business but its people. */
async function seedBooks(m: Making) {
  const { db, id, side } = m;
  await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: "working", actor: ACTOR });
  const ledgerCode = `7-${side}`;
  const [costs, other] = [named(m, "Studio costs"), named(m, "Other costs")];
  const expense = { type: "expense", subType: "operatingExpenses", normalSide: "debit" } as const;
  const charted = [
    { sortCode: ledgerCode, name: costs, ...expense },
    { sortCode: `8-${side}`, name: other, ...expense },
  ];
  await upsertLedgers(db, id, charted, ACTOR);
  const [ledger, otherLedger] = [await ledgerIdOf(db, id, ledgerCode), await ledgerIdOf(db, id, `8-${side}`)];
  const { sourceAccount, reserve, batch, row, ...statements } = await seedStatements(m);
  await seedMercury(m);
  const { entryId: entry, amountCents } = await transactionOf(m, named(m, "Old Mill Hardware"), statements.postedBatch);
  await recategorizeEntry(db, id, entry, [{ ledgerId: ledger, amountCents: -amountCents }], ACTOR);
  if (side === "alpha") {
    const shared = await transactionOf(m, SHARED_PAYEE, statements.postedBatch);
    const splits = [{ ledgerId: ledger, amountCents: -shared.amountCents }];
    await recategorizeEntry(db, id, shared.entryId, splits, ACTOR, { reviewed: true });
  }
  const { usedTag, ...labels } = await seedLabels(m, entry);
  const { paidInvoice, ...invoices } = await seedInvoices(m);
  const { attachedReceipt, typedReceipt, ...receipts } = await seedReceipts(m, entry, costs);
  const { otherRule, rule } = await seedRules(m, ledger, sourceAccount);
  await seedTaxes(m, ledger, reserve);
  await seedReconciliation(m, sourceAccount, statements.gapAccount);
  const ids = { entry, ledger, ledgerCode, sourceAccount, batch, row, rule, ...labels, ...invoices, ...receipts };
  const lockedEntry = (await transactionOf(m, "E3")).entryId;
  const mercuryEntry = (await transactionOf(m, named(m, "wire"))).entryId;
  const meals = await ledgerIdOf(db, id, "55500");
  // January is ready to lock, so closing it works.
  const january = [(await transactionOf(m, "E6")).entryId, await seedCorrection(m, ledger, meals)];
  await setReviewStatus(db, id, january, "reviewed", ACTOR);
  return {
    ids: {
      ...ids,
      journalEntry: await seedManualEntry(m, ledger, meals),
      task: await seedTask(m),
      mercuryAccount: savingsId(side),
      mercuryTransaction: changedId(side),
    },
    more: {
      ...statements,
      company: id,
      lockedEntry,
      mercuryEntry,
      paidInvoice,
      attachedReceipt,
      typedReceipt,
      otherLedger,
      otherRule,
      usedTag,
    },
  };
}

/** Someone who was invited, with an invitation that went out, and hasn't joined. */
async function invites(m: Making): Promise<string> {
  const input = { email: `invited-${m.side}@example.com`, role: "viewer" } as const;
  const invite = await inviteMember(m.db, m.id, input, ACTOR);
  await markInviteSent(m.db, m.id, invite.id, `inv_${m.side}`);
  return invite.id;
}

async function makeCompany(db: BooksDb, side: Side, userId: string): Promise<string> {
  const owner = { userId, email: emailOf(userId), displayName: null };
  const input = { name: `${side} Books`, booksStartDate: "2025-01-01", owner };
  return (await createCompany(db, input, withRole(userId, "owner"))).id;
}

/**
 * The files go to `store`, under each business's own folder. B is made first, so that a query that takes the first row it
 * finds, of any business, finds B's.
 */
export async function seedTwoBusinesses(db: BooksDb, store: FileStore): Promise<Seeded> {
  const b: Making = { db, store, side: "bravo", id: await makeCompany(db, "bravo", USERS.ownerB) };
  const a: Making = { db, store, side: "alpha", id: await makeCompany(db, "alpha", USERS.ownerA) };
  await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake" }, ACTOR);
  const [booksB, booksA] = [await seedBooks(b), await seedBooks(a)];
  await updateAiSettings(db, { enabled: [], defaultProvider: null }, ACTOR);
  await seedSameNames(b, booksB.ids.sourceAccount);
  await seedUnsettled(b, booksB.ids.ledger);
  const memberA = await joins(db, a.id, USERS.bookkeeperA, "bookkeeper");
  await joins(db, a.id, USERS.accountantA, "accountant");
  await joins(db, a.id, USERS.viewerA, "viewer");
  await revokeMember(db, a.id, await joins(db, a.id, USERS.revokedA, "bookkeeper"), ACTOR);
  const memberB = await joins(db, b.id, `user_bookkeeper_${b.side}`, "bookkeeper");
  for (const { id, side } of [a, b]) {
    const clerkOrgId = `org_${side}`;
    await db.update(schema.companies).set({ clerkOrgId }).where(eq(schema.companies.id, id));
  }
  return {
    a: { ...booksA.ids, member: memberA, more: { ...booksA.more, invited: await invites(a) } },
    b: { ...booksB.ids, member: memberB, more: { ...booksB.more, invited: await invites(b) } },
    users: { ...USERS },
  };
}
