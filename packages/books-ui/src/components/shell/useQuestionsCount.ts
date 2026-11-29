import { useNeedsYou, useReceipts } from "../../api/hooks";
import { useCompany } from "../../api/provider";

/** What waits on Questions, counted one way everywhere (spec §6.2, §13 call 13; ruling R24). */
export interface QuestionsSummary {
  /**
   * The Needs you count (`NeedsYou.count`) plus the receipts waiting for a match: questions, not the transactions
   * inside one. Null while either list loads, and on the read-only mirror (it has no questions). A list that failed
   * to load adds nothing, so with `isError` this is only what could be read.
   */
  count: number | null;
  /** The receipts waiting; null until that list has been read (or when it failed). */
  receipts: number | null;
  /** Whether the receipts list was read, so `count` includes it. */
  receiptsKnown: boolean;
  /** Whether either list failed to load. */
  isError: boolean;
}

/**
 * The one count of what waits on Questions, for the badge, Home's Questions card, the letter and Questions' empty
 * state. Open cleanup tasks are not added: Needs you's `toFix` items already count them.
 */
export function useQuestionsSummary(): QuestionsSummary {
  const { readOnly } = useCompany();
  const needs = useNeedsYou(!readOnly);
  const receipts = useReceipts("needsReview", !readOnly);
  const read = receipts.data ? receipts.data.length : null;
  const isError = needs.isError || receipts.isError;
  if (readOnly || needs.isPending || receipts.isPending) {
    return { count: null, receipts: read, receiptsKnown: read !== null, isError };
  }
  return { count: (needs.data?.count ?? 0) + (read ?? 0), receipts: read, receiptsKnown: read !== null, isError };
}

/** The Questions badge: the summary's count, but null when nothing waits, so the badge never reads "0". */
export function useQuestionsCount(): number | null {
  const { count } = useQuestionsSummary();
  return count !== null && count > 0 ? count : null;
}
