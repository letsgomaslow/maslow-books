import { useId, useState } from "react";
import { useAiSettings, useCategorizeImportGroup, useSuggestImportCategories } from "../../api/hooks";
import type {
  AiSettings,
  BatchReview,
  CategorySuggestion,
  CategorySuggestions,
  GroupCategorizeInput,
  ImportReviewGroup,
  LedgerNode,
} from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useToast } from "../../components/Toast";
import { formatCents } from "../../format/money";

/** A category-suggestion provider is chosen and turned on (read from the settings alone: nothing is probed). */
export function suggestionsOn(settings: AiSettings | undefined): boolean {
  const id = settings ? (settings.overrides.categorySuggestion ?? settings.defaultProvider) : null;
  return Boolean(id && settings?.enabled.includes(id));
}

interface GroupRowProps {
  group: ImportReviewGroup;
  batchId: string;
  ledgers: LedgerNode[];
  suggestion: CategorySuggestion | null;
  suggestedBy: string | null;
  editable: boolean;
}

/**
 * Applies a category to a payee group. A rule the server skips (a key of bank prefixes only, like `WIRE IN`) is said
 * in a toast; a failure shows through the mutation's `error`.
 */
function useApplyGroup() {
  const categorize = useCategorizeImportGroup();
  const toast = useToast();
  const apply = (batchId: string, input: GroupCategorizeInput) =>
    categorize.mutateAsync({ batchId, input }).then(
      (r) => {
        if (r.ruleSkipped !== "tooGeneral") return;
        const message = `Not saved as a rule: "${input.payeeKey}" would match too many different payments.`;
        toast.show(message, { durationMs: 10_000 });
      },
      () => {},
    );
  return { apply, isPending: categorize.isPending, error: categorize.error };
}

/** One payee group: its count and total, a category (prefilled by a suggestion), "Save as a rule", Apply. */
function GroupRow({ group, batchId, ledgers, suggestion, suggestedBy, editable }: GroupRowProps) {
  const categorize = useApplyGroup();
  const [picked, setPicked] = useState<string | null>(null);
  const [saveRule, setSaveRule] = useState(false);
  const ledgerId = picked ?? suggestion?.ledgerId ?? group.ledgerId;
  const asSuggested = suggestion !== null && ledgerId === suggestion.ledgerId;
  const apply = () => {
    if (!ledgerId) return;
    const input = { payeeKey: group.payeeKey, ledgerId, saveRule, ...(asSuggested ? { source: "ai" as const } : {}) };
    categorize.apply(batchId, input);
  };
  return (
    <li className="mb-import__group">
      <div>
        <p className="mb-import__group-name">{group.label}</p>
        <p className="mb-muted">
          {group.count} {group.count === 1 ? "transaction" : "transactions"} · {formatCents(group.totalCents)}
        </p>
        {asSuggested && suggestedBy ? <p className="mb-muted">Suggested by {suggestedBy}</p> : null}
      </div>
      <LedgerPicker
        label={`Category for ${group.label}`}
        hideLabel
        ledgers={ledgers}
        value={ledgerId}
        onChange={setPicked}
        disabled={!editable}
      />
      <label className="mb-settings__check">
        <input
          type="checkbox"
          checked={saveRule}
          disabled={!editable}
          onChange={(e) => setSaveRule(e.target.checked)}
        />
        Save as a rule
      </label>
      {editable ? (
        <Button
          size="sm"
          aria-label={`Apply to ${group.label}`}
          disabled={!ledgerId || categorize.isPending}
          onClick={apply}
        >
          Apply
        </Button>
      ) : null}
      <ErrorAlert message={categorize.error ? `Could not categorize: ${categorize.error.message}` : null} />
    </li>
  );
}

/**
 * "Categorize": uncategorized new rows grouped by payee. "Suggest categories" (only when a suggestion provider is on,
 * and only on click) prefills the pickers; nothing changes until a group is applied.
 */
export function GroupsPanel(props: { review: BatchReview; ledgers: LedgerNode[]; editable: boolean }) {
  const { review, ledgers, editable } = props;
  const headingId = useId();
  const settings = useAiSettings();
  const suggest = useSuggestImportCategories();
  const [suggestions, setSuggestions] = useState<CategorySuggestions | null>(null);
  if (review.groups.length === 0) return null;
  const batchId = review.batch.id;
  const run = () => suggest.mutateAsync({ batchId }).then(setSuggestions, () => {});
  const byPayee = new Map((suggestions?.suggestions ?? []).map((s) => [s.payeeKey, s]));
  return (
    <section className="mb-import__panel" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        Categorize
      </h2>
      <p className="mb-muted">A category applies to every new, uncategorized row of that payee.</p>
      {editable && suggestionsOn(settings.data) ? (
        <Button size="sm" onClick={run} disabled={suggest.isPending}>
          {suggest.isPending ? "Asking for suggestions…" : "Suggest categories"}
        </Button>
      ) : null}
      {suggestions && suggestions.suggestions.length === 0 ? (
        <p className="mb-muted">No suggestions this time.</p>
      ) : null}
      <ErrorAlert message={suggest.error ? suggest.error.message : null} />
      <ul className="mb-import__groups">
        {review.groups.map((g) => (
          <GroupRow
            key={g.payeeKey}
            group={g}
            batchId={batchId}
            ledgers={ledgers}
            suggestion={byPayee.get(g.payeeKey) ?? null}
            suggestedBy={suggestions?.providerLabel ?? null}
            editable={editable}
          />
        ))}
      </ul>
    </section>
  );
}
