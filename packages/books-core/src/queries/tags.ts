import { asc, countDistinct, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { journalLines, lineTags, tagGroups, tags } from "../db/schema.ts";

export interface TagGroupList {
  groups: { id: string; name: string; tags: TagListItem[] }[];
}

export interface TagListItem {
  id: string;
  name: string;
  enabled: boolean;
  /** Journal entries with the tag on any line; 0 exactly when the tag can be deleted (TAG_IN_USE otherwise). */
  usageCount: number;
}

/** Id and name of the group that collects tags without one; listed last, and only when it has tags. */
export const UNGROUPED = { id: "ungrouped", name: "Ungrouped" } as const;

/** Tag ids with the number of entries that carry them (tags on no line are absent). */
async function usageCounts(db: BooksDb, companyId: string): Promise<Map<string, number>> {
  const rows = await db
    .select({ tagId: lineTags.tagId, n: countDistinct(journalLines.journalEntryId) })
    .from(lineTags)
    .innerJoin(journalLines, eq(journalLines.id, lineTags.journalLineId))
    .where(eq(lineTags.companyId, companyId))
    .groupBy(lineTags.tagId);
  return new Map(rows.map((r) => [r.tagId, Number(r.n)]));
}

/** Tag groups by name, each with its tags by name and how many entries use them. Read-only. */
export async function listTags(db: BooksDb, companyId: string): Promise<TagGroupList> {
  const [groupRows, tagRows, usage] = await Promise.all([
    db
      .select({ id: tagGroups.id, name: tagGroups.name })
      .from(tagGroups)
      .where(eq(tagGroups.companyId, companyId))
      .orderBy(asc(tagGroups.name), asc(tagGroups.id)),
    db
      .select({ id: tags.id, name: tags.name, enabled: tags.enabled, groupId: tags.tagGroupId })
      .from(tags)
      .where(eq(tags.companyId, companyId))
      .orderBy(asc(tags.name), asc(tags.id)),
    usageCounts(db, companyId),
  ]);
  const known = new Set(groupRows.map((g) => g.id));
  const tagsOf = (groupId: string | null) =>
    tagRows
      .filter((t) => (groupId === null ? t.groupId === null || !known.has(t.groupId) : t.groupId === groupId))
      .map(({ id, name, enabled }) => ({ id, name, enabled, usageCount: usage.get(id) ?? 0 }));
  const groups = groupRows.map((g) => ({ ...g, tags: tagsOf(g.id) }));
  const loose = tagsOf(null);
  return { groups: loose.length > 0 ? [...groups, { ...UNGROUPED, tags: loose }] : groups };
}
