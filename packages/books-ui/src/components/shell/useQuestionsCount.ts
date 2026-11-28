import { useNeedsYou, useReceipts } from "../../api/hooks";
import { useCompany } from "../../api/provider";

/**
 * The Questions badge (spec §6.2): the Needs you count plus the receipts waiting for a match. Open cleanup tasks are
 * not added, as Needs you's `toFix` items already count them. Null while either list loads, and null when nothing
 * waits, so the badge never reads "0". A list that failed to load counts as none. The read-only mirror has no
 * questions (its Questions page reads nothing), so it reads nothing here either.
 */
export function useQuestionsCount(): number | null {
  const { readOnly } = useCompany();
  const needs = useNeedsYou(!readOnly);
  const receipts = useReceipts("needsReview", !readOnly);
  if (readOnly || needs.isPending || receipts.isPending) return null;
  const total = (needs.data?.count ?? 0) + (receipts.data?.length ?? 0);
  return total > 0 ? total : null;
}
