// "Suggest categories": the category-suggestion provider proposes a ledger per payee group. Suggestions only: nothing
// is categorized until the user applies one (`categorizeGroup`, source `ai`).
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { AiRegistry } from "../../ai/registry.ts";
import { chosenProvider, runAiTask } from "../../ai/run.ts";
import { AiTaskError, type ProviderId } from "../../ai/types.ts";
import { ledgers } from "../../db/schema.ts";
import type { DbOrTx } from "../../ledger/audit.ts";
import { formatCents } from "../../money.ts";
import { getAiSettings } from "../../settings/app-settings.ts";
import { ImportBatchError } from "../errors.ts";
import { getBatchReview, type ReviewGroup } from "../review.ts";

export const categorySuggestionsSchema = z.object({
  suggestions: z.array(z.object({ payeeKey: z.string(), ledgerName: z.string().nullable(), why: z.string() })),
});

export interface CategorySuggestion {
  payeeKey: string;
  ledgerId: string;
  ledgerName: string;
  why: string;
}

export interface CategorySuggestions {
  /** The provider that suggested ("Suggested by <label>"); null when there was nothing to ask. */
  providerId: ProviderId | null;
  providerLabel: string | null;
  suggestions: CategorySuggestion[];
}

type Ledger = { id: string; name: string };

/** The ledgers a suggestion may name: the company's own income and expense ledgers, never a balance-sheet one. */
export async function suggestableLedgers(db: DbOrTx, companyId: string): Promise<Ledger[]> {
  return db
    .select({ id: ledgers.id, name: ledgers.name })
    .from(ledgers)
    .where(
      and(
        eq(ledgers.companyId, companyId),
        inArray(ledgers.type, ["revenue", "expense"]),
        eq(ledgers.archived, false),
        isNull(ledgers.requiredPurpose),
      ),
    )
    .orderBy(asc(ledgers.sortCode));
}

/** The payee keys with their counts and totals, and the ledger names: no full descriptions, dates or account names. */
export function suggestionPrompt(groups: readonly ReviewGroup[], names: readonly string[]): string {
  return [
    "Suggest a category for each payee below, from a small business's bank or credit card statement.",
    "Choose each category by its exact name from the list of ledgers, or null when none fits. Never invent a ledger.",
    "Answer with one suggestion per payee, using the payee key exactly as given, and a short reason in `why`.",
    "Answer only with the JSON.",
    "",
    "Payees (payee key: transactions, total; a negative total is money out):",
    ...groups.map((g) => `- ${g.payeeKey}: ${g.count}, ${formatCents(g.totalCents)}`),
    "",
    "Ledgers:",
    ...names.map((n) => `- ${n}`),
  ].join("\n");
}

/** Keeps one suggestion per known payee group whose ledger name is one of the offered ledgers; drops the rest. */
function keepValid(
  answer: z.infer<typeof categorySuggestionsSchema>["suggestions"],
  groups: readonly ReviewGroup[],
  offered: readonly Ledger[],
): CategorySuggestion[] {
  const byName = new Map(offered.map((l) => [l.name.trim().toLowerCase(), l]));
  const wanted = new Set(groups.map((g) => g.payeeKey));
  const kept = new Map<string, CategorySuggestion>();
  for (const s of answer) {
    const ledger = s.ledgerName === null ? undefined : byName.get(s.ledgerName.trim().toLowerCase());
    if (!ledger || !wanted.has(s.payeeKey) || kept.has(s.payeeKey)) continue;
    kept.set(s.payeeKey, { payeeKey: s.payeeKey, ledgerId: ledger.id, ledgerName: ledger.name, why: s.why });
  }
  return [...kept.values()];
}

/**
 * "Suggest categories" in the import review: the category-suggestion provider proposes an income or expense ledger
 * for each uncategorized payee group of a staged batch. It writes nothing but the run's `ai_runs` row; the review
 * prefills the group pickers with the suggestions. A batch with no groups asks nothing. A failure throws `AiTaskError`.
 */
export async function aiSuggester(
  db: DbOrTx,
  registry: AiRegistry,
  companyId: string,
  batchId: string,
): Promise<CategorySuggestions> {
  const review = await getBatchReview(db, companyId, batchId);
  if (review.batch.status !== "staged") {
    throw new ImportBatchError("BATCH_NOT_STAGED", `Import batch ${batchId} is ${review.batch.status}, not staged`);
  }
  const { groups } = review;
  if (groups.length === 0) return { providerId: null, providerLabel: null, suggestions: [] };
  const offered = await suggestableLedgers(db, companyId);
  const result = await runAiTask(
    { db, registry, companyId, fileId: null },
    {
      task: "categorySuggestion",
      file: null,
      prompt: suggestionPrompt(
        groups,
        offered.map((l) => l.name),
      ),
      schema: categorySuggestionsSchema,
      schemaName: "category_suggestions",
    },
  );
  if (!result.ok) throw new AiTaskError(result.code, result.message);
  const chosen = chosenProvider(await getAiSettings(db), registry, "categorySuggestion");
  return {
    providerId: chosen?.id ?? null,
    providerLabel: chosen?.provider.descriptor.label ?? null,
    suggestions: keepValid(result.value.suggestions, groups, offered),
  };
}
