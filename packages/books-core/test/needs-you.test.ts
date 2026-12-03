import { and, eq, isNotNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import {
  bankTransactions,
  customers,
  invoiceLines,
  invoices,
  journalEntries,
  journalLines,
  mercuryAccounts,
  mercuryConnections,
  mercuryStatements,
  mercurySyncRuns,
  sourceAccounts,
  tasks,
} from "../src/db/schema.ts";
import {
  groupKey,
  matchInvoicePayment,
  type NeedsYouItem,
  needsYou,
  postBatch,
  postEntry,
  recategorizeEntry,
  setCloseDate,
  setReviewStatus,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";

let db: BooksDb;
let books: Books;
let companyId: string;
let checking: { id: string; ledgerId: string };
let software: string;
let travel: string;
const today = "2027-01-15";

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  companyId = books.companyId;
  checking = await books.account("Mercury Checking", "checking");
  software = await books.ledger("54020");
  travel = await books.ledger("55400");
});
afterEach(async () => {
  await books.close();
  await closeDatabase(db);
});

/** Stages and posts `rows` on Mercury Checking (all Uncategorized, unreviewed); returns each row's entry id. */
async function post(
  rows: [date: string, description: string, cents: bigint][],
  format: "csv" | "mercuryApi" = "csv",
): Promise<string[]> {
  const batchId = await books.stage(
    checking.id,
    rows.map(([d, desc, c]) => row(d, desc, c)),
    { format },
  );
  await postBatch(db, companyId, batchId, "test");
  const ids: string[] = [];
  for (const [d, desc, c] of rows) {
    const hits = await db
      .select({ id: journalLines.journalEntryId })
      .from(journalLines)
      .innerJoin(bankTransactions, eq(bankTransactions.id, journalLines.bankTransactionId))
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.journalEntryId))
      .where(
        and(
          eq(bankTransactions.companyId, companyId),
          eq(bankTransactions.description, desc),
          eq(bankTransactions.amountCents, c),
          eq(journalEntries.entryDate, d),
        ),
      );
    const hit = hits.find((h) => !ids.includes(h.id));
    if (!hit) throw new Error(`not posted: ${desc}`);
    ids.push(hit.id);
  }
  return ids;
}

/** The app categorizes the entry (one line against its bank line) with `method`; it stays unreviewed. */
async function appPicks(entryId: string, ledgerId: string, bankCents: bigint, method: string | null): Promise<void> {
  await recategorizeEntry(db, companyId, entryId, [{ ledgerId, amountCents: -bankCents }], "sync", { method });
}

/** An open invoice with one line for the whole amount on `ledgerId`. */
async function addInvoice(number: string, cents: bigint, ledgerId: string): Promise<string> {
  const customerId = crypto.randomUUID();
  await db.insert(customers).values({ id: customerId, companyId, name: `Customer ${number}` });
  const id = crypto.randomUUID();
  await db.insert(invoices).values({
    id,
    companyId,
    referenceNumber: number,
    customerId,
    effectiveDate: "2026-11-20",
    dueDate: "2026-12-20",
    status: "open",
    grossCents: cents,
    remainingCents: cents,
  });
  await db.insert(invoiceLines).values({
    companyId,
    invoiceId: id,
    sortOrder: 0,
    description: "Work",
    ledgerId,
    amountCents: cents,
  });
  return id;
}

/** A saved Mercury token (sync items need one). */
const connect = () => db.insert(mercuryConnections).values({ companyId, tokenLast4: "1234", status: "connected" });

const kinds = (items: NeedsYouItem[]) => items.map((i) => i.kind);
const only = <K extends NeedsYouItem["kind"]>(items: NeedsYouItem[], kind: K) =>
  items.filter((i): i is Extract<NeedsYouItem, { kind: K }> => i.kind === kind);

