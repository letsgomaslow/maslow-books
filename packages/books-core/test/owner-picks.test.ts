import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import { auditLog, companies, journalEntries } from "../src/db/schema.ts";
import {
  approveEarlierOwnerPicks,
  createCompany,
  getOwnerPicksBackfilled,
  importMercuryExport,
  listTransactions,
  OWNER_PICKS_ACTOR,
  setReviewStatus,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";

/** One method per entry, in order: the owner's pick, the AI's, a rule's, an invoice match, and none yet. */
const METHODS = ["user", "ai", "rule", "matched", null] as const;

describe("approveEarlierOwnerPicks", () => {
  let db: BooksDb;
  let n = 0;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  /** A company holding the mini export, every entry waiting; the first five get the methods above. */
  async function seed(opts: { kind?: "working" | "mirror"; isDemo?: boolean } = {}) {
    const kind = opts.kind ?? "working";
    const name = `Picks ${++n}`;
    const { id } = await createCompany(db, { name, booksStartDate: "2025-01-01", kind, isDemo: opts.isDemo });
    await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: id, mode: kind, actor: "test" });
    await db.update(companies).set({ closeDate: null }).where(eq(companies.id, id));
    await db
      .update(journalEntries)
      .set({ reviewStatus: "unreviewed", categorizationMethod: null })
      .where(eq(journalEntries.companyId, id));
    const { rows } = await listTransactions(db, id, {});
    const picked = rows.slice(0, METHODS.length);
    for (const [i, r] of picked.entries()) {
      await db.update(journalEntries).set({ categorizationMethod: METHODS[i] }).where(eq(journalEntries.id, r.entryId));
    }
    return { companyId: id, ids: picked.map((r) => r.entryId), dates: picked.map((r) => r.date) };
  }
  const statusOf = async (id: string) =>
    (await db.select().from(journalEntries).where(eq(journalEntries.id, id)))[0]?.reviewStatus;
  const reviewedCount = (companyId: string) =>
    db.$count(
      journalEntries,
      and(eq(journalEntries.companyId, companyId), eq(journalEntries.reviewStatus, "reviewed")),
    );

  it("marks the owner's own import picks reviewed and leaves rule, matched and uncategorized rows waiting", async () => {
    const { companyId, ids } = await seed();
    const r = await approveEarlierOwnerPicks(db, companyId);
    expect(r).toEqual({ updated: 2, alreadyDone: false });
    expect(await Promise.all(ids.map(statusOf))).toEqual([
      "reviewed",
      "reviewed",
      "unreviewed",
      "unreviewed",
      "unreviewed",
    ]);
    expect(await reviewedCount(companyId)).toBe(2);
    const audits = await db.select().from(auditLog).where(eq(auditLog.companyId, companyId));
    expect(audits.map((a) => a.actor)).toContain(OWNER_PICKS_ACTOR);
    expect(await getOwnerPicksBackfilled(db)).toContain(companyId);
  });

  it("runs only once: a later 'unreviewed' toggle by the owner is not undone", async () => {
    const { companyId, ids } = await seed();
    await approveEarlierOwnerPicks(db, companyId);
    await setReviewStatus(db, companyId, [ids[0] as string], "unreviewed", "owner");
    expect(await approveEarlierOwnerPicks(db, companyId)).toEqual({ updated: 0, alreadyDone: true });
    expect(await statusOf(ids[0] as string)).toBe("unreviewed");
  });

  it("skips picks in a closed period and counts only those it updated", async () => {
    const { companyId, ids, dates } = await seed();
    await db
      .update(companies)
      .set({ closeDate: dates[0] as string })
      .where(eq(companies.id, companyId));
    const r = await approveEarlierOwnerPicks(db, companyId);
    expect(await statusOf(ids[0] as string)).toBe("unreviewed");
    expect(r.alreadyDone).toBe(false);
    expect(r.updated).toBe(await reviewedCount(companyId));
    expect(await getOwnerPicksBackfilled(db)).toContain(companyId);
  });

  it("never touches the mirror or the demo business", async () => {
    const mirror = await seed({ kind: "mirror" });
    const demo = await seed({ isDemo: true });
    for (const { companyId, ids } of [mirror, demo]) {
      expect(await approveEarlierOwnerPicks(db, companyId)).toEqual({ updated: 0, alreadyDone: false });
      expect(await statusOf(ids[0] as string)).toBe("unreviewed");
      expect(await getOwnerPicksBackfilled(db)).not.toContain(companyId);
    }
  });
});
