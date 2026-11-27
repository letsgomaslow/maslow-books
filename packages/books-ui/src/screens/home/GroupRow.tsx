import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLedgers, useRecategorizeMany } from "../../api/hooks";
import { queryKeys } from "../../api/keys";
import { useBooksApi, useCompany } from "../../api/provider";
import type { ApproveGroup, EntryDetail, RowGroup } from "../../api/types";
import { Button } from "../../components/Button";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents, sumCents } from "../../format/money";
import { LOCKED_NOTE, rowsText, SOURCE_LABEL } from "./needsYouText";

/** The entry's one category split: the opposite of its bank-linked lines, in ledger terms. */
const splitFor = (detail: EntryDetail, ledgerId: string) => ({
  ledgerId,
  amountCents: (-sumCents(
    detail.lines.filter((l) => l.bankTransactionId !== null).map((l) => l.amountCents),
  )).toString(),
});

/**
 * Puts every entry of a group on one category: one `PUT …/categorization` each (the server marks them reviewed, so a
 * pick approves), refreshed once. Each entry's amount comes from its detail, read through the entry cache.
 */
export function useGroupCategorize() {
  const client = useBooksApi();
  const queryClient = useQueryClient();
  const companyId = useCompany().company?.id ?? null;
  const recategorize = useRecategorizeMany();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const pick = async (group: RowGroup, ledgerId: string) => {
    if (!companyId || pending) return;
    setPending(true);
    try {
      const details = await Promise.all(
        group.entryIds.map((id) =>
          queryClient.fetchQuery({
            queryKey: queryKeys.entry(companyId, id),
            queryFn: ({ signal }) => client.entry(companyId, id, signal),
          }),
        ),
      );
      const results = await recategorize.mutateAsync(
        details.map((d) => ({ entryId: d.entry.id, splits: [splitFor(d, ledgerId)] })),
      );
      const failed = results.filter((r) => r.status === "rejected").length;
      if (failed > 0) toast.show(`Could not change ${rowsText(failed)} of ${group.label}`, { tone: "error" });
    } catch (e) {
      toast.show(`Could not change ${group.label}: ${e instanceof Error ? e.message : String(e)}`, { tone: "error" });
    } finally {
      setPending(false);
    }
  };
  return { pick, pending };
}

/** Payee, then how many rows (or the date of a single one) and the bank total. */
function GroupFacts({ group }: { group: RowGroup }) {
  return (
    <>
      <span className="mb-needs-group__payee">{group.label}</span>
      <span className="mb-needs-group__count">
        {group.count === 1 && group.date ? formatDate(group.date, "long") : rowsText(group.count)}
      </span>
      <span className="mb-needs-group__total mb-num">{formatCents(group.totalCents)}</span>
    </>
  );
}

/** A category picker for the group; choosing puts every row on it (and approves them). */
function GroupPicker(props: { group: RowGroup; open?: boolean; onDone?: () => void }) {
  const ledgers = useLedgers();
  const categorize = useGroupCategorize();
  const [value, setValue] = useState<string | null>(null);
  const choose = (ledgerId: string) => {
    if (categorize.pending) return;
    setValue(ledgerId);
    void categorize.pick(props.group, ledgerId).then(props.onDone);
  };
  return (
    <div className="mb-needs-group__picker" aria-busy={categorize.pending || undefined}>
      <LedgerPicker
        label={`Category for ${props.group.label}`}
        hideLabel
        ledgers={ledgers.data ?? []}
        value={value}
        onChange={choose}
        defaultOpen={props.open}
        placeholder="Choose a category"
      />
    </div>
  );
}

export interface ApproveGroupRowProps {
  group: ApproveGroup;
  /** Approving is under way (any group's): the buttons wait. */
  busy: boolean;
  onApprove: (group: ApproveGroup) => void;
}

/**
 * One "check and approve" group: payee, rows, total, category and who chose it, with [Approve {count}] and [Change].
 * [Change] opens a category picker for the group. A group in a locked month shows only why it can't be changed.
 */
export function ApproveGroupRow({ group, busy, onApprove }: ApproveGroupRowProps) {
  const [changing, setChanging] = useState(false);
  return (
    <li className="mb-needs-group">
      <GroupFacts group={group} />
      <span className="mb-needs-group__category">{group.ledgerName}</span>
      <span className="mb-needs-group__source">{SOURCE_LABEL[group.source]}</span>
      {group.locked ? (
        <span className="mb-needs-group__note">{LOCKED_NOTE}</span>
      ) : (
        <span className="mb-needs-group__actions">
          <Button
            size="sm"
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : () => onApprove(group)}
            aria-label={`Approve ${group.count} from ${group.label}`}
          >{`Approve ${group.count}`}</Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Change ${group.label}`}
            aria-expanded={changing}
            onClick={() => setChanging((c) => !c)}
          >
            Change
          </Button>
        </span>
      )}
      {changing && !group.locked ? <GroupPicker group={group} open onDone={() => setChanging(false)} /> : null}
    </li>
  );
}

/** One "needs a category" group, with its category picker; a group in a locked month shows only the note. */
export function CategoryGroupRow({ group }: { group: RowGroup }) {
  return (
    <li className="mb-needs-group">
      <GroupFacts group={group} />
      {group.locked ? <span className="mb-needs-group__note">{LOCKED_NOTE}</span> : <GroupPicker group={group} />}
    </li>
  );
}
