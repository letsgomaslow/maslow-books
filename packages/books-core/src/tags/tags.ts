import { and, eq, inArray, isNull, ne, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { BooksDb } from "../db/client.ts";
import { journalEntries, journalLines, lineTags, tagGroups, tags } from "../db/schema.ts";
import { type Tx, writeAudit } from "../ledger/audit.ts";
import { loadWritableCompany } from "../ledger/company-state.ts";
import { NotFoundError } from "../ledger/errors.ts";
import { TagError } from "./errors.ts";

const MAX_NAME = 60;

type TagRow = typeof tags.$inferSelect;

/** The name trimmed; INVALID_NAME unless it is 1–60 characters. */
function cleanName(name: string): string {
  const trimmed = name.trim();
  const length = [...trimmed].length;
  if (length === 0 || length > MAX_NAME) {
    throw new TagError("INVALID_NAME", `A name must be 1 to ${MAX_NAME} characters`);
  }
  return trimmed;
}

const sameName = (column: AnyPgColumn, name: string): SQL => sql`lower(${column}) = lower(${name})`;

/** TAG_EXISTS when another of the company's groups has this name (case-insensitive). */
async function assertGroupNameFree(tx: Tx, companyId: string, name: string, exceptId?: string): Promise<void> {
  const [hit] = await tx
    .select({ id: tagGroups.id })
    .from(tagGroups)
    .where(
      and(
        eq(tagGroups.companyId, companyId),
        sameName(tagGroups.name, name),
        exceptId ? ne(tagGroups.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (hit) throw new TagError("TAG_EXISTS", "A tag group with this name already exists");
}

/** TAG_EXISTS when another tag in the same group (no group is a group of its own) has this name. */
async function assertTagNameFree(
  tx: Tx,
  companyId: string,
  target: { name: string; groupId: string | null },
  exceptId?: string,
): Promise<void> {
  const [hit] = await tx
    .select({ id: tags.id })
    .from(tags)
    .where(
      and(
        eq(tags.companyId, companyId),
        target.groupId === null ? isNull(tags.tagGroupId) : eq(tags.tagGroupId, target.groupId),
        sameName(tags.name, target.name),
        exceptId ? ne(tags.id, exceptId) : undefined,
      ),
    )
    .limit(1);
  if (hit) throw new TagError("TAG_EXISTS", "A tag with this name already exists in the group");
}

async function loadGroup(tx: Tx, companyId: string, groupId: string): Promise<{ id: string; name: string }> {
  const [row] = await tx
    .select({ id: tagGroups.id, name: tagGroups.name })
    .from(tagGroups)
    .where(and(eq(tagGroups.companyId, companyId), eq(tagGroups.id, groupId)));
  if (!row) throw new NotFoundError("Tag group not found");
  return row;
}

async function loadTag(tx: Tx, companyId: string, tagId: string): Promise<TagRow> {
  const [row] = await tx
    .select()
    .from(tags)
    .where(and(eq(tags.companyId, companyId), eq(tags.id, tagId)));
  if (!row) throw new NotFoundError("Tag not found");
  return row;
}

const tagSnapshot = (t: { name: string; tagGroupId: string | null; enabled: boolean }) => ({
  name: t.name,
  groupId: t.tagGroupId,
  enabled: t.enabled,
});

/** A new tag group. Checks, in order: READ_ONLY_COMPANY, INVALID_NAME, TAG_EXISTS. */
export async function createTagGroup(
  db: BooksDb,
  companyId: string,
  input: { name: string },
  actor: string,
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const name = cleanName(input.name);
    await assertGroupNameFree(tx, companyId, name);
    const id = crypto.randomUUID();
    await tx.insert(tagGroups).values({ id, companyId, name });
    await writeAudit(tx, companyId, {
      actor,
      action: "tag_group.create",
      entityType: "tag_group",
      entityId: id,
      after: { name },
    });
    return { id };
  });
}

/** Rename a tag group; the same name is no change. Checks: READ_ONLY_COMPANY, NOT_FOUND, INVALID_NAME, TAG_EXISTS. */
export async function renameTagGroup(
  db: BooksDb,
  companyId: string,
  groupId: string,
  name: string,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const group = await loadGroup(tx, companyId, groupId);
    const next = cleanName(name);
    if (next === group.name) return;
    await assertGroupNameFree(tx, companyId, next, groupId);
    await tx.update(tagGroups).set({ name: next }).where(eq(tagGroups.id, groupId));
    await writeAudit(tx, companyId, {
      actor,
      action: "tag_group.rename",
      entityType: "tag_group",
      entityId: groupId,
      before: { name: group.name },
      after: { name: next },
    });
  });
}

