// "Categorize for you" (spec §5.2, owner decision 7): after a sync posts, rows waiting in Uncategorized take the payee's
// last approved category ("Same as last time"), and AI suggests the rest by payee group. Nothing here approves a row:
// every write keeps the entry `unreviewed` for the owner's OK. AI calls run outside any transaction.
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AiRegistry } from "../ai/registry.ts";
import { chosenProvider, runAiTask } from "../ai/run.ts";
import type { AiErrorCode } from "../ai/types.ts";
import type { BooksDb } from "../db/client.ts";
import { suggestableLedgers } from "../import/ai/suggest.ts";
import { recategorizeEntry } from "../ledger/edit.ts";
import { EntryValidationError, NotFoundError } from "../ledger/errors.ts";
import { formatCents } from "../money.ts";
import { groupKey } from "../rules/suggest.ts";
import { getAiSettings } from "../settings/app-settings.ts";
import {
  CATEGORIZED_LEDGER_SQL,
  countStillWaiting,
  directionOf,
  groupLabel,
  groupWaiting,
  stillWaiting,
  type WaitingEntry,
  type WaitingGroup,
  type WaitingScope,
  waitingEntries,
} from "./waiting.ts";

/** The `categorization_method` of each app choice. `auto-ai-unsure` is `auto-ai` the AI wasn't sure of. */
export const AUTO_METHODS = { sameAsLast: "payee", ai: "auto-ai", aiUnsure: "auto-ai-unsure" } as const;

export const AI_GROUPS_PER_CALL = 100;

type AutoCategories = { suggestions: { group: string; ledgerName: string | null; sure: boolean; why: string }[] };

export const autoCategorySchema: z.ZodType<AutoCategories> = z.object({
  suggestions: z.array(
    z.object({ group: z.string(), ledgerName: z.string().nullable(), sure: z.boolean(), why: z.string() }),
  ),
});

export type CategorizeOutcome =
  | { status: "done"; sameAsLast: number; ai: number; left: number }
  | { status: "aiOff"; sameAsLast: number; left: number }
  | { status: "aiFailed"; code: AiErrorCode; sameAsLast: number; left: number };

/** The group keys with their counts and totals, and the ledger names: no descriptions, dates, accounts or rows. */
export function autoCategorizePrompt(groups: readonly WaitingGroup[], ledgerNames: readonly string[]): string {
  return [
    "Choose a category for each payee group below, from a small business's bank and credit card transactions.",
    "Each group is a payee key and a direction: (in) is money in, (out) is money out. A refund from a vendor is (in).",
    "Choose each category by its exact name from the list of ledgers, or null when none fits. Never invent a ledger.",
    "Answer with one suggestion per group, using the group exactly as given. Set `sure` to false when you are not sure.",
    "Give a short reason in `why`. Answer only with the JSON.",
    "",
    "Groups (group: transactions, total; a negative total is money out):",
    ...groups.map((g) => `- ${g.key}: ${g.count}, ${formatCents(g.totalCents)}`),
    "",
    "Ledgers:",
    ...ledgerNames.map((n) => `- ${n}`),
  ].join("\n");
}

type Write = { ledgerId: string; method: string };

/** Refusals that skip one entry (its month was locked, an invoice payment was applied, it was deleted). */
const isSkippable = (e: unknown): boolean =>
  e instanceof NotFoundError ||
  (e instanceof EntryValidationError && (e.code === "CLOSED_PERIOD" || e.code === "MATCHED_TO_INVOICE"));

/**
 * One entry's write, in its own transaction: re-read against the selection rules (`stillWaiting`) and skipped when the
 * owner has since chosen, approved or locked it; else one audited `recategorizeEntry`, the whole bank amount on the
 * ledger, review status left alone. A skippable refusal skips it too. Returns whether it was written.
 */
async function writeEntry(
  db: BooksDb,
  companyId: string,
  entryId: string,
  bankCents: bigint,
  write: Write,
  actor: string,
  scope: WaitingScope,
): Promise<boolean> {
  const splits = [{ ledgerId: write.ledgerId, amountCents: -bankCents }];
  try {
    return await db.transaction(async (tx) => {
      if (!(await stillWaiting(tx, companyId, entryId, bankCents, scope))) return false;
      await recategorizeEntry(tx, companyId, entryId, splits, actor, { method: write.method });
      return true;
    });
  } catch (e) {
    if (isSkippable(e)) return false;
    throw e;
  }
}

