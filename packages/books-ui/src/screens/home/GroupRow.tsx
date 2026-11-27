import { useId, useState } from "react";
import { Link } from "react-router";
import { useCategorizeEntries, useLedgers, useUndoCategorizeEntries } from "../../api/hooks";
import type { ApproveGroup, RowGroup } from "../../api/types";
import { Button } from "../../components/Button";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useSavedUndoToast, useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { LOCKED_NOTE, rowsText, SOURCE_LABEL } from "./needsYouText";

/** Called after a write on the list succeeds: the row that had focus may be gone, so the list takes it. */
export type AfterWrite = () => void;

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Puts every row of a group on one category in one call (`POST /entries/categorize`: the server works out each row's
 * amount and marks it reviewed, so a pick approves; "Always do this" also saves a rule). Resolves whether it saved;
 * a refusal shows the server's reason.
 */
export function useGroupCategorize(afterWrite?: AfterWrite) {
  const categorize = useCategorizeEntries();
  const undo = useUndoCategorizeEntries();
  const savedUndo = useSavedUndoToast();
  const toast = useToast();
  const pick = async (group: RowGroup, ledgerId: string, makeRule: boolean): Promise<boolean> => {
    if (categorize.isPending) return false;
    try {
      const picked = await categorize.mutateAsync({ entryIds: group.entryIds, ledgerId, makeRule });
      // `mutateAsync`: Undo still works once the picked group has left the list (and this component with it).
      savedUndo(() => undo.mutateAsync(picked));
      afterWrite?.();
      return true;
    } catch (e) {
      toast.show(`Could not change ${group.label}: ${messageOf(e)}`, { tone: "error" });
      return false;
    }
  };
  return { pick, pending: categorize.isPending };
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

/**
 * A category picker for the group, with "Always do this" (ticked first: a pick saves at once). Choosing puts every
 * row on it and approves them; a refused pick leaves the picker empty, never showing a category that wasn't saved.
 */
function GroupPicker(props: { group: RowGroup; open?: boolean; afterWrite?: AfterWrite }) {
  const id = useId();
  const ledgers = useLedgers();
  const categorize = useGroupCategorize(props.afterWrite);
  const [value, setValue] = useState<string | null>(null);
  const [makeRule, setMakeRule] = useState(false);
  const choose = (ledgerId: string) => {
    if (categorize.pending) return;
    setValue(ledgerId);
    void categorize.pick(props.group, ledgerId, makeRule).then((saved) => {
      if (!saved) setValue(null);
    });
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
      <span className="mb-needs-group__rule">
        <input
          id={id}
          type="checkbox"
          aria-label={`Always do this for ${props.group.label}`}
          checked={makeRule}
          onChange={(e) => setMakeRule(e.target.checked)}
        />
        <label htmlFor={id}>Always do this</label>
      </span>
    </div>
  );
}

export interface ApproveGroupRowProps {
  group: ApproveGroup;
  /** Approving is under way (any group's): the buttons wait. */
  busy: boolean;
  onApprove: (group: ApproveGroup) => void;
  afterWrite?: AfterWrite;
}

/** Who chose the category; an invoice match names its invoice and links to it, where its unmatch is (spec §5.6). */
function GroupSource({ group }: { group: ApproveGroup }) {
  if (group.invoiceId === null) return <span className="mb-needs-group__source">{SOURCE_LABEL[group.source]}</span>;
  const label = group.invoiceNumber ? `Matched to invoice ${group.invoiceNumber}` : "Matched to an invoice";
  return (
    <span className="mb-needs-group__source">
      <Link to={`/invoices?invoice=${encodeURIComponent(group.invoiceId)}`}>{label}</Link>
    </span>
  );
}

/**
 * One "check and approve" group: payee, rows, total, category and who chose it, with [Approve {count}] and [Change].
 * [Change] opens a category picker for the group. An invoice match offers only Approve: its undo is the invoice's
 * unmatch (spec §5.3), which its link leads to; a transfer match keeps [Change] (review M2). A group in a locked month
 * shows only why it can't be changed.
 */
export function ApproveGroupRow({ group, busy, onApprove, afterWrite }: ApproveGroupRowProps) {
  const [changing, setChanging] = useState(false);
  const canChange = group.invoiceId === null;
  return (
    <li className="mb-needs-group">
      <GroupFacts group={group} />
      <span className="mb-needs-group__category">{group.ledgerName}</span>
      <GroupSource group={group} />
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
          {canChange ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Change ${group.label}`}
              aria-expanded={changing}
              onClick={() => setChanging((c) => !c)}
            >
              Change
            </Button>
          ) : null}
        </span>
      )}
      {changing && canChange && !group.locked ? <GroupPicker group={group} open afterWrite={afterWrite} /> : null}
    </li>
  );
}

/** One "needs a category" group, with its category picker; a group in a locked month shows only the note. */
export function CategoryGroupRow({ group, afterWrite }: { group: RowGroup; afterWrite?: AfterWrite }) {
  return (
    <li className="mb-needs-group">
      <GroupFacts group={group} />
      {group.locked ? (
        <span className="mb-needs-group__note">{LOCKED_NOTE}</span>
      ) : (
        <GroupPicker group={group} afterWrite={afterWrite} />
      )}
    </li>
  );
}
