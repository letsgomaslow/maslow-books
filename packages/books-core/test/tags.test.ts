import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, eq, isNotNull, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type BooksDb, closeDatabase } from "../src/db/client.ts";
import {
  auditLog,
  bankTransactions,
  journalEntries,
  journalLines,
  ledgers,
  lineTags,
  sourceAccounts,
  tags,
} from "../src/db/schema.ts";
import {
  createCompany,
  createTag,
  createTagGroup,
  deleteTag,
  deleteTagGroup,
  getEntryDetail,
  importMercuryExport,
  listTags,
  listTransactions,
  postEntry,
  recategorizeEntry,
  renameTagGroup,
  setEntryTags,
  setTaxesFiledThrough,
  updateTag,
} from "../src/index.ts";
import { booksSnapshot, newTestDb, withFixtureCopy } from "./helpers.ts";

/** The mini export's one tag group. */
const DEPARTMENT = "bef8f192-b0e5-457f-a755-66dc4dbaf350";

interface ExportTag {
  id: string;
  name: string;
  tagGroupId: string | null;
  enabled?: boolean;
}

interface ExportEntry {
  description?: string;
  lineEntries: { transactionId?: string | null; tags?: string[] }[];
}

/** Appends `tags` to the copy's tags.json and puts them on the category lines of the entries named in `on`. */
async function addExportTags(dir: string, list: ExportTag[], on: Record<string, string[]>): Promise<void> {
  const tagsFile = join(dir, "tags.json");
  const existing = JSON.parse(await readFile(tagsFile, "utf8")) as ExportTag[];
  await writeFile(tagsFile, JSON.stringify([...existing, ...list], null, 2));
  const entriesDir = join(dir, "journal-entries");
  const pending = new Set(Object.keys(on));
  for (const name of await readdir(entriesDir)) {
    const file = join(entriesDir, name);
    const records = (await readFile(file, "utf8")).split("\n").filter((l) => l.trim() !== "");
    const entries = records.map((r) => JSON.parse(r) as ExportEntry);
    for (const e of entries) {
      const label = (e.description ?? "").split(" ")[0] ?? "";
      const tagIds = on[label];
      if (!tagIds) continue;
      for (const line of e.lineEntries) if (!line.transactionId) line.tags = tagIds;
      pending.delete(label);
    }
    await writeFile(file, `${entries.map((e) => JSON.stringify(e)).join("\n")}\n`);
  }
  if (pending.size > 0) throw new Error(`fixture changed: no entries ${[...pending].join(", ")}`);
}

/** Client A and Client B (Department) and Travel (no group): E2 Client A, E3 Client A + Travel, E6 Client B. */
const tagged = (dir: string) =>
  addExportTags(
    dir,
    [
      { id: "ext-client-a", name: "Client A", tagGroupId: DEPARTMENT },
      { id: "ext-client-b", name: "Client B", tagGroupId: DEPARTMENT },
      { id: "ext-travel", name: "Travel", tagGroupId: null },
    ],
    { E2: ["ext-client-a"], E3: ["ext-client-a", "ext-travel"], E6: ["ext-client-b"] },
  );