/** Writes each entry of the group (`writeEntry`); returns how many were written. */
async function writeGroup(
  db: BooksDb,
  companyId: string,
  group: WaitingGroup,
  bankCents: ReadonlyMap<string, bigint>,
  write: Write,
  actor: string,
  scope: WaitingScope,
): Promise<number> {
  let written = 0;
  for (const entryId of group.entryIds) {
    if (await writeEntry(db, companyId, entryId, bankCents.get(entryId) ?? 0n, write, actor, scope)) written += 1;
  }
  return written;
}

interface HistoryRaw extends Record<string, unknown> {
  description: string;
  cents: string;
  categories: number;
  ledger_id: string;
}

/**
 * Per group key, the category of the latest approved bank entry (by date, then its timestamp) whose category lines are
 * all categorized: its ledger when it has one category line on an income or expense ledger the AI may also choose
 * (`suggestableLedgers`), else null (a split, a balance-sheet or an archived ledger gives no "Same as last time").
 */
async function latestApprovedCategories(db: BooksDb, companyId: string): Promise<Map<string, string | null>> {
  const res = await db.execute<HistoryRaw>(sql`
    select coalesce(bt.description, e.description, '') as description, bl.amount_cents::text as cents,
      (select count(*) from journal_lines o
        where o.journal_entry_id = e.id and o.bank_transaction_id is null)::int as categories,
      (select min(o.ledger_id) from journal_lines o
        where o.journal_entry_id = e.id and o.bank_transaction_id is null) as ledger_id
    from journal_entries e
    join journal_lines bl on bl.journal_entry_id = e.id and bl.bank_transaction_id is not null
    join bank_transactions bt on bt.id = bl.bank_transaction_id
    where e.company_id = ${companyId} and e.review_status = 'reviewed'
      and not exists (select 1 from journal_lines ob
        where ob.journal_entry_id = e.id and ob.bank_transaction_id is not null and ob.id <> bl.id)
      and exists (select 1 from journal_lines o where o.journal_entry_id = e.id and o.bank_transaction_id is null)
      and not exists (select 1 from journal_lines o join ledgers lg on lg.id = o.ledger_id
        where o.journal_entry_id = e.id and o.bank_transaction_id is null and not (${CATEGORIZED_LEDGER_SQL}))
    order by e.entry_date desc, e.entry_at desc nulls last, e.id desc`);
  const allowed = new Set((await suggestableLedgers(db, companyId)).map((l) => l.id));
  const latest = new Map<string, string | null>();
  for (const r of res.rows) {
    const key = groupLabel(groupKey(r.description), directionOf(BigInt(r.cents)));
    if (latest.has(key)) continue;
    latest.set(key, Number(r.categories) === 1 && allowed.has(r.ledger_id) ? r.ledger_id : null);
  }
  return latest;
}

/** "Same as last time": each group with approved history takes that category (`payee`); returns the rest. */
async function sameAsLastTime(
  db: BooksDb,
  companyId: string,
  groups: readonly WaitingGroup[],
  bankCents: ReadonlyMap<string, bigint>,
  actor: string,
  scope: WaitingScope,
): Promise<{ written: number; rest: WaitingGroup[] }> {
  const latest = await latestApprovedCategories(db, companyId);
  const rest: WaitingGroup[] = [];
  let written = 0;
  for (const g of groups) {
    const ledgerId = latest.get(g.key) ?? null;
    if (ledgerId === null) rest.push(g);
    else
      written += await writeGroup(
        db,
        companyId,
        g,
        bankCents,
        { ledgerId, method: AUTO_METHODS.sameAsLast },
        actor,
        scope,
      );
  }
  return { written, rest };
}

