import { asc, eq, type SQL, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { tagGroups, tags } from "../db/schema.ts";

export interface TagGroupList {
  groups: { id: string; name: string; tags: TagListItem[] }[];
}

export interface TagListItem {
  id: string;
  name: string;
  enabled: boolean;
  /**
   * Journal entries that use the tag: on any line, or in a matched deposit's replaced lines (restored on unmatch).
   * 0 exactly when the tag can be deleted (TAG_IN_USE otherwise).
   */
  usageCount: number;
}

/**
 * Id and name of the group that collects tags without one; listed last, and only when it has tags. Writes take
 * `groupId: null` for it, never "ungrouped".
 */
export const UNGROUPED = { id: "ungrouped", name: "Ungrouped" } as const;

/**
 * `(tag_id, entry_id)` for each use of one of the company's tags: on a journal line, or in a matched deposit's
 * `prior_lines` (the replaced category lines, with their tags, that an unmatch posts again). Shared by `listTags`'
 * usage counts and `deleteTag`'s TAG_IN_USE, so a count of 0 always means the tag can go.
 */
export function tagUsesSql(companyId: string): SQL {
  return sql`select u.tag_id, u.entry_id from (
      select lt.tag_id, jl.journal_entry_id as entry_id
        from line_tags lt join journal_lines jl on jl.id = lt.journal_line_id
      union all
      select pt.tag_id, jl.journal_entry_id
        from payment_applications pa join journal_lines jl on jl.id = pa.journal_line_id
        cross join lateral jsonb_array_elements(coalesce(pa.prior_lines, '[]'::jsonb)) pl
        cross join lateral jsonb_array_elements_text(coalesce(pl->'tagIds', '[]'::jsonb)) pt(tag_id)
        where pa.company_id = ${companyId}
    ) u join tags t on t.id = u.tag_id
    where t.company_id = ${companyId}`;
}

/** Tag ids with the number of entries that use them (unused tags are absent). */
async function usageCounts(db: BooksDb, companyId: string): Promise<Map<string, number>> {
  const rows = await db.execute<{ tag_id: string; n: string }>(
    sql`select tag_id, count(distinct entry_id)::text as n from (${tagUsesSql(companyId)}) uses group by tag_id`,
  );
  return new Map(rows.rows.map((r) => [r.tag_id, Number(r.n)]));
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
