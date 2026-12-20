import { and, eq, isNull } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../books-ui/src/help/retired.ts";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import {
  aiRuns,
  bankTransactions,
  companies,
  customers,
  invoices,
  journalEntries,
  journalLines,
  ledgers,
} from "../src/db/schema.ts";
import {
  type AiProvider,
  type AiRegistry,
  type AiRequest,
  type AiRunResult,
  aiErrorMessage,
  aiFailure,
  autoCategorizePrompt,
  categorizeWaiting,
  categorizeWaitingRows,
  createAiRegistry,
  createFakeAiProvider,
  createLocalModelProvider,
  createMemorySecretStore,
  getAiSettings,
  loadLocalModelSettings,
  postBatch,
  postEntry,
  recategorizeEntry,
  setCloseDate,
  setReviewStatus,
  updateAiSettings,
  updateLocalModelSettings,
  waitingUncategorized,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";
import { closedLocalPort, guardedFetch } from "./support/mock-server.ts";

let db: BooksDb;
let books: Books;
let companyId: string;
let checking: { id: string; ledgerId: string };
let software: string;
let travel: string;
const today = "2026-03-10";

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

type Answer = { group: string; ledgerName: string | null; sure: boolean; why: string };

/** A fake provider answering category suggestions with `answerFor(prompt)`. */
const fakeAnswering = (answerFor: (prompt: string) => Answer[]): AiProvider =>
  createFakeAiProvider({
    answers: (req: AiRequest<unknown>) =>
      req.task === "categorySuggestion" ? { suggestions: answerFor(req.prompt) } : undefined,
  });

/** `fake` that first does `meanwhile` (the owner acting while the AI call is out), then answers. */
function whileAsking(fake: AiProvider, meanwhile: () => Promise<void>): AiProvider {
  return {
    ...fake,
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      await meanwhile();
      return fake.run(req);
    },
  };
}

/** A fake provider answering category suggestions with `answerFor(prompt)`, turned on as the default. */
async function aiWith(answerFor: (prompt: string) => Answer[], provider?: AiProvider): Promise<AiRegistry> {
  const fake = provider ?? fakeAnswering(answerFor);
  await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
  return createAiRegistry([fake]);
}

/** Stages and posts `rows` on Mercury Checking (all Uncategorized); returns the entry id of each, in order. */
async function post(rows: [date: string, description: string, cents: bigint][]): Promise<string[]> {
  const batchId = await books.stage(
    checking.id,
    rows.map(([d, desc, c]) => row(d, desc, c)),
  );
  await postBatch(db, companyId, batchId, "test");
  const ids: string[] = [];
  for (const [d, desc, c] of rows) {
    const [hit] = await db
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
    if (!hit) throw new Error(`not posted: ${desc}`);
    ids.push(hit.id);
  }
  return ids;
}

/** The owner categorizes the entry (one line against its bank line), which approves it. */
async function ownerPicks(entryId: string, ledgerId: string, bankCents: bigint): Promise<void> {
  await recategorizeEntry(db, companyId, entryId, [{ ledgerId, amountCents: -bankCents }], "owner", { reviewed: true });
}

/** The entry's (single) category line, method and review status. */
async function lineOf(entryId: string) {
  const [line] = await db
    .select({ ledgerId: journalLines.ledgerId })
    .from(journalLines)
    .where(and(eq(journalLines.journalEntryId, entryId), isNull(journalLines.bankTransactionId)));
  const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, entryId));
  return { ledgerId: line?.ledgerId, method: entry?.categorizationMethod, reviewStatus: entry?.reviewStatus };
}
/** What "Apply Mercury's change" posts for a reversed transaction: every line negated, correcting the original. */
async function reverseEntry(entryId: string): Promise<void> {
  const lines = await db.select().from(journalLines).where(eq(journalLines.journalEntryId, entryId));
  const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, entryId));
  await postEntry(
    db,
    companyId,
    {
      date: entry?.entryDate ?? today,
      description: "Reversal",
      creationSource: "correction",
      correctsEntryId: entryId,
      lines: lines.map((l) => ({ ledgerId: l.ledgerId, amountCents: -l.amountCents })),
    },
    "mercury-sync",
  );
}
const methodOf = async (entryId: string) => (await lineOf(entryId)).method;
const aiRunCount = () => db.$count(aiRuns, eq(aiRuns.companyId, companyId));