describe("needsYou", () => {
  it("orders every kind of item as the spec lists", async () => {
    await connect();
    await db.insert(mercurySyncRuns).values({
      companyId,
      startedAt: new Date("2027-01-14T10:00:00Z"),
      finishedAt: new Date("2027-01-14T10:01:00Z"),
      ok: false,
      errorCode: "UNAUTHORIZED",
      errorMessage: "Mercury rejected this token.",
    });
    await db
      .insert(mercuryAccounts)
      .values({ companyId, mercuryAccountId: "m-new", source: "accounts", name: "Ops Savings", status: "active" });
    await books.upload(checking.id, "date,amount\n", [row("2027-01-05", "LATER", -100n)]);
    const [unsure, ruled] = await post([
      ["2026-12-03", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-12-05", "ADOBE CREATIVE", -2000n],
      ["2026-12-09", "MYSTERY SHOP", -1000n],
    ]);
    await appPicks(unsure as string, software, -4500n, "auto-ai-unsure");
    await appPicks(ruled as string, software, -2000n, "rule");
    // Mercury's closed December statement (a typed one can't end after the real today).
    await db.insert(mercuryStatements).values({
      companyId,
      mercuryAccountId: "m-chk",
      endDate: "2026-12-31",
      ledgerId: checking.ledgerId,
      endingCents: -1n,
      expectedCents: -1n,
    });
    await db.insert(tasks).values({
      companyId,
      kind: "clearingBalanceNonZero",
      title: "Transfers that don't match up: Transfers",
      periodDate: "2026-12-10",
      detail: { userSet: true },
    });
    await setCloseDate(db, companyId, "2026-10-31", "t");
    const out = await needsYou(db, companyId, today);
    expect(kinds(out.items)).toEqual([
      "syncProblem",
      "continueImport",
      "newMercuryAccount",
      "booksNotBank",
      "toFix",
      "checkAndApprove",
      "needsCategory",
      "readyToLock",
      "cpaReady",
    ]);
    expect(out.count).toBe(9);
    expect(out.syncedAt).toBeNull();
    expect(only(out.items, "syncProblem")[0]).toMatchObject({ code: "UNAUTHORIZED", fix: "replaceToken" });
    expect(only(out.items, "continueImport")[0]).toMatchObject({ name: "statement.csv", rows: 1 });
    expect(only(out.items, "newMercuryAccount")[0]).toEqual({
      kind: "newMercuryAccount",
      mercuryAccountId: "m-new",
      name: "Ops Savings",
    });
    expect(only(out.items, "booksNotBank")[0]).toEqual({
      kind: "booksNotBank",
      sourceAccountId: checking.id,
      accountName: "Mercury Checking",
      endDate: "2026-12-31",
      booksCents: -7500n,
      bankCents: -1n,
      changedAfterMatch: false,
    });
    expect(only(out.items, "readyToLock")[0]).toEqual({ kind: "readyToLock", month: "2026-11", through: "2026-11-30" });
    expect(only(out.items, "cpaReady")[0]).toMatchObject({ taxYear: 2026 });
    expect(only(out.items, "cpaReady")[0]?.stepsLeft).toBeGreaterThan(0);
  });

  it("groups rows by payee, direction, source and category, unsure AI first", async () => {
    const ids = await post([
      ["2026-12-01", "GOOGLE *WORKSPACE 1111 CA", -4500n],
      ["2026-12-02", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-12-03", "GOOGLE *WORKSPACE 3333 CA", -4500n],
      ["2026-12-04", "GOOGLE *WORKSPACE 4444 CA", -4500n],
      ["2026-12-05", "GOOGLE *WORKSPACE 5555 CA", 4500n],
      ["2026-12-06", "GOOGLE *WORKSPACE 6666 CA", -9900n],
      ["2026-12-07", "FIGMA MONTHLY", -1500n],
      ["2026-12-08", "UBER TRIP", -2500n],
    ]);
    const [a, b, c, unsure, refund, travelled, figma, uber] = ids as string[];
    for (const id of [a, b, c] as string[]) await appPicks(id, software, -4500n, "auto-ai");
    await appPicks(unsure as string, software, -4500n, "auto-ai-unsure");
    await appPicks(refund as string, software, 4500n, "auto-ai");
    await appPicks(travelled as string, travel, -9900n, "auto-ai");
    await appPicks(figma as string, software, -1500n, "payee");
    await appPicks(uber as string, travel, -2500n, "rule");
    const [approve] = only((await needsYou(db, companyId, today)).items, "checkAndApprove");
    const google = groupKey("GOOGLE *WORKSPACE 1111 CA");
    expect(approve?.total).toBe(8);
    expect(approve?.groups.map((g) => [g.source, g.label, g.direction, g.ledgerId, g.count])).toEqual([
      ["aiUnsure", google, "out", software, 1],
      ["ai", google, "out", software, 3],
      ["ai", google, "out", travel, 1],
      ["ai", google, "in", software, 1],
      ["sameAsLast", groupKey("FIGMA MONTHLY"), "out", software, 1],
      ["rule", groupKey("UBER TRIP"), "out", travel, 1],
    ]);
    const three = approve?.groups[1];
    expect(three).toMatchObject({
      ledgerName: "Software and Subscriptions",
      totalCents: -13500n,
      date: null,
      locked: false,
    });
    expect([...(three?.entryIds ?? [])].sort()).toEqual([a, b, c].sort());
    expect(approve?.groups[0]).toMatchObject({ date: "2026-12-04", entryIds: [unsure] });
    expect(new Set(approve?.groups.map((g) => g.key)).size).toBe(6);
  });

  it("puts imported, matched and uncategorized rows where they belong", async () => {
    const [imported, matched, open1, open2] = (await post([
      ["2026-12-01", "STAPLES 0001", -1200n],
      ["2026-12-02", "WIRE IN ACME CORP", 50_000n],
      ["2026-12-03", "MYSTERY SHOP 1", -1000n],
      ["2026-12-04", "MYSTERY SHOP 2", -3000n],
    ])) as string[];
    await appPicks(imported as string, software, -1200n, null);
    await appPicks(matched as string, await books.ledger("41000"), 50_000n, "matched");
    const out = await needsYou(db, companyId, today);
    const [approve] = only(out.items, "checkAndApprove");
    expect(approve?.groups.map((g) => g.source)).toEqual(["matched", "imported"]);
    const [category] = only(out.items, "needsCategory");
    expect(category?.total).toBe(2);
    expect(category?.groups).toHaveLength(1);
    expect(category?.groups[0]).toMatchObject({ direction: "out", count: 2, totalCents: -4000n, date: null });
    expect([...(category?.groups[0]?.entryIds ?? [])].sort()).toEqual([open1, open2].sort());
  });

  it("the original a Mercury reversal points at needs nothing (#16)", async () => {
    const [original, other] = (await post([
      ["2026-12-03", "MYSTERY SHOP 1", -1000n],
      ["2026-12-04", "MYSTERY SHOP 2", -3000n],
    ])) as string[];
    const lines = await db
      .select()
      .from(journalLines)
      .where(eq(journalLines.journalEntryId, original as string));
    await postEntry(
      db,
      companyId,
      {
        date: "2026-12-03",
        description: "Reversal",
        creationSource: "correction",
        correctsEntryId: original as string,
        lines: lines.map((l) => ({ ledgerId: l.ledgerId, amountCents: -l.amountCents })),
      },
      "mercury-sync",
    );
    const [category] = only((await needsYou(db, companyId, today)).items, "needsCategory");
    expect(category?.groups.flatMap((g) => g.entryIds)).toEqual([other]);
  });

  it("a deposit that fits an open invoice is offered to match, never to approve (#37)", async () => {
    const sales = await books.ledger("41000");
    const invoiceId = await addInvoice("INV-0007", 50_000n, sales);
    const [deposit] = (await post([["2026-12-02", "WIRE IN ACME CORP", 50_000n]])) as string[];
    await appPicks(deposit as string, sales, 50_000n, "rule");
    const out = await needsYou(db, companyId, today);
    expect(only(out.items, "matchPayment")[0]).toMatchObject({ entryId: deposit, invoiceId });
    expect(only(out.items, "checkAndApprove")).toEqual([]);
  });

  it("an invoice match names its invoice; a transfer match doesn't (M2)", async () => {
    const sales = await books.ledger("41000");
    const invoiceId = await addInvoice("INV-0008", 50_000n, sales);
    const [paid, transfer] = (await post([
      ["2026-12-02", "WIRE IN ACME CORP", 50_000n],
      ["2026-12-03", "TRANSFER FROM SAVINGS", 20_000n],
    ])) as string[];
    const [line] = await db
      .select({ bt: journalLines.bankTransactionId })
      .from(journalLines)
      .where(and(eq(journalLines.journalEntryId, paid as string), isNotNull(journalLines.bankTransactionId)));
    await matchInvoicePayment(db, companyId, { invoiceId, bankTransactionId: line?.bt ?? "" }, "owner");
    await appPicks(transfer as string, software, 20_000n, "matched");
    const [approve] = only((await needsYou(db, companyId, today)).items, "checkAndApprove");
    const byEntry = (id: string) => approve?.groups.find((g) => g.entryIds.includes(id));
    expect(byEntry(paid as string)).toMatchObject({ source: "matched", invoiceId, invoiceNumber: "INV-0008" });
    expect(byEntry(transfer as string)).toMatchObject({ source: "matched", invoiceId: null, invoiceNumber: null });
  });

  it("rows in a locked month are flagged locked", async () => {
    const [oct, dec] = (await post([
      ["2026-10-20", "GOOGLE *WORKSPACE 1111 CA", -4500n],
      ["2026-12-20", "GOOGLE *WORKSPACE 2222 CA", -4500n],
    ])) as string[];
    await appPicks(oct as string, software, -4500n, "auto-ai");
    await appPicks(dec as string, software, -4500n, "auto-ai");
    await setCloseDate(db, companyId, "2026-10-31", "t");
    const [approve] = only((await needsYou(db, companyId, today)).items, "checkAndApprove");
    expect(approve?.groups.map((g) => [g.entryIds, g.locked, g.date])).toEqual([
      [[dec], false, "2026-12-20"],
      [[oct], true, "2026-10-20"],
    ]);
  });

  it("an empty company says nothing", async () => {
    expect((await needsYou(db, companyId, today)).items).toEqual([]);
  });

  it("an AI failure adds one note after sync problems", async () => {
    await connect();
    await db.insert(mercuryAccounts).values({
      companyId,
      mercuryAccountId: "m-chk",
      source: "accounts",
      name: "Mercury Checking",
      status: "active",
      sourceAccountId: checking.id,
      mapping: "user",
      cardSignEvidence: [],
    });
    const categorize = { status: "aiFailed", code: "NOT_SIGNED_IN", sameAsLast: 0, left: 3 };
    await db.insert(mercurySyncRuns).values({
      companyId,
      startedAt: new Date("2027-01-14T10:00:00Z"),
      finishedAt: new Date("2027-01-14T10:02:00Z"),
      ok: true,
      counts: { accounts: [], categorize, categorizeDiagnostic: "x" },
    });
    await post([["2026-12-09", "MYSTERY SHOP", -1000n]]);
    const out = await needsYou(db, companyId, today);
    expect(kinds(out.items).slice(0, 3)).toEqual(["syncProblem", "aiNote", "needsCategory"]);
    expect(out.items[0]).toMatchObject({ fix: "seeWhy", mercuryAccountId: "m-chk" });
    expect(out.items[1]).toEqual({ kind: "aiNote", code: "NOT_SIGNED_IN" });
    expect(out.syncedAt).toBe("2027-01-14T10:02:00.000Z");
  });

  it("the AI note shows only while rows need a category (I6)", async () => {
    await connect();
    const categorize = { status: "aiFailed", code: "TIMEOUT", sameAsLast: 1, left: 0 };
    await db.insert(mercurySyncRuns).values({ companyId, finishedAt: new Date(), ok: true, counts: { categorize } });
    const [only1] = (await post([["2026-12-09", "MYSTERY SHOP", -1000n]])) as string[];
    expect(kinds((await needsYou(db, companyId, today)).items).slice(0, 2)).toEqual(["aiNote", "needsCategory"]);
    await recategorizeEntry(db, companyId, only1 as string, [{ ledgerId: software, amountCents: 1000n }], "owner", {
      reviewed: true,
    });
    const after = kinds((await needsYou(db, companyId, today)).items);
    expect(after).not.toContain("aiNote");
    expect(after).not.toContain("needsCategory");
  });

  it("a paused account says what settles it, and leads to why (I4)", async () => {
    await connect();
    await db.insert(mercuryAccounts).values([
      {
        companyId,
        mercuryAccountId: "m-card",
        source: "credit",
        name: "Mercury Credit",
        status: "active",
        sourceAccountId: (await books.account("Mercury Credit", "creditCard")).id,
        mapping: "user",
        cardSignEvidence: [],
      },
      {
        companyId,
        mercuryAccountId: "m-chk",
        source: "accounts",
        name: "Mercury Checking",
        status: "active",
        sourceAccountId: checking.id,
        mapping: "user",
        cardSignEvidence: [],
      },
    ]);
    const problems = only((await needsYou(db, companyId, today)).items, "syncProblem");
    expect(problems.map((p) => [p.fix, p.mercuryAccountId])).toEqual([
      ["seeWhy", "m-chk"],
      ["seeWhy", "m-card"],
    ]);
    const [chk, card] = problems;
    expect(chk?.message).toContain("Sync checks again each day");
    expect(chk?.message).toContain("3 of its transactions are in your books");
    expect(chk?.message).toContain("Or choose Don't sync");
    expect(card?.message).toContain("a closed card statement");
  });

  it("a task to fix says whether its entry is in a locked month (I3)", async () => {
    const [oct, dec] = (await post([
      ["2026-10-20", "MYSTERY SHOP 1", -1000n],
      ["2026-12-20", "MYSTERY SHOP 2", -1000n],
    ])) as string[];
    for (const entry of [oct, dec] as string[]) {
      await db.insert(tasks).values({
        companyId,
        kind: "mercuryChangedAfterPost",
        title: `Mercury changed ${entry}`,
        periodDate: entry === oct ? "2026-10-20" : "2026-12-20",
        journalEntryId: entry,
        detail: { userSet: true, mercuryId: `mx-${entry}` },
      });
    }
    await setCloseDate(db, companyId, "2026-10-31", "t");
    const fixes = only((await needsYou(db, companyId, today)).items, "toFix");
    expect(fixes.map((f) => [f.journalEntryId, f.priorPeriod])).toEqual(
      expect.arrayContaining([
        [oct, true],
        [dec, false],
      ]),
    );
  });

  it("other sync failures ask to try again; a closed account asks to archive", async () => {
    await connect();
    await db.insert(mercuryAccounts).values({
      companyId,
      mercuryAccountId: "m-old",
      source: "accounts",
      name: "Old Checking",
      status: "closed",
      sourceAccountId: checking.id,
      mapping: "user",
      cardSign: "asIs",
      cardSignEvidence: [],
    });
    await db.insert(mercuryAccounts).values({
      companyId,
      mercuryAccountId: "m-skip",
      source: "accounts",
      name: "Skipped",
      status: "closed",
      mapping: "user",
    });
    await db
      .insert(mercurySyncRuns)
      .values({ companyId, finishedAt: new Date(), ok: false, errorCode: "NETWORK", errorMessage: "Couldn't reach" });
    const problems = only((await needsYou(db, companyId, today)).items, "syncProblem");
    expect(problems.map((p) => [p.fix, p.mercuryAccountId])).toEqual([
      ["tryAgain", null],
      ["archiveAccount", "m-old"],
    ]);
  });

  it("a new account Mercury has since closed is not offered", async () => {
    await connect();
    await db.insert(mercuryAccounts).values([
      { companyId, mercuryAccountId: "m-open", source: "accounts", name: "Open Savings", status: "active" },
      { companyId, mercuryAccountId: "m-shut", source: "accounts", name: "Shut Savings", status: "closed" },
    ]);
    const added = only((await needsYou(db, companyId, today)).items, "newMercuryAccount");
    expect(added.map((a) => a.mercuryAccountId)).toEqual(["m-open"]);
  });

  it("only an ended status offers Archive; frozen and not-listed accounts are quiet and not new (N4)", async () => {
    await connect();
    const mapped = {
      source: "accounts" as const,
      mapping: "user" as const,
      cardSign: "asIs" as const,
      cardSignEvidence: [],
    };
    await db.insert(mercuryAccounts).values([
      {
        companyId,
        mercuryAccountId: "m-frozen",
        name: "Frozen",
        status: "frozen",
        sourceAccountId: checking.id,
        ...mapped,
      },
      {
        companyId,
        mercuryAccountId: "m-gone",
        name: "Gone",
        status: "notListed",
        sourceAccountId: (await books.account("Gone", "savings")).id,
        ...mapped,
      },
      {
        companyId,
        mercuryAccountId: "m-deleted",
        name: "Deleted",
        status: "deleted",
        sourceAccountId: (await books.account("Deleted", "savings")).id,
        ...mapped,
      },
      { companyId, mercuryAccountId: "m-new-gone", source: "accounts", name: "New but gone", status: "notListed" },
    ]);
    const items = (await needsYou(db, companyId, today)).items;
    expect(only(items, "syncProblem").map((p) => [p.fix, p.mercuryAccountId])).toEqual([
      ["archiveAccount", "m-deleted"],
    ]);
    expect(only(items, "newMercuryAccount")).toEqual([]);
  });

  it("accounts Mercury wouldn't answer for in the last good sync are named, with a way forward (N2, N3)", async () => {
    await connect();
    const card = await books.account("Mercury Credit", "creditCard");
    const savings = await books.account("Old Savings", "savings");
    const base = { mapping: "user" as const, status: "active" };
    await db.insert(mercuryAccounts).values([
      // Sign never checked: Mercury refused the check.
      {
        companyId,
        mercuryAccountId: "m-card",
        source: "credit",
        name: "Mercury Credit",
        sourceAccountId: card.id,
        ...base,
      },
      // Ready; Mercury refused its statements.
      {
        companyId,
        mercuryAccountId: "m-chk",
        source: "accounts",
        name: "Mercury Checking",
        sourceAccountId: checking.id,
        cardSign: "asIs",
        cardSignEvidence: [],
        ...base,
      },
      // Refused, but its books account is archived since: nothing.
      {
        companyId,
        mercuryAccountId: "m-old",
        source: "accounts",
        name: "Old Savings",
        sourceAccountId: savings.id,
        ...base,
      },
      // Refused, but checked since (evidence): the paused item says the rest.
      {
        companyId,
        mercuryAccountId: "m-later",
        source: "accounts",
        name: "Later",
        sourceAccountId: (await books.account("Later", "savings")).id,
        cardSignEvidence: [],
        ...base,
      },
    ]);
    await db.update(sourceAccounts).set({ archived: true }).where(eq(sourceAccounts.id, savings.id));
    const unanswered = [
      { mercuryAccountId: "m-card", step: "sign", code: "NOT_FOUND" },
      { mercuryAccountId: "m-chk", step: "statements", code: "BAD_REQUEST" },
      { mercuryAccountId: "m-old", step: "sign", code: "NOT_FOUND" },
      { mercuryAccountId: "m-later", step: "sign", code: "NOT_FOUND" },
      { mercuryAccountId: "m-new", step: "mapping", code: "BAD_REQUEST" },
    ];
    const at = (minutes: number) => new Date(Date.parse("2026-12-01T12:00:00Z") + minutes * 60_000);
    await db.insert(mercurySyncRuns).values([
      { companyId, startedAt: at(0), finishedAt: at(1), ok: true, counts: { accounts: [], unanswered } },
      // A later failed run writes no counts: it doesn't hide what the good one found.
      { companyId, startedAt: at(5), finishedAt: at(6), ok: false, errorCode: "NETWORK", errorMessage: "No" },
    ]);
    const problems = only((await needsYou(db, companyId, today)).items, "syncProblem");
    expect(problems.map((p) => [p.code, p.fix, p.mercuryAccountId])).toEqual([
      ["NETWORK", "tryAgain", null],
      // Then per account, in the accounts' order (bank accounts by name, then cards).
      ["SIGN_UNCONFIRMED", "seeWhy", "m-later"],
      ["STATEMENTS_UNANSWERED", "tryAgain", "m-chk"],
      ["SIGN_UNANSWERED", "retryOrSkip", "m-card"],
    ]);
    const text = (code: string) => problems.find((p) => p.code === code)?.message ?? "";
    expect(text("SIGN_UNANSWERED")).toContain("Mercury wouldn't send Mercury Credit's transactions");
    expect(text("SIGN_UNANSWERED")).toContain("Nothing was added for Mercury Credit");
    expect(text("STATEMENTS_UNANSWERED")).toContain("Mercury wouldn't send Mercury Checking's statements");
    expect(text("STATEMENTS_UNANSWERED")).toContain("Its transactions still sync");
  });

  it("a good run from before Plan 5 (a bare account list) names no refused account", async () => {
    await connect();
    await db.insert(mercurySyncRuns).values({ companyId, finishedAt: new Date(), ok: true, counts: [] });
    expect((await needsYou(db, companyId, today)).items).toEqual([]);
  });

  it("an account whose sign hasn't been checked yet is not a sync problem", async () => {
    await connect();
    await db.insert(mercuryAccounts).values({
      companyId,
      mercuryAccountId: "m-chk",
      source: "accounts",
      name: "Mercury Checking",
      status: "active",
      sourceAccountId: checking.id,
      mapping: "user",
      cardSignEvidence: null,
    });
    expect((await needsYou(db, companyId, today)).items).toEqual([]);
  });

  it("without a saved token there are no sync items", async () => {
    await db
      .insert(mercurySyncRuns)
      .values({ companyId, finishedAt: new Date(), ok: false, errorCode: "UNAUTHORIZED", errorMessage: "No" });
    await db
      .insert(mercuryAccounts)
      .values({ companyId, mercuryAccountId: "m-new", source: "accounts", name: "Ops", status: "active" });
    expect((await needsYou(db, companyId, today)).items).toEqual([]);
  });

  it("a month is ready to lock only when its close checklist passes", async () => {
    await setCloseDate(db, companyId, "2026-10-31", "t");
    const [nov] = (await post([["2026-11-12", "GOOGLE *WORKSPACE 1111 CA", -4500n]])) as string[];
    await appPicks(nov as string, software, -4500n, "auto-ai");
    expect(only((await needsYou(db, companyId, today)).items, "readyToLock")).toEqual([]);
    await setReviewStatus(db, companyId, [nov as string], "reviewed", "owner");
    expect(only((await needsYou(db, companyId, today)).items, "readyToLock")).toEqual([
      { kind: "readyToLock", month: "2026-11", through: "2026-11-30" },
    ]);
    expect(only((await needsYou(db, companyId, "2026-11-30")).items, "readyToLock")).toEqual([]);
  });

  it("a month whose only unreviewed entry was reversed is ready to lock (N1)", async () => {
    await setCloseDate(db, companyId, "2026-10-31", "t");
    // A Mercury-synced row has no typed statement, so the reversal leaves no bank mismatch.
    const [nov] = (await post([["2026-11-12", "GOOGLE *WORKSPACE 1111 CA", -4500n]], "mercuryApi")) as string[];
    await appPicks(nov as string, software, -4500n, "auto-ai");
    const lines = await db
      .select()
      .from(journalLines)
      .where(eq(journalLines.journalEntryId, nov as string));
    await postEntry(
      db,
      companyId,
      {
        date: "2026-11-12",
        description: "Reversal",
        creationSource: "correction",
        correctsEntryId: nov as string,
        lines: lines.map((l) => ({ ledgerId: l.ledgerId, amountCents: -l.amountCents })),
      },
      "mercury-sync",
    );
    expect(only((await needsYou(db, companyId, today)).items, "readyToLock")).toEqual([
      { kind: "readyToLock", month: "2026-11", through: "2026-11-30" },
    ]);
  });

  it("the earliest month whose checklist passes is ready, even when an earlier one fails", async () => {
    const card = await books.account("Mercury Card", "creditCard");
    const clearing = await books.ledger("19000");
    const move = (date: string, debit: string, credit: string) =>
      postEntry(
        db,
        companyId,
        {
          date,
          description: `Card payment ${date}`,
          creationSource: "manual",
          lines: [
            { ledgerId: debit, amountCents: 10_000n },
            { ledgerId: credit, amountCents: -10_000n },
          ],
        },
        "t",
      );
    await move("2026-11-30", clearing, checking.ledgerId);
    await move("2026-12-01", card.ledgerId, clearing);
    await setCloseDate(db, companyId, "2026-10-31", "t");
    expect(only((await needsYou(db, companyId, today)).items, "readyToLock")).toEqual([
      { kind: "readyToLock", month: "2026-12", through: "2026-12-31" },
    ]);
  });
});
