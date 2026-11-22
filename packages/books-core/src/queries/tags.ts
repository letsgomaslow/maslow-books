import { asc, eq } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { tagGroups, tags } from "../db/schema.ts";

export interface TagGroupList {
  groups: { id: string; name: string; tags: { id: string; name: string; enabled: boolean }[] }[];
}

/** Id and name of the group that collects tags without one; listed last, and only when it has tags. */
export const UNGROUPED = { id: "ungrouped", name: "Ungrouped" } as const;

/** Tag groups by name, each with its tags by name. Read-only. */
export async function listTags(db: BooksDb, companyId: string): Promise<TagGroupList> {
  const [groupRows, tagRows] = await Promise.all([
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
  ]);
  const known = new Set(groupRows.map((g) => g.id));
  const tagsOf = (groupId: string | null) =>
    tagRows
      .filter((t) => (groupId === null ? t.groupId === null || !known.has(t.groupId) : t.groupId === groupId))
      .map(({ id, name, enabled }) => ({ id, name, enabled }));
  const groups = groupRows.map((g) => ({ ...g, tags: tagsOf(g.id) }));
  const loose = tagsOf(null);
  return { groups: loose.length > 0 ? [...groups, { ...UNGROUPED, tags: loose }] : groups };
}