describe("same as last time", () => {
  it("same as last time takes the latest approved category for the payee and direction", async () => {
    const [older, latest, waitingId] = await post([
      ["2026-01-05", "GOOGLE *WORKSPACE 1111 CA", -4500n],
      ["2026-02-03", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", -4500n],
    ]);
    await ownerPicks(older as string, travel, -4500n);
    await ownerPicks(latest as string, software, -4500n);
    const out = await categorizeWaiting(db, null, companyId, { today }, "sync");
    expect(out).toEqual({ status: "aiOff", sameAsLast: 1, left: 0 });
    expect(await lineOf(waitingId as string)).toMatchObject({
      ledgerId: software,
      method: "payee",
      reviewStatus: "unreviewed",
    });
  });

  it("a refund does not take the charge's category", async () => {
    const [charge, refund] = await post([
      ["2026-02-03", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", 4500n],
    ]);
    await ownerPicks(charge as string, software, -4500n);
    expect((await categorizeWaiting(db, null, companyId, { today }, "sync")).left).toBe(1);
    expect(await methodOf(refund as string)).toBeNull();
  });

  it("a newer split pick gives no history, even with an older single-line pick", async () => {
    const [older, split, waitingId] = await post([
      ["2026-01-05", "GOOGLE *WORKSPACE 1111 CA", -4500n],
      ["2026-02-03", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", -4500n],
    ]);
    await ownerPicks(older as string, software, -4500n);
    const splits = [
      { ledgerId: software, amountCents: 2000n },
      { ledgerId: travel, amountCents: 2500n },
    ];
    await recategorizeEntry(db, companyId, split as string, splits, "owner", { reviewed: true });
    expect(await categorizeWaiting(db, null, companyId, { today }, "sync")).toEqual({
      status: "aiOff",
      sameAsLast: 0,
      left: 1,
    });
    expect(await methodOf(waitingId as string)).toBeNull();
  });

  it("a latest pick on a balance-sheet or archived ledger gives no history", async () => {
    const [olderG, latestG, waitingG, olderF, latestF, waitingF] = await post([
      ["2026-01-05", "GOOGLE *WORKSPACE 1111 CA", -4500n],
      ["2026-02-03", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-01-06", "FIGMA MONTHLY", -1500n],
      ["2026-02-06", "FIGMA MONTHLY", -1500n],
      ["2026-03-06", "FIGMA MONTHLY", -1500n],
    ]);
    await ownerPicks(olderG as string, software, -4500n);
    await ownerPicks(latestG as string, await books.ledger("24200"), -4500n);
    await ownerPicks(olderF as string, software, -1500n);
    await ownerPicks(latestF as string, travel, -1500n);
    await db.update(ledgers).set({ archived: true }).where(eq(ledgers.id, travel));
    expect(await categorizeWaiting(db, null, companyId, { today }, "sync")).toEqual({
      status: "aiOff",
      sameAsLast: 0,
      left: 2,
    });
    expect(await methodOf(waitingG as string)).toBeNull();
    expect(await methodOf(waitingF as string)).toBeNull();
  });
});

describe("waitingUncategorized", () => {
  it("groups waiting rows by payee key and direction with their count and signed bank total", async () => {
    const [a, b, refund] = await post([
      ["2026-03-01", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-03-02", "GOOGLE *WORKSPACE 9999 CA", -1500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", 4500n],
    ]);
    const groups = await waitingUncategorized(db, companyId, today);
    expect(groups).toEqual([
      {
        key: "GOOGLE WORKSPACE (in)",
        groupKey: "GOOGLE WORKSPACE",
        direction: "in",
        count: 1,
        totalCents: 4500n,
        entryIds: [refund],
      },
      {
        key: "GOOGLE WORKSPACE (out)",
        groupKey: "GOOGLE WORKSPACE",
        direction: "out",
        count: 2,
        totalCents: -6000n,
        entryIds: expect.arrayContaining([a, b]),
      },
    ]);
  });
});

describe("AI", () => {
  it("AI categorizes the rest; not-sure answers are stored as auto-ai-unsure", async () => {
    const [figmaId, deltaId] = await post([
      ["2026-03-02", "FIGMA MONTHLY", -1500n],
      ["2026-03-04", "DELTA AIR 0062", -32000n],
    ]);
    const registry = await aiWith(() => [
      { group: "FIGMA MONTHLY (out)", ledgerName: "Software and Subscriptions", sure: false, why: "Design tool" },
      { group: "DELTA AIR (out)", ledgerName: "Travel", sure: true, why: "Airline" },
    ]);
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "done",
      sameAsLast: 0,
      ai: 2,
      left: 0,
    });
    expect(await lineOf(figmaId as string)).toMatchObject({
      ledgerId: software,
      method: "auto-ai-unsure",
      reviewStatus: "unreviewed",
    });
    expect(await lineOf(deltaId as string)).toMatchObject({ ledgerId: travel, method: "auto-ai" });
    expect(await aiRunCount()).toBe(1);
  });

  it("asks AI only for what 'Same as last time' left", async () => {
    const [history, waiting, figma] = await post([
      ["2026-02-03", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-03-04", "FIGMA MONTHLY", -1500n],
    ]);
    await ownerPicks(history as string, software, -4500n);
    let prompt = "";
    const registry = await aiWith((p) => {
      prompt = p;
      return [{ group: "FIGMA MONTHLY (out)", ledgerName: "Software and Subscriptions", sure: true, why: "SaaS" }];
    });
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "done",
      sameAsLast: 1,
      ai: 1,
      left: 0,
    });
    expect(prompt).not.toContain("GOOGLE");
    expect(await methodOf(waiting as string)).toBe("payee");
    expect(await methodOf(figma as string)).toBe("auto-ai");
  });

  it("a row the owner categorizes during the AI call keeps the owner's pick and is not counted", async () => {
    const [figmaId, deltaId] = await post([
      ["2026-03-02", "FIGMA MONTHLY", -1500n],
      ["2026-03-04", "DELTA AIR 0062", -32000n],
    ]);
    const fake = fakeAnswering(() => [
      { group: "FIGMA MONTHLY (out)", ledgerName: "Software and Subscriptions", sure: true, why: "SaaS" },
      { group: "DELTA AIR (out)", ledgerName: "Travel", sure: true, why: "Airline" },
    ]);
    const registry = await aiWith(
      () => [],
      whileAsking(fake, () => ownerPicks(figmaId as string, travel, -1500n)),
    );
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "done",
      sameAsLast: 0,
      ai: 1,
      left: 0,
    });
    expect(await lineOf(figmaId as string)).toEqual({ ledgerId: travel, method: "user", reviewStatus: "reviewed" });
    expect(await lineOf(deltaId as string)).toMatchObject({ ledgerId: travel, method: "auto-ai" });
  });

  it("a row whose month is locked during the run is skipped and later rows are still written", async () => {
    const [figmaId, deltaId] = await post([
      ["2026-03-02", "FIGMA MONTHLY", -1500n],
      ["2026-03-04", "DELTA AIR 0062", -32000n],
    ]);
    // FIGMA is answered first, so its (refused) write comes before DELTA's.
    const fake = fakeAnswering(() => [
      { group: "FIGMA MONTHLY (out)", ledgerName: "Software and Subscriptions", sure: true, why: "SaaS" },
      { group: "DELTA AIR (out)", ledgerName: "Travel", sure: true, why: "Airline" },
    ]);
    const registry = await aiWith(
      () => [],
      whileAsking(fake, () => setCloseDate(db, companyId, "2026-03-02", "owner")),
    );
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "done",
      sameAsLast: 0,
      ai: 1,
      left: 0,
    });
    expect(await methodOf(figmaId as string)).toBeNull();
    expect(await lineOf(deltaId as string)).toMatchObject({ ledgerId: travel, method: "auto-ai" });
  });

  it("loose or invalid AI answers leave rows uncategorized", async () => {
    const [figma, cashy, asked, nulled] = await post([
      ["2026-03-02", "FIGMA MONTHLY", -1500n],
      ["2026-03-03", "ATM WITHDRAWAL", -2000n],
      ["2026-03-04", "DELTA AIR 0062", -32000n],
      ["2026-03-05", "MYSTERY SHOP", -700n],
    ]);
    const registry = await aiWith(() => [
      { group: "FIGMA MONTHLY (out)", ledgerName: " software and subscriptions ", sure: true, why: "SaaS" },
      { group: "ATM WITHDRAWAL (out)", ledgerName: "Cash and Cash Equivalents", sure: true, why: "Balance sheet" },
      { group: "NOT ASKED (out)", ledgerName: "Travel", sure: true, why: "Unknown group" },
      { group: "DELTA AIR", ledgerName: "Travel", sure: true, why: "Key without direction" },
      { group: "MYSTERY SHOP (out)", ledgerName: null, sure: false, why: "No idea" },
      { group: "MYSTERY SHOP (out)", ledgerName: "Made Up Ledger", sure: true, why: "Invented" },
    ]);
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "done",
      sameAsLast: 0,
      ai: 1,
      left: 3,
    });
    expect(await lineOf(figma as string)).toMatchObject({ ledgerId: software, method: "auto-ai" });
    for (const id of [cashy, asked, nulled]) expect(await methodOf(id as string)).toBeNull();
  });

  it("AI off: no provider, or autoCategorize false, writes no ai_runs row", async () => {
    await post([["2026-03-02", "FIGMA MONTHLY", -1500n]]);
    const registry = await aiWith(() => [
      { group: "FIGMA MONTHLY (out)", ledgerName: "Software and Subscriptions", sure: true, why: "SaaS" },
    ]);
    expect(await categorizeWaiting(db, null, companyId, { today }, "sync")).toEqual({
      status: "aiOff",
      sameAsLast: 0,
      left: 1,
    });
    await updateAiSettings(db, { autoCategorize: false }, "test");
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "aiOff",
      sameAsLast: 0,
      left: 1,
    });
    await updateAiSettings(db, { autoCategorize: true, enabled: [] }, "test");
    expect((await categorizeWaiting(db, registry, companyId, { today }, "sync")).status).toBe("aiOff");
    expect(await aiRunCount()).toBe(0);
  });

  it("with nothing left for AI, it makes no call", async () => {
    let calls = 0;
    const registry = await aiWith(() => {
      calls++;
      return [];
    });
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "done",
      sameAsLast: 0,
      ai: 0,
      left: 0,
    });
    expect(calls).toBe(0);
    expect(await aiRunCount()).toBe(0);
  });

  it("a provider failure returns aiFailed with its code and leaves the rows untouched", async () => {
    const [history, waiting, figma] = await post([
      ["2026-02-03", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-03-04", "FIGMA MONTHLY", -1500n],
    ]);
    await ownerPicks(history as string, software, -4500n);
    const busy: AiProvider = {
      ...createFakeAiProvider({ answers: () => undefined }),
      run: async () => aiFailure("RATE_LIMITED"),
    };
    const registry = await aiWith(() => [], busy);
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "aiFailed",
      code: "RATE_LIMITED",
      sameAsLast: 1,
      left: 1,
    });
    expect(await methodOf(waiting as string)).toBe("payee");
    expect(await methodOf(figma as string)).toBeNull();
    const runs = await db.select().from(aiRuns).where(eq(aiRuns.companyId, companyId));
    expect(runs.map((r) => [r.ok, r.errorCode])).toEqual([[false, "RATE_LIMITED"]]);
  });

  it("sends only group keys, counts, totals and ledger names", async () => {
    await post([
      ["2026-03-01", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-03-02", "GOOGLE *WORKSPACE 1234 CA", -4500n],
    ]);
    let prompt = "";
    const registry = await aiWith((p) => {
      prompt = p;
      return [];
    });
    await categorizeWaiting(db, registry, companyId, { today }, "sync");
    expect(prompt).toContain("- GOOGLE WORKSPACE (out): 2, -90.00");
    expect(prompt).toContain("- Software and Subscriptions");
    expect(prompt).not.toContain("GOOGLE *WORKSPACE 1234 CA");
    expect(prompt).not.toContain("2026-03-0");
    expect(prompt).not.toContain("Mercury Checking");
    expect(prompt).not.toContain("-45.00");
    expect(prompt).not.toContain("Cash and Cash Equivalents");
    expect(prompt).not.toContain("Uncategorized");
  });

  it("splits 150 groups into two AI calls", async () => {
    const letters = (i: number) => String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26));
    await post(Array.from({ length: 150 }, (_, i) => ["2026-03-02", `SHOP ${letters(i)}`, -100n - BigInt(i)] as const));
    const groupsPerCall: number[] = [];
    const registry = await aiWith((p) => {
      groupsPerCall.push(p.split("\n").filter((l) => /^- SHOP [A-Z]{2} \(out\):/.test(l)).length);
      return [];
    });
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toMatchObject({
      status: "done",
      left: 150,
    });
    expect(groupsPerCall).toEqual([100, 50]);
    expect(await aiRunCount()).toBe(2);
  });

  it("the sync's categorize step with the local model not running says so and records nothing", async () => {
    const [figma] = await post([["2026-03-04", "FIGMA MONTHLY", -1500n]]);
    const net = guardedFetch();
    const registry = createAiRegistry([createLocalModelProvider({ secrets: createMemorySecretStore(), fetch: net })]);
    await updateAiSettings(db, { enabled: ["local"], defaultProvider: "local" }, "test");
    await updateLocalModelSettings(db, { address: await closedLocalPort(), textModel: "qwen2.5:7b" }, "test");
    await loadLocalModelSettings(db, registry);
    expect(await categorizeWaiting(db, registry, companyId, { today }, "sync")).toEqual({
      status: "aiFailed",
      code: "SERVER_NOT_RUNNING",
      sameAsLast: 0,
      left: 1,
    });
    expect(await aiRunCount()).toBe(0);
    expect(await methodOf(figma as string)).toBeNull();
    expect(findRetiredWords(aiErrorMessage("SERVER_NOT_RUNNING"))).toEqual([]);
    expect(net.strays).toEqual([]);
  });
});