describe("tags engine", () => {
  let db: BooksDb;
  beforeAll(async () => {
    db = await newTestDb();
  });
  afterAll(async () => {
    await closeDatabase(db);
  });

  /** A company imported from the tagged copy (the working import closes it through 2025-12-31). */
  async function fresh(
    kind: "working" | "mirror" = "working",
    edit: (dir: string) => Promise<void> = tagged,
  ): Promise<string> {
    let companyId = "";
    await withFixtureCopy(edit, async (dir) => {
      const { id } = await createCompany(db, { name: `Tags ${kind}`, booksStartDate: "2025-01-01", kind });
      await importMercuryExport(db, { exportDir: dir, companyId: id, mode: kind, actor: "test" });
      companyId = id;
    });
    return companyId;
  }

  async function entryOf(companyId: string, label: string): Promise<string> {
    const rows = await db
      .select({ id: journalEntries.id, description: journalEntries.description })
      .from(journalEntries)
      .where(eq(journalEntries.companyId, companyId));
    const row = rows.find((r) => (r.description ?? "").startsWith(`${label} `));
    if (!row) throw new Error(`no entry ${label}`);
    return row.id;
  }

  async function tagOf(companyId: string, name: string): Promise<string> {
    const [row] = await db
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.companyId, companyId), eq(tags.name, name)));
    if (!row) throw new Error(`no tag ${name}`);
    return row.id;
  }

  async function ledgerOf(companyId: string, sortCode: string): Promise<string> {
    const [row] = await db
      .select({ id: ledgers.id })
      .from(ledgers)
      .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, sortCode)));
    if (!row) throw new Error(`no ledger ${sortCode}`);
    return row.id;
  }

  /** Tag ids per line of the entry (bank lines included), keyed by the line's ledger sort code. */
  async function lineTagsOf(entryId: string): Promise<Record<string, string[]>> {
    const lines = await db
      .select({ id: journalLines.id, sortCode: ledgers.sortCode })
      .from(journalLines)
      .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
      .where(eq(journalLines.journalEntryId, entryId));
    const out: Record<string, string[]> = {};
    for (const l of lines) {
      const rows = await db
        .select({ tagId: lineTags.tagId })
        .from(lineTags)
        .where(eq(lineTags.journalLineId, l.id))
        .orderBy(asc(lineTags.tagId));
      out[l.sortCode] = rows.map((r) => r.tagId);
    }
    return out;
  }

  async function rowTags(companyId: string, label: string): Promise<string[]> {
    const { rows } = await listTransactions(db, companyId, {});
    const row = rows.find((r) => r.description.startsWith(`${label} `));
    if (!row) throw new Error(`no row ${label}`);
    return row.tags.map((t) => t.name);
  }

  async function audits(companyId: string, prefix: string) {
    const rows = await db.select().from(auditLog).where(eq(auditLog.companyId, companyId)).orderBy(asc(auditLog.id));
    return rows.filter((r) => r.action.startsWith(prefix));
  }

  async function entryRows(entryId: string) {
    return {
      entry: await db.select().from(journalEntries).where(eq(journalEntries.id, entryId)),
      lines: await db
        .select()
        .from(journalLines)
        .where(eq(journalLines.journalEntryId, entryId))
        .orderBy(asc(journalLines.id)),
    };
  }

  async function bankLineOf(entryId: string): Promise<string> {
    const [row] = await db
      .select({ id: journalLines.id })
      .from(journalLines)
      .where(and(eq(journalLines.journalEntryId, entryId), isNotNull(journalLines.bankTransactionId)));
    if (!row) throw new Error("no bank line");
    return row.id;
  }

  const sorted = (ids: string[]) => [...ids].sort();

  it("imported tags show on their transaction row", async () => {
    const companyId = await fresh();
    const [clientA, travel] = [await tagOf(companyId, "Client A"), await tagOf(companyId, "Travel")];
    const { rows } = await listTransactions(db, companyId, {});
    const e3 = rows.find((r) => r.description.startsWith("E3 "));
    expect(e3?.tags).toEqual([
      { id: clientA, name: "Client A" },
      { id: travel, name: "Travel" },
    ]);
    expect(await rowTags(companyId, "E2")).toEqual(["Client A"]);
    expect(await rowTags(companyId, "E6")).toEqual(["Client B"]);
    expect(await rowTags(companyId, "E8")).toEqual([]);
    const { groups } = await listTags(db, companyId);
    const usage = groups.flatMap((g) => g.tags.map((t) => [g.name, t.name, t.usageCount]));
    expect(usage).toEqual([
      ["Department", "Client A", 2],
      ["Department", "Client B", 1],
      ["Ungrouped", "Travel", 1],
    ]);
  });

  it("the tag filter returns only rows with any chosen tag", async () => {
    const companyId = await fresh();
    const [clientA, clientB, travel] = [
      await tagOf(companyId, "Client A"),
      await tagOf(companyId, "Client B"),
      await tagOf(companyId, "Travel"),
    ];
    const labels = async (tagIds: string[]) => {
      const { rows, total } = await listTransactions(db, companyId, { tagIds });
      expect(total).toBe(rows.length);
      return rows.map((r) => r.description.slice(0, 2));
    };
    expect(await labels([clientB, travel])).toEqual(["E6", "E3"]);
    expect(await labels([clientA])).toEqual(["E3", "E2"]);
    expect(await labels([])).toHaveLength(8);
    // A tag on a bank line is not a transaction's tag: neither the filter nor the row shows it.
    const e9 = await entryOf(companyId, "E9");
    await db.insert(lineTags).values({ companyId, journalLineId: await bankLineOf(e9), tagId: travel });
    expect(await labels([travel])).toEqual(["E3"]);
    expect(await rowTags(companyId, "E9")).toEqual([]);
  });

  it("setEntryTags adds to every category line and is audited", async () => {
    const companyId = await fresh();
    const [travel, e8] = [await tagOf(companyId, "Travel"), await entryOf(companyId, "E8")];
    // Split E8 (2026, open) over two categories first, so it has two category lines.
    const splits = [
      { ledgerId: await ledgerOf(companyId, "55500"), amountCents: 500n },
      { ledgerId: await ledgerOf(companyId, "54000"), amountCents: 250n },
    ];
    await recategorizeEntry(db, companyId, e8, splits, "me");
    expect(await setEntryTags(db, companyId, { entryIds: [e8], add: [travel] }, "me")).toEqual({ updated: 1 });
    expect(await lineTagsOf(e8)).toEqual({ "1101": [], "55500": [travel], "54000": [travel] });
    expect(await rowTags(companyId, "E8")).toEqual(["Travel"]);
    const [audit, ...more] = await audits(companyId, "entry.tags");
    expect(more).toEqual([]);
    expect(audit).toMatchObject({
      actor: "me",
      entityType: "journal_entry",
      entityId: e8,
      before: [],
      after: [travel],
    });
  });

  it("the entry detail lists the entry's distinct category-line tags, with their ids", async () => {
    const companyId = await fresh();
    const [travel, e8] = [await tagOf(companyId, "Travel"), await entryOf(companyId, "E8")];
    const splits = [
      { ledgerId: await ledgerOf(companyId, "55500"), amountCents: 500n },
      { ledgerId: await ledgerOf(companyId, "54000"), amountCents: 250n },
    ];
    await recategorizeEntry(db, companyId, e8, splits, "me");
    expect((await getEntryDetail(db, companyId, e8)).tags).toEqual([]);
    await setEntryTags(db, companyId, { entryIds: [e8], add: [travel] }, "me");
    await db.insert(lineTags).values({ companyId, journalLineId: await bankLineOf(e8), tagId: travel });
    expect((await getEntryDetail(db, companyId, e8)).tags).toEqual([{ id: travel, name: "Travel" }]);
  });

  it("removing a tag the entry doesn't carry changes nothing", async () => {
    const companyId = await fresh();
    const [clientA, clientB] = [await tagOf(companyId, "Client A"), await tagOf(companyId, "Client B")];
    const [e2, e8] = [await entryOf(companyId, "E2"), await entryOf(companyId, "E8")];
    expect(await setEntryTags(db, companyId, { entryIds: [e2, e8], remove: [clientB] }, "me")).toEqual({ updated: 0 });
    // Adding a tag an entry already carries is no change either: only E8 counts.
    expect(await setEntryTags(db, companyId, { entryIds: [e2, e8], add: [clientA] }, "me")).toEqual({ updated: 1 });
    expect((await audits(companyId, "entry.tags")).map((a) => a.entityId)).toEqual([e8]);
    expect(await lineTagsOf(e2)).toEqual({ "1101": [], "41000": [clientA] });
  });

  it("unknown entries and other companies' tags are refused, all or nothing", async () => {
    const companyId = await fresh();
    const other = await fresh();
    const [travel, e8] = [await tagOf(companyId, "Travel"), await entryOf(companyId, "E8")];
    const add = (input: { entryIds: string[]; add?: string[]; remove?: string[] }) =>
      setEntryTags(db, companyId, input, "me");
    await expect(add({ entryIds: [e8, crypto.randomUUID()], add: [travel] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(add({ entryIds: [e8, await entryOf(other, "E9")], add: [travel] })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(add({ entryIds: [e8], add: [travel, await tagOf(other, "Travel")] })).rejects.toMatchObject({
      code: "UNKNOWN_TAG",
    });
    await expect(add({ entryIds: [e8], remove: [crypto.randomUUID()] })).rejects.toMatchObject({
      code: "UNKNOWN_TAG",
    });
    expect(await rowTags(companyId, "E8")).toEqual([]);
    expect(await audits(companyId, "entry.tags")).toEqual([]);
  });

  it("tagging a 2025 (closed) entry is allowed and audited", async () => {
    const companyId = await fresh();
    const [clientA, clientB, travel] = [
      await tagOf(companyId, "Client A"),
      await tagOf(companyId, "Client B"),
      await tagOf(companyId, "Travel"),
    ];
    const e3 = await entryOf(companyId, "E3");
    const [rowsBefore, booksBefore] = [await entryRows(e3), await booksSnapshot(db, companyId)];
    expect(rowsBefore.lines).toHaveLength(2);
    expect(await setEntryTags(db, companyId, { entryIds: [e3], add: [clientB] }, "me")).toEqual({ updated: 1 });
    expect(await lineTagsOf(e3)).toEqual({ "2101": [], "55500": sorted([clientA, clientB, travel]) });
    // Tags are labels: the entry and its lines are unchanged column for column, and so are the books.
    expect(await entryRows(e3)).toEqual(rowsBefore);
    expect(await booksSnapshot(db, companyId)).toBe(booksBefore);
    const [audit] = await audits(companyId, "entry.tags");
    expect(audit?.before).toEqual(sorted([clientA, travel]));
    expect(audit?.after).toEqual(sorted([clientA, clientB, travel]));
  });

  it("tagging an entry in a tax-filed year is allowed too", async () => {
    const companyId = await fresh();
    await setTaxesFiledThrough(db, companyId, "2025-12-31", "me");
    const [travel, e3] = [await tagOf(companyId, "Travel"), await entryOf(companyId, "E3")];
    const [rowsBefore, booksBefore] = [await entryRows(e3), await booksSnapshot(db, companyId)];
    expect(await setEntryTags(db, companyId, { entryIds: [e3], remove: [travel] }, "me")).toEqual({ updated: 1 });
    expect(await rowTags(companyId, "E3")).toEqual(["Client A"]);
    expect(await entryRows(e3)).toEqual(rowsBefore);
    expect(await booksSnapshot(db, companyId)).toBe(booksBefore);
  });

  it("an imported tag on a closed 2025 line can be removed and set again", async () => {
    const companyId = await fresh();
    const [clientA, e2] = [await tagOf(companyId, "Client A"), await entryOf(companyId, "E2")];
    const rowsBefore = await entryRows(e2);
    expect(await setEntryTags(db, companyId, { entryIds: [e2], remove: [clientA] }, "me")).toEqual({ updated: 1 });
    expect(await rowTags(companyId, "E2")).toEqual([]);
    expect(await setEntryTags(db, companyId, { entryIds: [e2], add: [clientA] }, "me")).toEqual({ updated: 1 });
    expect(await rowTags(companyId, "E2")).toEqual(["Client A"]);
    expect(await entryRows(e2)).toEqual(rowsBefore);
    const trail = await audits(companyId, "entry.tags");
    expect(trail.map((a) => [a.before, a.after])).toEqual([
      [[clientA], []],
      [[], [clientA]],
    ]);
  });

  it("recategorizing the same closed entry is still refused with CLOSED_PERIOD after a tag change", async () => {
    const companyId = await fresh();
    const [travel, e2] = [await tagOf(companyId, "Travel"), await entryOf(companyId, "E2")];
    await setEntryTags(db, companyId, { entryIds: [e2], add: [travel] }, "me");
    const rowsBefore = await entryRows(e2);
    const splits = [{ ledgerId: await ledgerOf(companyId, "41000"), amountCents: -50000n }];
    await expect(recategorizeEntry(db, companyId, e2, splits, "me")).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    expect(await entryRows(e2)).toEqual(rowsBefore);
  });

  it("a split carrying tagIds through recategorizeEntry on a closed entry is still refused", async () => {
    const companyId = await fresh();
    const [travel, e2] = [await tagOf(companyId, "Travel"), await entryOf(companyId, "E2")];
    const [rowsBefore, tagsBefore] = [await entryRows(e2), await lineTagsOf(e2)];
    const splits = [{ ledgerId: await ledgerOf(companyId, "41000"), amountCents: -50000n, tagIds: [travel] }];
    await expect(recategorizeEntry(db, companyId, e2, splits, "me")).rejects.toMatchObject({ code: "CLOSED_PERIOD" });
    expect(await entryRows(e2)).toEqual(rowsBefore);
    expect(await lineTagsOf(e2)).toEqual(tagsBefore);
  });

  it("a disabled tag can't be added", async () => {
    const companyId = await fresh();
    const [travel, e3, e8] = [
      await tagOf(companyId, "Travel"),
      await entryOf(companyId, "E3"),
      await entryOf(companyId, "E8"),
    ];
    await updateTag(db, companyId, travel, { enabled: false }, "me");
    await expect(setEntryTags(db, companyId, { entryIds: [e8], add: [travel] }, "me")).rejects.toMatchObject({
      code: "TAG_DISABLED",
    });
    expect(await rowTags(companyId, "E8")).toEqual([]);
    // It can still be taken off.
    expect(await setEntryTags(db, companyId, { entryIds: [e3], remove: [travel] }, "me")).toEqual({ updated: 1 });
    expect(await rowTags(companyId, "E3")).toEqual(["Client A"]);
  });

  it("a duplicate name in the same group is refused, in another group allowed", async () => {
    const companyId = await fresh();
    const [dept] = (await listTags(db, companyId)).groups;
    const deptId = dept?.id ?? "";
    await expect(createTag(db, companyId, { name: "  client a ", groupId: deptId }, "me")).rejects.toMatchObject({
      code: "TAG_EXISTS",
    });
    const loose = await createTag(db, companyId, { name: " Client A ", groupId: null }, "me");
    const region = await createTagGroup(db, companyId, { name: "Region" }, "me");
    await createTag(db, companyId, { name: "Client A", groupId: region.id }, "me");
    await expect(createTagGroup(db, companyId, { name: "department" }, "me")).rejects.toMatchObject({
      code: "TAG_EXISTS",
    });
    // Moving or renaming into a clash is refused; a case-only rename of itself is not a clash.
    await expect(updateTag(db, companyId, loose.id, { groupId: deptId }, "me")).rejects.toMatchObject({
      code: "TAG_EXISTS",
    });
    const clientB = await tagOf(companyId, "Client B");
    await expect(updateTag(db, companyId, clientB, { name: "CLIENT A" }, "me")).rejects.toMatchObject({
      code: "TAG_EXISTS",
    });
    await updateTag(db, companyId, clientB, { name: "client b" }, "me");
    for (const name of ["   ", "x".repeat(61)]) {
      await expect(createTag(db, companyId, { name, groupId: null }, "me")).rejects.toMatchObject({
        code: "INVALID_NAME",
      });
    }
    await expect(renameTagGroup(db, companyId, region.id, "", "me")).rejects.toMatchObject({ code: "INVALID_NAME" });
    const { groups } = await listTags(db, companyId);
    expect(groups.map((g) => [g.name, g.tags.map((t) => t.name)])).toEqual([
      ["Department", ["Client A", "client b"]],
      ["Region", ["Client A"]],
      ["Ungrouped", ["Client A", "Travel"]],
    ]);
    expect((await audits(companyId, "tag")).map((a) => a.action)).toEqual([
      "tag.create",
      "tag_group.create",
      "tag.create",
      "tag.update",
    ]);
  });

  it("a used tag can't be deleted; disabling it works", async () => {
    const companyId = await fresh();
    const clientA = await tagOf(companyId, "Client A");
    await expect(deleteTag(db, companyId, clientA, "me")).rejects.toMatchObject({ code: "TAG_IN_USE" });
    await updateTag(db, companyId, clientA, { enabled: false }, "me");
    const spare = await createTag(db, companyId, { name: "Spare", groupId: null }, "me");
    const listed = (await listTags(db, companyId)).groups.flatMap((g) => g.tags);
    expect(listed.find((t) => t.id === clientA)).toMatchObject({ enabled: false, usageCount: 2 });
    expect(listed.find((t) => t.id === spare.id)).toMatchObject({ enabled: true, usageCount: 0 });
    await deleteTag(db, companyId, spare.id, "me");
    const after = (await listTags(db, companyId)).groups.flatMap((g) => g.tags.map((t) => t.name));
    expect(after).toEqual(["Client A", "Client B", "Travel"]);
    expect(await rowTags(companyId, "E2")).toEqual(["Client A"]);
    const trail = await audits(companyId, "tag.");
    expect(trail.map((a) => [a.action, a.entityId])).toEqual([
      ["tag.update", clientA],
      ["tag.create", spare.id],
      ["tag.delete", spare.id],
    ]);
    expect(trail[0]).toMatchObject({ before: { enabled: true }, after: { enabled: false } });
    await expect(deleteTag(db, companyId, spare.id, "me")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a group with tags can't be deleted", async () => {
    const companyId = await fresh();
    const [dept] = (await listTags(db, companyId)).groups;
    await expect(deleteTagGroup(db, companyId, dept?.id ?? "", "me")).rejects.toMatchObject({
      code: "TAG_GROUP_NOT_EMPTY",
    });
    // A disabled tag still keeps its group.
    const region = await createTagGroup(db, companyId, { name: "Region" }, "me");
    const west = await createTag(db, companyId, { name: "West", groupId: region.id }, "me");
    await updateTag(db, companyId, west.id, { enabled: false }, "me");
    await expect(deleteTagGroup(db, companyId, region.id, "me")).rejects.toMatchObject({
      code: "TAG_GROUP_NOT_EMPTY",
    });
    await deleteTag(db, companyId, west.id, "me");
    await renameTagGroup(db, companyId, region.id, "Regions", "me");
    await deleteTagGroup(db, companyId, region.id, "me");
    expect((await listTags(db, companyId)).groups.map((g) => g.name)).toEqual(["Department", "Ungrouped"]);
    const trail = (await audits(companyId, "tag_group.")).map((a) => [a.action, a.before, a.after]);
    expect(trail).toEqual([
      ["tag_group.create", null, { name: "Region" }],
      ["tag_group.rename", { name: "Region" }, { name: "Regions" }],
      ["tag_group.delete", { name: "Regions" }, null],
    ]);
  });

  it("recategorizing keeps tags on a line whose ledger stays", async () => {
    const companyId = await fresh();
    const [clientB, e6] = [await tagOf(companyId, "Client B"), await entryOf(companyId, "E6")];
    const splits = [
      { ledgerId: await ledgerOf(companyId, "54020"), amountCents: 1500n },
      { ledgerId: await ledgerOf(companyId, "55500"), amountCents: 500n },
    ];
    await recategorizeEntry(db, companyId, e6, splits, "me");
    // The new meals line takes the entry's tags too (Task 15 fix round 1: tags are the entry's).
    expect(await lineTagsOf(e6)).toEqual({ "2101": [], "54020": [clientB], "55500": [clientB] });
    expect(await rowTags(companyId, "E6")).toEqual(["Client B"]);
  });

  it("recategorizing a one-category entry to another ledger keeps its tags", async () => {
    const companyId = await fresh();
    const [clientB, e6] = [await tagOf(companyId, "Client B"), await entryOf(companyId, "E6")];
    await recategorizeEntry(
      db,
      companyId,
      e6,
      [{ ledgerId: await ledgerOf(companyId, "55500"), amountCents: 2000n }],
      "me",
    );
    expect(await lineTagsOf(e6)).toEqual({ "2101": [], "55500": [clientB] });
    expect((await getEntryDetail(db, companyId, e6)).tags).toEqual([{ id: clientB, name: "Client B" }]);
    // The tags didn't change: no entry.tags audit (the history's "Tags changed"), and the recategorize's own
    // before and after both carry the tag.
    expect(await audits(companyId, "entry.tags")).toEqual([]);
    const [recat] = await audits(companyId, "entry.recategorize");
    expect(recat?.before).toEqual([expect.objectContaining({ tagIds: [clientB] })]);
    expect(recat?.after).toEqual([expect.objectContaining({ tagIds: [clientB] })]);
  });

  it("splitting one tagged line onto two new ledgers puts its tags on both", async () => {
    const companyId = await fresh();
    const [clientB, e6] = [await tagOf(companyId, "Client B"), await entryOf(companyId, "E6")];
    const splits = [
      { ledgerId: await ledgerOf(companyId, "55500"), amountCents: 1500n },
      { ledgerId: await ledgerOf(companyId, "54000"), amountCents: 500n },
    ];
    await recategorizeEntry(db, companyId, e6, splits, "me");
    expect(await lineTagsOf(e6)).toEqual({ "2101": [], "55500": [clientB], "54000": [clientB] });
    expect(await rowTags(companyId, "E6")).toEqual(["Client B"]);
  });

  it("explicit tagIds: [] still clears a new line's tags", async () => {
    const companyId = await fresh();
    const e6 = await entryOf(companyId, "E6");
    const splits = [{ ledgerId: await ledgerOf(companyId, "55500"), amountCents: 2000n, tagIds: [] }];
    await recategorizeEntry(db, companyId, e6, splits, "me");
    expect(await lineTagsOf(e6)).toEqual({ "2101": [], "55500": [] });
    expect(await rowTags(companyId, "E6")).toEqual([]);
  });

  it("adding a tag only some category lines carry is no change to the entry: nothing written or audited", async () => {
    const companyId = await fresh();
    const [clientB, e6] = [await tagOf(companyId, "Client B"), await entryOf(companyId, "E6")];
    const splits = [
      { ledgerId: await ledgerOf(companyId, "54020"), amountCents: 1500n },
      { ledgerId: await ledgerOf(companyId, "55500"), amountCents: 500n, tagIds: [] },
    ];
    await recategorizeEntry(db, companyId, e6, splits, "me");
    // E6 already carries Client B (on its software line): the entry's tags stay the same, so the meals line is left.
    expect(await setEntryTags(db, companyId, { entryIds: [e6], add: [clientB] }, "me")).toEqual({ updated: 0 });
    expect(await lineTagsOf(e6)).toEqual({ "2101": [], "54020": [clientB], "55500": [] });
    expect(await audits(companyId, "entry.tags")).toEqual([]);
  });

  it("tagging more lines than one statement's parameters allow is written in chunks", async () => {
    const companyId = await fresh();
    const [meals, owner] = [await ledgerOf(companyId, "55500"), await ledgerOf(companyId, "54000")];
    // 2,500 category lines × 10 tags = 25,000 line_tags rows: 75,000 parameters in one insert, over Postgres's 65,535.
    const lines = Array.from({ length: 2500 }, (_, i) => ({
      ledgerId: i % 2 ? owner : meals,
      amountCents: i % 2 ? -1n : 1n,
    }));
    const { id } = await postEntry(
      db,
      companyId,
      { date: "2026-03-15", description: "Many lines", creationSource: "manual" as const, lines },
      "test",
    );
    const tagIds: string[] = [];
    for (let i = 0; i < 10; i++)
      tagIds.push((await createTag(db, companyId, { name: `Bulk ${i}`, groupId: null }, "me")).id);
    expect(await setEntryTags(db, companyId, { entryIds: [id], add: tagIds }, "me")).toEqual({ updated: 1 });
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(lineTags)
      .innerJoin(journalLines, eq(journalLines.id, lineTags.journalLineId))
      .where(eq(journalLines.journalEntryId, id));
    expect(n).toBe(25_000);
    expect(await setEntryTags(db, companyId, { entryIds: [id], remove: tagIds }, "me")).toEqual({ updated: 1 });
  }, 60_000);

  it("tags are checked even with no entries", async () => {
    const companyId = await fresh();
    const other = await fresh();
    const foreign = await tagOf(other, "Travel");
    await expect(setEntryTags(db, companyId, { entryIds: [], add: [foreign] }, "me")).rejects.toMatchObject({
      code: "UNKNOWN_TAG",
    });
    expect(await setEntryTags(db, companyId, { entryIds: [] }, "me")).toEqual({ updated: 0 });
  });

  it("a tag both added and removed is added", async () => {
    const companyId = await fresh();
    const [travel, e3, e8] = [
      await tagOf(companyId, "Travel"),
      await entryOf(companyId, "E3"),
      await entryOf(companyId, "E8"),
    ];
    const both = { add: [travel], remove: [travel] };
    expect(await setEntryTags(db, companyId, { entryIds: [e3, e8], ...both }, "me")).toEqual({ updated: 1 });
    expect(await rowTags(companyId, "E3")).toEqual(["Client A", "Travel"]);
    expect(await rowTags(companyId, "E8")).toEqual(["Travel"]);
    expect((await audits(companyId, "entry.tags")).map((a) => a.entityId)).toEqual([e8]);
  });

  it("an entry with only bank lines has nothing to tag", async () => {
    const companyId = await fresh();
    const travel = await tagOf(companyId, "Travel");
    const accounts = await db
      .select({ id: sourceAccounts.id, ledgerId: sourceAccounts.ledgerId })
      .from(sourceAccounts)
      .where(eq(sourceAccounts.companyId, companyId))
      .orderBy(asc(sourceAccounts.name));
    // A transfer between the two accounts, both sides from the bank feed.
    const lines = [];
    for (const [i, account] of accounts.entries()) {
      const amountCents = i === 0 ? -1000n : 1000n;
      const id = crypto.randomUUID();
      await db.insert(bankTransactions).values({
        id,
        companyId,
        sourceAccountId: account.id,
        amountCents,
        postedAt: new Date("2026-03-15T12:00:00Z"),
        description: "Transfer",
      });
      lines.push({ ledgerId: account.ledgerId ?? "", amountCents, bankTransactionId: id });
    }
    expect(lines).toHaveLength(2);
    const entry = { date: "2026-03-15", description: "Transfer", creationSource: "transaction" as const, lines };
    const { id } = await postEntry(db, companyId, entry, "test");
    expect(await setEntryTags(db, companyId, { entryIds: [id], add: [travel] }, "me")).toEqual({ updated: 0 });
    expect(Object.values(await lineTagsOf(id)).flat()).toEqual([]);
    expect(await audits(companyId, "entry.tags")).toEqual([]);
  });

  it("imported duplicate names that differ only by case can be disabled, used and renamed apart", async () => {
    const duplicates = (dir: string) =>
      addExportTags(
        dir,
        [
          { id: "ext-rush", name: "Rush", tagGroupId: DEPARTMENT },
          { id: "ext-rush-upper", name: "RUSH", tagGroupId: DEPARTMENT },
        ],
        { E2: ["ext-rush"] },
      );
    const companyId = await fresh("working", duplicates);
    const [rush, upper, e8] = [
      await tagOf(companyId, "Rush"),
      await tagOf(companyId, "RUSH"),
      await entryOf(companyId, "E8"),
    ];
    await updateTag(db, companyId, upper, { enabled: false }, "me");
    expect(await setEntryTags(db, companyId, { entryIds: [e8], add: [rush] }, "me")).toEqual({ updated: 1 });
    await updateTag(db, companyId, upper, { name: "Rush (old)" }, "me");
    await expect(updateTag(db, companyId, upper, { name: "rush" }, "me")).rejects.toMatchObject({
      code: "TAG_EXISTS",
    });
    const dept = (await listTags(db, companyId)).groups.find((g) => g.name === "Department");
    expect(dept?.tags.map((t) => [t.name, t.enabled, t.usageCount])).toEqual([
      ["Rush", true, 2],
      ["Rush (old)", false, 0],
    ]);
  });

  it("the mirror refuses every tag write", async () => {
    const mirrorId = await fresh("mirror");
    const [dept] = (await listTags(db, mirrorId)).groups;
    const groupId = dept?.id ?? "";
    const [clientA, e8] = [await tagOf(mirrorId, "Client A"), await entryOf(mirrorId, "E8")];
    const writes: (() => Promise<unknown>)[] = [
      () => createTagGroup(db, mirrorId, { name: "Region" }, "me"),
      () => renameTagGroup(db, mirrorId, groupId, "Teams", "me"),
      () => deleteTagGroup(db, mirrorId, groupId, "me"),
      () => createTag(db, mirrorId, { name: "Client C", groupId }, "me"),
      () => updateTag(db, mirrorId, clientA, { enabled: false }, "me"),
      () => deleteTag(db, mirrorId, clientA, "me"),
      () => setEntryTags(db, mirrorId, { entryIds: [e8], add: [clientA] }, "me"),
    ];
    for (const write of writes) await expect(write()).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    expect(await rowTags(mirrorId, "E8")).toEqual([]);
    expect((await listTags(db, mirrorId)).groups.flatMap((g) => g.tags.map((t) => [t.name, t.enabled]))).toEqual([
      ["Client A", true],
      ["Client B", true],
      ["Travel", true],
    ]);
    expect(await audits(mirrorId, "tag")).toEqual([]);
    expect(await audits(mirrorId, "entry.tags")).toEqual([]);
  });
});