/** Whether AI may run: "Categorize new transactions with AI" on, and the chosen provider turned on. */
async function aiAllowed(db: BooksDb, registry: AiRegistry): Promise<boolean> {
  const settings = await getAiSettings(db);
  return settings.autoCategorize && chosenProvider(settings, registry, "categorySuggestion")?.enabled === true;
}

/** One write per known group naming an offered ledger (trimmed, any case); unknown groups, ledgers and null dropped. */
function matchAnswers(
  answer: AutoCategories["suggestions"],
  chunk: readonly WaitingGroup[],
  offered: readonly { id: string; name: string }[],
): { group: WaitingGroup; write: Write }[] {
  const byName = new Map(offered.map((l) => [l.name.trim().toLowerCase(), l.id]));
  const byKey = new Map(chunk.map((g) => [g.key, g]));
  const kept = new Map<string, { group: WaitingGroup; write: Write }>();
  for (const s of answer) {
    const ledgerId = s.ledgerName === null ? undefined : byName.get(s.ledgerName.trim().toLowerCase());
    const group = byKey.get(s.group);
    if (!ledgerId || !group || kept.has(s.group)) continue;
    kept.set(s.group, { group, write: { ledgerId, method: s.sure ? AUTO_METHODS.ai : AUTO_METHODS.aiUnsure } });
  }
  return [...kept.values()];
}

/** AI by payee group, `AI_GROUPS_PER_CALL` groups a call; the first failure stops it (what was written stays). */
async function categorizeByAi(
  db: BooksDb,
  registry: AiRegistry,
  companyId: string,
  groups: readonly WaitingGroup[],
  bankCents: ReadonlyMap<string, bigint>,
  actor: string,
  scope: WaitingScope,
): Promise<{ written: number; failed: AiErrorCode | null }> {
  if (groups.length === 0) return { written: 0, failed: null };
  const offered = await suggestableLedgers(db, companyId);
  const names = offered.map((l) => l.name);
  let written = 0;
  for (let i = 0; i < groups.length; i += AI_GROUPS_PER_CALL) {
    const chunk = groups.slice(i, i + AI_GROUPS_PER_CALL);
    const result = await runAiTask(
      { db, registry, companyId, fileId: null },
      {
        task: "categorySuggestion",
        file: null,
        prompt: autoCategorizePrompt(chunk, names),
        schema: autoCategorySchema,
        schemaName: "auto_categories",
      },
    );
    if (!result.ok) return { written, failed: result.code };
    for (const { group, write } of matchAnswers(result.value.suggestions, chunk, offered)) {
      written += await writeGroup(db, companyId, group, bankCents, write, actor, scope);
    }
  }
  return { written, failed: null };
}

/**
 * The sync's categorize step over every row waiting in Uncategorized (`waitingUncategorized`): "Same as last time"
 * first, then AI when it is allowed. Counts are entries actually written; `left` is how many of the selected entries
 * still wait in Uncategorized afterwards. AI off is `aiOff` (no `ai_runs` row); a failed call is `aiFailed` with its
 * code. Each write re-checks its entry first and leaves it `unreviewed`.
 */
export async function categorizeWaiting(
  db: BooksDb,
  registry: AiRegistry | null,
  companyId: string,
  opts: { today: string } & WaitingScope,
  actor: string,
): Promise<CategorizeOutcome> {
  const scope: WaitingScope = { includeDemo: opts.includeDemo === true };
  const entries: WaitingEntry[] = await waitingEntries(db, companyId, scope);
  const bankCents = new Map(entries.map((e) => [e.entryId, e.bankCents]));
  const ids = entries.map((e) => e.entryId);
  const same = await sameAsLastTime(db, companyId, groupWaiting(entries), bankCents, actor, scope);
  const sameAsLast = same.written;
  if (registry === null || !(await aiAllowed(db, registry))) {
    return { status: "aiOff", sameAsLast, left: await countStillWaiting(db, companyId, ids, scope) };
  }
  const ai = await categorizeByAi(db, registry, companyId, same.rest, bankCents, actor, scope);
  const left = await countStillWaiting(db, companyId, ids, scope);
  return ai.failed === null
    ? { status: "done", sameAsLast, ai: ai.written, left }
    : { status: "aiFailed", code: ai.failed, sameAsLast, left };
}