describe("what it never touches", () => {
  it("never touches locked months, reviewed rows, owner picks, corrections, or deposits waiting for an invoice match", async () => {
    const [history, locked, approved, ownerPick, deposit, depositHistory, reversal, correction] = await post([
      ["2026-01-20", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-01-25", "GOOGLE *WORKSPACE 3333 CA", -4500n],
      ["2026-03-01", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-03-02", "GOOGLE *WORKSPACE 5678 CA", -4500n],
      ["2026-03-05", "BRIGHT CO PAYMENT", 50000n],
      ["2026-02-05", "BRIGHT CO PAYMENT", 20000n],
      ["2026-03-03", "GOOGLE *WORKSPACE 7777 CA", -4500n],
      ["2026-03-04", "GOOGLE *WORKSPACE 8888 CA", -4500n],
    ]);
    await ownerPicks(history as string, software, -4500n);
    await ownerPicks(depositHistory as string, await books.ledger("41000"), 20000n);
    await setCloseDate(db, companyId, "2026-01-31", "test");
    await setReviewStatus(db, companyId, [approved as string], "reviewed", "owner");
    await db
      .update(journalEntries)
      .set({ categorizationMethod: "user" })
      .where(eq(journalEntries.id, ownerPick as string));
    // A Mercury reversal points back at the entry it reverses; a correction entry says so in its source.
    await db
      .update(journalEntries)
      .set({ correctsEntryId: approved as string })
      .where(eq(journalEntries.id, reversal as string));
    await db
      .update(journalEntries)
      .set({ creationSource: "correction" })
      .where(eq(journalEntries.id, correction as string));
    const customerId = crypto.randomUUID();
    await db.insert(customers).values({ id: customerId, companyId, name: "Bright Co" });
    await db.insert(invoices).values({
      id: crypto.randomUUID(),
      companyId,
      referenceNumber: "INV-0001",
      customerId,
      effectiveDate: "2026-02-20",
      dueDate: "2026-03-06",
      status: "open",
      grossCents: 50000n,
      remainingCents: 50000n,
    });
    const before = await Promise.all(
      [locked, approved, ownerPick, deposit, reversal, correction].map((id) => lineOf(id as string)),
    );

    expect(await waitingUncategorized(db, companyId, today)).toEqual([]);
    expect(await categorizeWaiting(db, null, companyId, { today }, "sync")).toEqual({
      status: "aiOff",
      sameAsLast: 0,
      left: 0,
    });
    const after = await Promise.all(
      [locked, approved, ownerPick, deposit, reversal, correction].map((id) => lineOf(id as string)),
    );
    expect(after).toEqual(before);
  });

  it("never touches the original a Mercury reversal points at (#16)", async () => {
    const [original, other] = (await post([
      ["2026-03-01", "GOOGLE *WORKSPACE 1234 CA", -4500n],
      ["2026-03-02", "GOOGLE *WORKSPACE 5678 CA", -4500n],
    ])) as string[];
    await reverseEntry(original as string);
    const waiting = await waitingUncategorized(db, companyId, today);
    expect(waiting.flatMap((g) => g.entryIds)).toEqual([other]);
  });

  it("does nothing in the demo business", async () => {
    await post([["2026-03-02", "FIGMA MONTHLY", -1500n]]);
    await db.update(companies).set({ isDemo: true }).where(eq(companies.id, companyId));
    expect(await waitingUncategorized(db, companyId, today)).toEqual([]);
  });
});

describe("settings and prompt", () => {
  it("autoCategorize reads as on when the saved settings predate it, and a patch of another field keeps it off", async () => {
    expect((await getAiSettings(db)).autoCategorize).toBe(true);
    await updateAiSettings(db, { autoCategorize: false }, "test");
    await updateAiSettings(db, { enabled: ["fake"] }, "test");
    expect((await getAiSettings(db)).autoCategorize).toBe(false);
  });

  it("the prompt lists one line per group and the ledgers", () => {
    const prompt = autoCategorizePrompt(
      [
        {
          key: "DELTA AIR (out)",
          groupKey: "DELTA AIR",
          direction: "out",
          count: 3,
          totalCents: -123456n,
          entryIds: ["entry-1", "entry-2", "entry-3"],
        },
      ],
      ["Travel"],
    );
    expect(prompt).toContain("- DELTA AIR (out): 3, -1,234.56");
    expect(prompt).toContain("- Travel");
    expect(prompt).not.toContain("entry-");
  });
});

describe("after a file is added (categorizeWaitingRows)", () => {
  it("categorizes what a file import left waiting, the same way the sync does", async () => {
    const [figmaId] = await post([["2026-03-02", "FIGMA MONTHLY", -1500n]]);
    const registry = await aiWith(() => [
      { group: "FIGMA MONTHLY (out)", ledgerName: "Software and Subscriptions", sure: true, why: "Design tool" },
    ]);
    expect(await categorizeWaitingRows(db, registry, companyId, { today }, "import")).toEqual({
      status: "done",
      sameAsLast: 0,
      ai: 1,
      left: 0,
    });
    expect(await lineOf(figmaId as string)).toMatchObject({ ledgerId: software, reviewStatus: "unreviewed" });
  });

  it("reads aiOff with no provider and still fills 'Same as last time'", async () => {
    const [history, waiting] = await post([
      ["2026-02-03", "GOOGLE *WORKSPACE 2222 CA", -4500n],
      ["2026-03-03", "GOOGLE *WORKSPACE 1234 CA", -4500n],
    ]);
    await ownerPicks(history as string, software, -4500n);
    expect(await categorizeWaitingRows(db, null, companyId, { today }, "import")).toEqual({
      status: "aiOff",
      sameAsLast: 1,
      left: 0,
    });
    expect(await methodOf(waiting as string)).toBe("payee");
  });

  it("includes the demo business, which the sync's step leaves alone", async () => {
    const [figmaId] = await post([["2026-03-02", "FIGMA MONTHLY", -1500n]]);
    await db.update(companies).set({ isDemo: true }).where(eq(companies.id, companyId));
    const registry = await aiWith(() => [
      { group: "FIGMA MONTHLY (out)", ledgerName: "Software and Subscriptions", sure: true, why: "Design tool" },
    ]);
    expect((await categorizeWaiting(db, registry, companyId, { today }, "sync")).status).toBe("done");
    expect(await methodOf(figmaId as string)).not.toBe("auto-ai");
    expect(await categorizeWaitingRows(db, registry, companyId, { today }, "import")).toEqual({
      status: "done",
      sameAsLast: 0,
      ai: 1,
      left: 0,
    });
    expect(await lineOf(figmaId as string)).toMatchObject({ ledgerId: software, method: "auto-ai" });
  });

  it("never throws: an unexpected failure reads as aiFailed", async () => {
    await post([["2026-03-02", "FIGMA MONTHLY", -1500n]]);
    const broken = { ...db, execute: () => Promise.reject(new Error("boom")) } as unknown as BooksDb;
    expect(await categorizeWaitingRows(broken, null, companyId, { today }, "import")).toEqual({
      status: "aiFailed",
      code: "PROVIDER_ERROR",
      sameAsLast: 0,
      left: 0,
    });
  });
});