/** Delete an empty tag group. Checks: READ_ONLY_COMPANY, NOT_FOUND, TAG_GROUP_NOT_EMPTY (any tag, enabled or not). */
export async function deleteTagGroup(db: BooksDb, companyId: string, groupId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const group = await loadGroup(tx, companyId, groupId);
    const [member] = await tx.select({ id: tags.id }).from(tags).where(eq(tags.tagGroupId, groupId)).limit(1);
    if (member) throw new TagError("TAG_GROUP_NOT_EMPTY", "Delete or move the group's tags first");
    await tx.delete(tagGroups).where(eq(tagGroups.id, groupId));
    await writeAudit(tx, companyId, {
      actor,
      action: "tag_group.delete",
      entityType: "tag_group",
      entityId: groupId,
      before: { name: group.name },
    });
  });
}

/**
 * A new, enabled tag in a group (`null`: no group). Names are unique per group, case-insensitively.
 * Checks, in order: READ_ONLY_COMPANY, INVALID_NAME, NOT_FOUND (group), TAG_EXISTS.
 */
export async function createTag(
  db: BooksDb,
  companyId: string,
  input: { name: string; groupId: string | null },
  actor: string,
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const name = cleanName(input.name);
    if (input.groupId !== null) await loadGroup(tx, companyId, input.groupId);
    await assertTagNameFree(tx, companyId, { name, groupId: input.groupId });
    const id = crypto.randomUUID();
    await tx.insert(tags).values({ id, companyId, name, tagGroupId: input.groupId, enabled: true });
    await writeAudit(tx, companyId, {
      actor,
      action: "tag.create",
      entityType: "tag",
      entityId: id,
      after: tagSnapshot({ name, tagGroupId: input.groupId, enabled: true }),
    });
    return { id };
  });
}

/** The tag after `patch`, validated: the name (and group, when it moves) is checked only when it changes. */
async function patchedTag(
  tx: Tx,
  companyId: string,
  tag: TagRow,
  patch: { name?: string; groupId?: string | null; enabled?: boolean },
): Promise<TagRow> {
  const name = patch.name === undefined ? tag.name : cleanName(patch.name);
  const groupId = patch.groupId === undefined ? tag.tagGroupId : patch.groupId;
  const moved = groupId !== tag.tagGroupId;
  if (moved && groupId !== null) await loadGroup(tx, companyId, groupId);
  // Imported duplicates stay as they are until renamed or moved.
  if (moved || name !== tag.name) await assertTagNameFree(tx, companyId, { name, groupId }, tag.id);
  return { ...tag, name, tagGroupId: groupId, enabled: patch.enabled ?? tag.enabled };
}

/**
 * Rename, move (`groupId: null`: no group), enable or disable a tag; a patch that changes nothing writes nothing.
 * Checks, in order: READ_ONLY_COMPANY, NOT_FOUND (tag), INVALID_NAME, NOT_FOUND (group), TAG_EXISTS.
 */
export async function updateTag(
  db: BooksDb,
  companyId: string,
  tagId: string,
  patch: { name?: string; groupId?: string | null; enabled?: boolean },
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const tag = await loadTag(tx, companyId, tagId);
    const next = await patchedTag(tx, companyId, tag, patch);
    const [before, after] = [tagSnapshot(tag), tagSnapshot(next)];
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    await tx
      .update(tags)
      .set({ name: next.name, tagGroupId: next.tagGroupId, enabled: next.enabled })
      .where(eq(tags.id, tagId));
    await writeAudit(tx, companyId, { actor, action: "tag.update", entityType: "tag", entityId: tagId, before, after });
  });
}

/** Delete a tag no line carries. Checks: READ_ONLY_COMPANY, NOT_FOUND, TAG_IN_USE (disable a used tag instead). */
export async function deleteTag(db: BooksDb, companyId: string, tagId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    const tag = await loadTag(tx, companyId, tagId);
    const [use] = await tx.select({ id: lineTags.tagId }).from(lineTags).where(eq(lineTags.tagId, tagId)).limit(1);
    if (use) throw new TagError("TAG_IN_USE", "The tag is in use: disable it instead");
    await tx.delete(tags).where(eq(tags.id, tagId));
    await writeAudit(tx, companyId, {
      actor,
      action: "tag.delete",
      entityType: "tag",
      entityId: tagId,
      before: tagSnapshot(tag),
    });
  });
}

/** UNKNOWN_TAG unless every tag is the company's; TAG_DISABLED for a disabled tag to add. */
async function assertTagsUsable(tx: Tx, companyId: string, add: string[], remove: string[]): Promise<void> {
  const all = [...new Set([...add, ...remove])];
  if (all.length === 0) return;
  const found = await tx
    .select({ id: tags.id, enabled: tags.enabled })
    .from(tags)
    .where(and(eq(tags.companyId, companyId), inArray(tags.id, all)));
  if (found.length !== all.length) {
    throw new TagError("UNKNOWN_TAG", "One or more tags do not exist in this company");
  }
  if (found.some((t) => !t.enabled && add.includes(t.id))) {
    throw new TagError("TAG_DISABLED", "A disabled tag can't be added");
  }
}

