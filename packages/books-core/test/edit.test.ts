import { fileURLToPath } from "node:url";
import { and, asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, journalEntries, journalLines, ledgers, lineTags, tags } from "../src/db/schema.ts";
import {
  archiveLedger,
  createCompany,
  deleteManualEntry,
  getEntryDetail,
  importMercuryExport,
  listJournalEntries,
  listTransactions,
  postEntry,
  recategorizeEntry,
  restoreCategorization,
  setReviewStatus,
  updateManualEntry,
  upsertLedgers,
} from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));

describe("edit services", () => {
  let db: BooksDb;
  let mirrorId: string;
  const make = async (name: string, kind: "working" | "mirror" = "working"): Promise<string> => {
    const { id } = await createCompany(db, { name, booksStartDate: "2025-01-01", kind });
    await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: kind, actor: "test" });
    return id;
  };
  beforeAll(async () => {
    db = await newTestDb();
    mirrorId = await make("Edit mirror", "mirror");
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  const ledgerId = async (cid: string, name: string): Promise<string> => {
    const [row] = await db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, cid), eq(ledgers.name, name)));
    if (!row) throw new Error(`no ledger ${name}`);
    return row.id;
  };
  const entryId = async (cid: string, prefix: string): Promise<string> => {
    const { rows } = await listTransactions(db, cid, {});
    const row = rows.find((r) => r.description.startsWith(prefix));
    if (!row) throw new Error(`no entry ${prefix}`);
    return row.entryId;
  };
  const audits = async (cid: string, action: string, entity?: string) =>
    (
      await db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.companyId, cid), eq(auditLog.action, action)))
        .orderBy(asc(auditLog.id))
    ).filter((a) => entity === undefined || a.entityId === entity);

  describe("recategorizeEntry", () => {
    let cid: string;
    let meals: string;
    let software: string;
    beforeAll(async () => {
      cid = await make("Recat");
      meals = await ledgerId(cid, "Meals");
      software = await ledgerId(cid, "Software and Subscriptions");
    });

    it("replaces non-bank lines with splits and marks the entry manual", async () => {
      const e7 = await entryId(cid, "E7");
      const before = await getEntryDetail(db, cid, e7);
      await recategorizeEntry(
        db,
        cid,
        e7,
        [
          { ledgerId: meals, amountCents: 10000n, memo: "lunch" },
          { ledgerId: software, amountCents: 5000n },
        ],
        "tester",
      );
      const after = await getEntryDetail(db, cid, e7);
      const bankBefore = before.lines.filter((l) => l.bankTransactionId !== null);
      expect(after.lines.filter((l) => l.bankTransactionId !== null)).toEqual(bankBefore);
      const split = after.lines.filter((l) => l.bankTransactionId === null);
      expect(split.map((l) => [l.ledgerName, l.amountCents, l.memo])).toEqual([
        ["Meals", 10000n, "lunch"],
        ["Software and Subscriptions", 5000n, null],
      ]);
      expect(after.entry.badge).toBe("manual");
      expect(after.entry.reviewStatus).toBe(before.entry.reviewStatus);

      const [row] = await audits(cid, "entry.recategorize", e7);
      expect(row?.actor).toBe("tester");
      expect(row?.before).toEqual([expect.objectContaining({ amountCents: "15000" })]);
      expect(row?.after).toEqual([
        expect.objectContaining({ ledgerId: meals, amountCents: "10000", memo: "lunch" }),
        expect.objectContaining({ ledgerId: software, amountCents: "5000" }),
      ]);
    });

    it("rejects splits that do not balance and leaves the entry unchanged", async () => {
      const e8 = await entryId(cid, "E8");
      const before = await getEntryDetail(db, cid, e8);
      await expect(recategorizeEntry(db, cid, e8, [{ ledgerId: meals, amountCents: 749n }], "t")).rejects.toMatchObject(
        {
          code: "SPLITS_DO_NOT_BALANCE",
        },
      );
      expect((await getEntryDetail(db, cid, e8)).lines).toEqual(before.lines);
    });

    it("rejects zero lines and unknown ledgers", async () => {
      const e8 = await entryId(cid, "E8");
      await expect(
        recategorizeEntry(
          db,
          cid,
          e8,
          [
            { ledgerId: meals, amountCents: 750n },
            { ledgerId: software, amountCents: 0n },
          ],
          "t",
        ),
      ).rejects.toMatchObject({ code: "ZERO_LINE" });
      await expect(
        recategorizeEntry(db, cid, e8, [{ ledgerId: "nope", amountCents: 750n }], "t"),
      ).rejects.toMatchObject({ code: "UNKNOWN_LEDGER" });
    });

    it("refuses closed-period entries", async () => {
      const e4 = await entryId(cid, "E4");
      await expect(
        recategorizeEntry(db, cid, e4, [{ ledgerId: meals, amountCents: 30000n }], "t"),
      ).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    });

    it("refuses an entry with no bank line", async () => {
      const { id } = await postEntry(
        db,
        cid,
        {
          date: "2026-04-01",
          description: "manual",
          creationSource: "manual",
          lines: [
            { ledgerId: meals, amountCents: 100n },
            { ledgerId: software, amountCents: -100n },
          ],
        },
        "t",
      );
      await expect(recategorizeEntry(db, cid, id, [{ ledgerId: meals, amountCents: 1n }], "t")).rejects.toMatchObject({
        code: "NOT_A_BANK_ENTRY",
      });
    });

    it("checks NOT_FOUND, then READ_ONLY_COMPANY, then CLOSED_PERIOD, then the rest", async () => {
      await expect(recategorizeEntry(db, cid, "missing", [], "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(recategorizeEntry(db, mirrorId, "missing", [], "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
      const m7 = await entryId(mirrorId, "E7");
      const mMeals = await ledgerId(mirrorId, "Meals");
      await expect(
        recategorizeEntry(db, mirrorId, m7, [{ ledgerId: mMeals, amountCents: 15000n }], "t"),
      ).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
      // Closed period outranks invalid splits.
      const e4 = await entryId(cid, "E4");
      await expect(recategorizeEntry(db, cid, e4, [{ ledgerId: "nope", amountCents: 0n }], "t")).rejects.toMatchObject({
        code: "CLOSED_PERIOD",
      });
    });
  });

  describe("recategorize, reviewed and restore", () => {
    let cid: string;
    let meals: string;
    let software: string;
    beforeAll(async () => {
      cid = await make("Pick");
      meals = await ledgerId(cid, "Meals");
      software = await ledgerId(cid, "Software and Subscriptions");
    });
    const entryRow = async (id: string) => {
      const [row] = await db.select().from(journalEntries).where(eq(journalEntries.id, id));
      if (!row) throw new Error("no entry");
      return row;
    };
    const categoryLedgers = async (id: string): Promise<string[]> =>
      (await getEntryDetail(db, cid, id)).lines.filter((l) => l.bankTransactionId === null).map((l) => l.ledgerId);

    it("a user pick marks the entry reviewed and returns the prior state", async () => {
      const id = await entryId(cid, "E8");
      const was = await entryRow(id);
      const priorLedgers = await categoryLedgers(id);
      const prior = await recategorizeEntry(db, cid, id, [{ ledgerId: software, amountCents: 750n }], "owner", {
        reviewed: true,
      });
      expect(prior).toMatchObject({ entryId: id, method: was.categorizationMethod, reviewStatus: was.reviewStatus });
      expect(prior.splits.map((s) => s.ledgerId)).toEqual(priorLedgers);
      const row = await entryRow(id);
      expect(row.reviewStatus).toBe("reviewed");
      expect(row.categorizationMethod).toBe("user");
      const last = (await audits(cid, "entry.recategorize", id)).at(-1);
      expect(last?.after).toMatchObject({ reviewStatus: "reviewed" });
    });

    it("a system recategorize without `reviewed` leaves the review status alone", async () => {
      const id = await entryId(cid, "E8");
      await setReviewStatus(db, cid, [id], "unreviewed", "t");
      await recategorizeEntry(db, cid, id, [{ ledgerId: meals, amountCents: 750n }], "sync", { method: "rule" });
      expect((await entryRow(id)).reviewStatus).toBe("unreviewed");
    });

    it("restoreCategorization puts back the splits, the method and the review status, audited", async () => {
      const id = await entryId(cid, "E7");
      await setReviewStatus(db, cid, [id], "unreviewed", "t");
      const was = await entryRow(id);
      const ledgersBefore = await categoryLedgers(id);
      const prior = await recategorizeEntry(db, cid, id, [{ ledgerId: meals, amountCents: 15000n }], "owner", {
        reviewed: true,
      });
      expect((await entryRow(id)).reviewStatus).toBe("reviewed");
      const recats = (await audits(cid, "entry.recategorize", id)).length;
      await restoreCategorization(db, cid, prior, "owner");
      const now = await entryRow(id);
      expect(now.reviewStatus).toBe("unreviewed");
      expect(now.categorizationMethod).toBe(was.categorizationMethod);
      expect(await categoryLedgers(id)).toEqual(ledgersBefore);
      expect(await audits(cid, "entry.restore_categorization", id)).toHaveLength(1);
      expect(await audits(cid, "entry.recategorize", id)).toHaveLength(recats);
    });

    it("restoreCategorization refuses a closed period with CLOSED_PERIOD", async () => {
      const id = await entryId(cid, "E4");
      const snapshot = {
        entryId: id,
        splits: [{ ledgerId: meals, amountCents: 30000n }],
        method: null,
        reviewStatus: "unreviewed" as const,
      };
      await expect(restoreCategorization(db, cid, snapshot, "owner")).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    });
  });

  describe("setReviewStatus", () => {
    it("updates, is idempotent and is all-or-nothing on locked entries", async () => {
      const cid = await make("Review");
      const [e8, e9, e4] = [await entryId(cid, "E8"), await entryId(cid, "E9"), await entryId(cid, "E4")];
      await expect(setReviewStatus(db, cid, [e8, e9], "reviewed", "tester")).resolves.toEqual({ updated: 2 });
      expect((await getEntryDetail(db, cid, e8)).entry.reviewStatus).toBe("reviewed");
      await expect(setReviewStatus(db, cid, [e8, e9], "reviewed", "tester")).resolves.toEqual({ updated: 0 });
      expect(await audits(cid, "entry.review", e8)).toHaveLength(1);

      await expect(setReviewStatus(db, cid, [e8, e4], "unreviewed", "tester")).rejects.toMatchObject({
        code: "CLOSED_PERIOD",
      });
      expect((await getEntryDetail(db, cid, e8)).entry.reviewStatus).toBe("reviewed");
      await expect(setReviewStatus(db, cid, [e8, "missing"], "unreviewed", "t")).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      await expect(
        setReviewStatus(db, mirrorId, [await entryId(mirrorId, "E8")], "reviewed", "t"),
      ).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    });
  });

  describe("manual entries", () => {
    let cid: string;
    let checking: string;
    let owner: string;
    beforeAll(async () => {
      cid = await make("Manual");
      checking = await ledgerId(cid, "Checking");
      owner = await ledgerId(cid, "Owner Contributions");
    });
    const journalRow = async (c: string, id: string) =>
      (await listJournalEntries(db, c, { limit: 500 })).rows.find((r) => r.entryId === id);
    const input = (cents: bigint, date = "2026-04-01") => ({
      date,
      description: "Manual adj",
      creationSource: "manual",
      lines: [
        { ledgerId: checking, amountCents: cents },
        { ledgerId: owner, amountCents: -cents },
      ],
    });

    it("updates then deletes, auditing post, update and delete", async () => {
      const { id } = await postEntry(db, cid, input(1000n), "t");
      await updateManualEntry(db, cid, id, input(2500n, "2026-04-02"), "t");
      expect(await journalRow(cid, id)).toMatchObject({ entryId: id, amountCents: 2500n, date: "2026-04-02" });
      await deleteManualEntry(db, cid, id, "t");
      expect(await journalRow(cid, id)).toBeUndefined();
      const all = await db
        .select()
        .from(auditLog)
        .where(and(eq(auditLog.entityId, id)));
      expect(all.map((a) => a.action).sort()).toEqual(["entry.delete", "entry.post", "entry.update"]);
    });

    it("refuses locked entries and moves into a closed period", async () => {
      const { rows } = await listJournalEntries(db, cid, { creationSources: ["manual"], to: "2025-01-01" });
      const e1 = rows.find((r) => r.description.startsWith("E1"))?.entryId;
      if (!e1) throw new Error("no E1");
      await expect(updateManualEntry(db, cid, e1, input(5n), "t")).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
      await expect(deleteManualEntry(db, cid, e1, "t")).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
      const { id } = await postEntry(db, cid, input(1000n), "t");
      await expect(updateManualEntry(db, cid, id, input(1000n, "2025-06-01"), "t")).rejects.toMatchObject({
        code: "CLOSED_PERIOD",
      });
    });

    it("refuses bank entries, bad input and the mirror", async () => {
      const e8 = await entryId(cid, "E8");
      await expect(updateManualEntry(db, cid, e8, input(5n), "t")).rejects.toMatchObject({ code: "NOT_MANUAL" });
      await expect(deleteManualEntry(db, cid, e8, "t")).rejects.toMatchObject({ code: "NOT_MANUAL" });
      const { id } = await postEntry(db, cid, input(1000n), "t");
      const bad = { ...input(1000n), lines: [{ ledgerId: checking, amountCents: 1000n }] };
      await expect(updateManualEntry(db, cid, id, bad, "t")).rejects.toMatchObject({ code: "TOO_FEW_LINES" });
      await expect(updateManualEntry(db, cid, "missing", input(5n), "t")).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(
        updateManualEntry(db, mirrorId, await entryId(mirrorId, "E8"), input(5n), "t"),
      ).rejects.toMatchObject({
        code: "READ_ONLY_COMPANY",
      });
      // The failed update left the entry intact.
      expect((await getEntryDetail(db, cid, id)).lines).toHaveLength(2);
    });
  });

  describe("line tags", () => {
    let cid: string;
    let t1: string;
    let t2: string;
    const tagIdsOn = async (entry: string, ledger: string): Promise<string[]> =>
      (
        await db
          .select({ tagId: lineTags.tagId })
          .from(lineTags)
          .innerJoin(journalLines, eq(journalLines.id, lineTags.journalLineId))
          .where(and(eq(journalLines.journalEntryId, entry), eq(journalLines.ledgerId, ledger)))
          .orderBy(asc(lineTags.tagId))
      ).map((r) => r.tagId);
    beforeAll(async () => {
      cid = await make("Tags");
      [t1, t2] = ["tag-one", "tag-two"].map((n) => `${n}-${crypto.randomUUID()}`) as [string, string];
      await db.insert(tags).values([
        { id: t1, companyId: cid, name: "One" },
        { id: t2, companyId: cid, name: "Two" },
      ]);
    });

    it("keeps, replaces and audits tags through recategorize", async () => {
      const e7 = await entryId(cid, "E7");
      const transfers = await ledgerId(cid, "Transfers Between Accounts");
      const meals = await ledgerId(cid, "Meals");
      const software = await ledgerId(cid, "Software and Subscriptions");
      const [line] = await db
        .select({ id: journalLines.id })
        .from(journalLines)
        .where(and(eq(journalLines.journalEntryId, e7), eq(journalLines.ledgerId, transfers)));
      await db.insert(lineTags).values({ companyId: cid, journalLineId: line?.id ?? "", tagId: t1 });

      await recategorizeEntry(db, cid, e7, [{ ledgerId: transfers, amountCents: 15000n }], "t");
      expect(await tagIdsOn(e7, transfers)).toEqual([t1]);

      await recategorizeEntry(
        db,
        cid,
        e7,
        [
          { ledgerId: meals, amountCents: 10000n, tagIds: [t2] },
          { ledgerId: software, amountCents: 5000n },
        ],
        "t",
      );
      expect(await tagIdsOn(e7, meals)).toEqual([t2]);
      // A new ledger with no tagIds of its own keeps the entry's tags (those of the lines it replaces).
      expect(await tagIdsOn(e7, software)).toEqual([t1]);
      expect(await tagIdsOn(e7, transfers)).toEqual([]);
      const last = (await audits(cid, "entry.recategorize", e7)).at(-1);
      expect(last?.before).toEqual([expect.objectContaining({ ledgerId: transfers, tagIds: [t1] })]);
      expect(last?.after).toEqual([
        expect.objectContaining({ ledgerId: meals, tagIds: [t2] }),
        expect.objectContaining({ ledgerId: software, tagIds: [t1] }),
      ]);
    });

    it("rejects unknown tag ids without changing anything", async () => {
      const e8 = await entryId(cid, "E8");
      const meals = await ledgerId(cid, "Meals");
      await expect(
        recategorizeEntry(db, cid, e8, [{ ledgerId: meals, amountCents: 750n, tagIds: ["nope"] }], "t"),
      ).rejects.toMatchObject({ code: "UNKNOWN_TAG" });
      expect((await getEntryDetail(db, cid, e8)).lines.map((l) => l.ledgerName)).toContain(
        "Uncategorized Cash Outflow",
      );
    });

    it("keeps tags through updateManualEntry unless tagIds says otherwise", async () => {
      const checking = await ledgerId(cid, "Checking");
      const owner = await ledgerId(cid, "Owner Contributions");
      const lines = (cents: bigint, ownerTags?: string[]) => [
        { ledgerId: checking, amountCents: cents },
        { ledgerId: owner, amountCents: -cents, ...(ownerTags ? { tagIds: ownerTags } : {}) },
      ];
      const base = { date: "2026-05-01", description: "Tagged", creationSource: "manual" };
      const { id } = await postEntry(db, cid, { ...base, lines: lines(1000n) }, "t");
      const [ownerLine] = await db
        .select({ id: journalLines.id })
        .from(journalLines)
        .where(and(eq(journalLines.journalEntryId, id), eq(journalLines.ledgerId, owner)));
      await db.insert(lineTags).values({ companyId: cid, journalLineId: ownerLine?.id ?? "", tagId: t1 });

      await updateManualEntry(db, cid, id, { ...base, lines: lines(2000n) }, "t");
      expect(await tagIdsOn(id, owner)).toEqual([t1]);
      expect(await tagIdsOn(id, checking)).toEqual([]);
      await updateManualEntry(db, cid, id, { ...base, lines: lines(3000n, [t2]) }, "t");
      expect(await tagIdsOn(id, owner)).toEqual([t2]);
      const upd = (await audits(cid, "entry.update", id)).at(-1);
      expect(upd?.before).toMatchObject({ lines: [expect.anything(), expect.objectContaining({ tagIds: [t1] })] });
      expect(upd?.after).toMatchObject({ lines: [expect.anything(), expect.objectContaining({ tagIds: [t2] })] });
      await expect(
        updateManualEntry(db, cid, id, { ...base, lines: lines(3000n, ["nope"]) }, "t"),
      ).rejects.toMatchObject({ code: "UNKNOWN_TAG" });
      expect(await tagIdsOn(id, owner)).toEqual([t2]);
    });
  });

  describe("archiveLedger", () => {
    it("enforces required, children and balance rules, then archives", async () => {
      const cid = await make("Archive");
      await expect(archiveLedger(db, cid, await ledgerId(cid, "Retained Earnings"), "t")).rejects.toMatchObject({
        code: "LEDGER_REQUIRED",
      });
      await expect(archiveLedger(db, cid, await ledgerId(cid, "Technology"), "t")).rejects.toMatchObject({
        code: "LEDGER_HAS_CHILDREN",
      });
      await expect(archiveLedger(db, cid, await ledgerId(cid, "Meals"), "t")).rejects.toMatchObject({
        code: "LEDGER_HAS_BALANCE",
      });
      await expect(archiveLedger(db, cid, "missing", "t")).rejects.toMatchObject({ code: "NOT_FOUND" });

      const ids = await upsertLedgers(db, cid, [
        { sortCode: "59000", name: "Empty", type: "expense", subType: "operatingExpenses", normalSide: "debit" },
      ]);
      const empty = ids.get("59000");
      if (!empty) throw new Error("no ledger");
      await archiveLedger(db, cid, empty, "tester");
      const [row] = await db.select({ archived: ledgers.archived }).from(ledgers).where(eq(ledgers.id, empty));
      expect(row?.archived).toBe(true);
      expect(await audits(cid, "ledger.archive", empty)).toHaveLength(1);
    });

    it("archives a zero-balance ledger that has closed-period lines", async () => {
      const cid = await make("Archive closed");
      const ids = await upsertLedgers(db, cid, [
        { sortCode: "59100", name: "Wash", type: "expense", subType: "operatingExpenses", normalSide: "debit" },
      ]);
      const wash = ids.get("59100");
      if (!wash) throw new Error("no ledger");
      const checking = await ledgerId(cid, "Checking");
      await db.transaction(async (tx) => {
        await tx.execute(sql`set local books.bypass_lock = 'on'`);
        const entry = crypto.randomUUID();
        await tx.insert(journalEntries).values({
          id: entry,
          companyId: cid,
          entryDate: "2025-02-01",
          description: "wash",
          creationSource: "manual",
        });
        await tx.insert(journalLines).values([
          { id: crypto.randomUUID(), companyId: cid, journalEntryId: entry, ledgerId: wash, amountCents: 100n },
          { id: crypto.randomUUID(), companyId: cid, journalEntryId: entry, ledgerId: checking, amountCents: -100n },
          { id: crypto.randomUUID(), companyId: cid, journalEntryId: entry, ledgerId: wash, amountCents: -100n },
          { id: crypto.randomUUID(), companyId: cid, journalEntryId: entry, ledgerId: checking, amountCents: 100n },
        ]);
      });
      await archiveLedger(db, cid, wash, "t");
      const [row] = await db.select({ archived: ledgers.archived }).from(ledgers).where(eq(ledgers.id, wash));
      expect(row?.archived).toBe(true);
    });
  });
});