interface CategoryLine {
  id: string;
  entryId: string;
  tagIds: Set<string>;
}

/** The entries' non-bank lines with their current tags; NOT_FOUND unless every entry is the company's. */
async function categoryLines(tx: Tx, companyId: string, entryIds: string[]): Promise<CategoryLine[]> {
  const found = await tx
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), inArray(journalEntries.id, entryIds)));
  if (found.length !== entryIds.length) throw new NotFoundError("One or more journal entries not found");
  const rows = await tx
    .select({ id: journalLines.id, entryId: journalLines.journalEntryId, tagId: lineTags.tagId })
    .from(journalLines)
    .leftJoin(lineTags, eq(lineTags.journalLineId, journalLines.id))
    .where(
      and(
        eq(journalLines.companyId, companyId),
        inArray(journalLines.journalEntryId, entryIds),
        isNull(journalLines.bankTransactionId),
      ),
    );
  const lines = new Map<string, CategoryLine>();
  for (const r of rows) {
    const line = lines.get(r.id) ?? { id: r.id, entryId: r.entryId, tagIds: new Set<string>() };
    if (r.tagId !== null) line.tagIds.add(r.tagId);
    lines.set(r.id, line);
  }
  return [...lines.values()];
}

interface Retag {
  inserts: { lineId: string; tagId: string }[];
  /** Per changed entry: its distinct tags before and after, sorted. */
  changed: Map<string, { before: string[]; after: string[] }>;
}

/** What `add` and `remove` write: a line gains each `add` tag it lacks and loses each `remove` tag not also added. */
function planRetag(lines: CategoryLine[], add: string[], dropped: string[]): Retag {
  const plan: Retag = { inserts: [], changed: new Map() };
  const tagsOf = new Map<string, { before: Set<string>; after: Set<string>; touched: boolean }>();
  for (const line of lines) {
    const entry = tagsOf.get(line.entryId) ?? { before: new Set(), after: new Set(), touched: false };
    const gains = add.filter((t) => !line.tagIds.has(t));
    const kept = [...line.tagIds].filter((t) => !dropped.includes(t));
    for (const t of line.tagIds) entry.before.add(t);
    for (const t of [...kept, ...gains]) entry.after.add(t);
    entry.touched ||= gains.length > 0 || kept.length < line.tagIds.size;
    plan.inserts.push(...gains.map((tagId) => ({ lineId: line.id, tagId })));
    tagsOf.set(line.entryId, entry);
  }
  for (const [entryId, e] of tagsOf) {
    if (e.touched) plan.changed.set(entryId, { before: [...e.before].sort(), after: [...e.after].sort() });
  }
  return plan;
}

/**
 * Add and remove tags on every non-bank line of each entry, all or nothing. Tags are labels: this writes
 * `line_tags` only, so it is allowed on entries in a closed (or tax-filed) period, whose amounts, categories and
 * dates stay locked. Entries with no change are not counted or audited.
 * Checks, in order: READ_ONLY_COMPANY, NOT_FOUND (entry), UNKNOWN_TAG, TAG_DISABLED.
 */
export async function setEntryTags(
  db: BooksDb,
  companyId: string,
  input: { entryIds: string[]; add?: string[]; remove?: string[] },
  actor: string,
): Promise<{ updated: number }> {
  const entryIds = [...new Set(input.entryIds)];
  const add = [...new Set(input.add ?? [])];
  const dropped = [...new Set(input.remove ?? [])].filter((t) => !add.includes(t));
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    if (entryIds.length === 0) return { updated: 0 };
    const lines = await categoryLines(tx, companyId, entryIds);
    await assertTagsUsable(tx, companyId, add, input.remove ?? []);
    const plan = planRetag(lines, add, dropped);
    if (dropped.length > 0 && lines.length > 0) {
      const lineIds = lines.map((l) => l.id);
      await tx.delete(lineTags).where(and(inArray(lineTags.journalLineId, lineIds), inArray(lineTags.tagId, dropped)));
    }
    if (plan.inserts.length > 0) {
      await tx
        .insert(lineTags)
        .values(plan.inserts.map((r) => ({ companyId, journalLineId: r.lineId, tagId: r.tagId })));
    }
    for (const [entryId, { before, after }] of plan.changed) {
      await writeAudit(tx, companyId, {
        actor,
        action: "entry.tags",
        entityType: "journal_entry",
        entityId: entryId,
        before,
        after,
      });
    }
    return { updated: plan.changed.size };
  });
}
