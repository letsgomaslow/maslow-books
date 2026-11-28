import { useId, useState } from "react";
import { useEntry, useLedgers, usePostCorrection, useRefreshTasks } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { EntryDetail, EntryLineInput, LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { HelpTerm } from "../../components/HelpTerm";
import { type LoadState, loadState } from "../../components/loadState";
import { useToast } from "../../components/Toast";
import { formatDate, isIsoDate, nextDay } from "../../format/date";
import { formatCents, parseDecimalCents, toBigCents } from "../../format/money";
import { monthName } from "../home/needsYouText";
import { CorrectionEditor } from "./CorrectionEditor";
import { CorrectionPlainRows } from "./CorrectionPlainRows";

const TITLE = "Fix in a later month";
const NO_LEDGERS: LedgerNode[] = [];

export interface CorrectionDialogProps {
  /** The locked (closed-period) entry to correct. */
  entryId: string;
  onClose: () => void;
}

type Side = "debit" | "credit";

/** One line of the correcting entry, amounts as typed (positive decimals on `side`). */
export interface DraftLine {
  key: string;
  side: Side;
  ledgerId: string | null;
  /** The reversed line's ledger, fixed (`21000 Credit Cards Payable`); null for a line whose ledger is chosen. */
  fixedLabel: string | null;
  /** The original line's ledger name, used to label this line's controls. */
  forName: string;
  amount: string;
}

/** Exact bigint totals; `valid` only when every amount is a positive decimal. */
export interface DraftTotals {
  debit: bigint;
  credit: bigint;
  valid: boolean;
}

const abs = (v: bigint): bigint => (v < 0n ? -v : v);

/**
 * Each non-bank line of the original, reversed on its own ledger, plus the same amount on the correct
 * ledger (to be chosen): the bank side stays as it was.
 */
function draftLines(detail: EntryDetail): DraftLine[] {
  return detail.lines
    .filter((l) => l.bankTransactionId === null && toBigCents(l.amountCents) !== 0n)
    .flatMap((l): DraftLine[] => {
      const cents = toBigCents(l.amountCents);
      const amount = formatCents(abs(cents));
      const original: Side = cents > 0n ? "debit" : "credit";
      const reverse: Side = original === "debit" ? "credit" : "debit";
      const label = `${l.ledgerCode} ${l.ledgerName}`;
      return [
        {
          key: `${l.id}-reverse`,
          side: reverse,
          ledgerId: l.ledgerId,
          fixedLabel: label,
          forName: l.ledgerName,
          amount,
        },
        { key: `${l.id}-correct`, side: original, ledgerId: null, fixedLabel: null, forName: l.ledgerName, amount },
      ];
    });
}

function totals(lines: DraftLine[]): DraftTotals {
  let debit = 0n;
  let credit = 0n;
  let valid = true;
  for (const l of lines) {
    const cents = parseDecimalCents(l.amount);
    if (cents === null || cents <= 0n) valid = false;
    else if (l.side === "debit") debit += cents;
    else credit += cents;
  }
  return { debit, credit, valid };
}

function toInput(lines: DraftLine[]): EntryLineInput[] {
  return lines.map((l) => {
    const cents = parseDecimalCents(l.amount) ?? 0n;
    return { ledgerId: l.ledgerId ?? "", amountCents: (l.side === "debit" ? cents : -cents).toString() };
  });
}

/** Whether `lines` still carry the draft's sides and amounts (the categories picked don't count as an edit). */
function sameAmounts(lines: DraftLine[], draft: DraftLine[]): boolean {
  return (
    lines.length === draft.length &&
    lines.every((l, i) => {
      const d = draft[i];
      return d !== undefined && l.side === d.side && parseDecimalCents(l.amount) === parseDecimalCents(d.amount);
    })
  );
}

/**
 * The lines (one array, whichever form changes it), the note and the date (the first open day). "plain": the
 * Move rows pick each `-correct` line's category. "edited": Accounting view changed the lines, and they are what
 * gets saved; closing it unchanged, or Reset, goes back to "plain".
 */
function useDraft(detail: EntryDetail | undefined, firstOpenDay: string | null) {
  const [state, setState] = useState<{ mode: "plain" | "edited"; lines: DraftLine[] } | null>(null);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(firstOpenDay ?? "");
  // Initialise from the loaded entry during render (React's "adjust state on prop change" pattern).
  if (detail && state === null) setState({ mode: "plain", lines: draftLines(detail) });
  const patch = (lines: DraftLine[], key: string, p: Partial<DraftLine>) =>
    lines.map((l) => (l.key === key ? { ...l, ...p } : l));
  const pick = (key: string, ledgerId: string) =>
    setState((s) => s && { ...s, lines: patch(s.lines, key, { ledgerId }) });
  const edit = (key: string, p: Partial<DraftLine>) =>
    setState((s) => s && { mode: "edited", lines: patch(s.lines, key, p) });
  const reset = () => detail && setState({ mode: "plain", lines: draftLines(detail) });
  const viewClosed = () =>
    detail &&
    setState((s) => (s?.mode === "edited" && sameAmounts(s.lines, draftLines(detail)) ? { ...s, mode: "plain" } : s));
  const lines = state?.lines ?? [];
  return { lines, edited: state?.mode === "edited", pick, edit, reset, viewClosed, note, setNote, date, setDate };
}

/** Why the chosen date can't take the fix (the server checks it too); null when it can. */
function dateProblem(date: string, closeDate: string): string | null {
  if (!isIsoDate(date)) return "Choose a date for the fix.";
  if (date <= closeDate)
    return `Choose a date after ${formatDate(closeDate, "long")}: your books are locked through it.`;
  return null;
}

/**
 * Why "Add the fix" is still disabled, besides the date (its field says that); null when nothing is missing. Once
 * Accounting view has changed the lines, the categories left to choose are in there, so the hint says so.
 */
function missingInputs(lines: DraftLine[], sums: DraftTotals, note: string, edited: boolean): string | null {
  if (!sums.valid || sums.debit !== sums.credit) return "Check the amounts in Accounting view.";
  const noCategory = lines.some((l) => l.ledgerId === null);
  const noNote = note.trim() === "";
  const where = edited ? "every line in Accounting view" : "every row";
  if (noCategory && noNote) return `Choose a category for ${where}, and add a note.`;
  if (noCategory) return `Choose a category for ${where}.`;
  if (noNote) return "Add a note.";
  return null;
}

function notCorrectableMessage(load: LoadState<unknown>, locked: boolean, closeDate: string | null) {
  if (load.kind === "failed") return `Could not load the transaction: ${load.error.message}`;
  if (load.kind === "loading") return "Loading the transaction…";
  if (!locked || !closeDate) return "This transaction is in a month that isn't locked: change it directly instead.";
  return "This transaction has no categories to fix.";
}

/**
 * Fixes a locked-month entry without touching it: a new entry dated the first open day moves each of the
 * original's non-bank lines to the category the owner picks (or as edited in Accounting view). The server resolves
 * the entry's open tasks in the same transaction; the dialog then re-checks, since the fix moves balances other
 * tasks report. Mount it keyed by `entryId`: the draft is initialised once from the entry.
 */
export function CorrectionDialog({ entryId, onClose }: CorrectionDialogProps) {
  const closeDate = useCompany().company?.closeDate ?? null;
  const entry = useEntry(entryId);
  const ledgers = useLedgers().data ?? NO_LEDGERS;
  const detail = entry.data?.entry.id === entryId ? entry.data : undefined;
  const draft = useDraft(detail, closeDate ? nextDay(closeDate) : null);
  const submit = useSubmitCorrection(entryId, onClose);
  const locked = detail?.entry.locked === true;
  if (!detail || !closeDate || !locked || draft.lines.length === 0) {
    const load = loadState({ data: detail, error: entry.error });
    const message = notCorrectableMessage(load, locked, closeDate);
    return (
      <Dialog open onClose={onClose} title={TITLE} footer={<Button onClick={onClose}>Close</Button>} size="lg">
        <p role={load.kind === "failed" ? "alert" : undefined}>{message}</p>
      </Dialog>
    );
  }
  const { date } = draft;
  const badDate = dateProblem(date, closeDate);
  const sums = totals(draft.lines);
  const missing = missingInputs(draft.lines, sums, draft.note, draft.edited);
  const ready = missing === null && badDate === null;
  const add = () => submit.run({ date, lines: toInput(draft.lines), note: draft.note.trim() });
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!ready || submit.pending} onClick={add}>
        {submit.pending ? "Adding…" : "Add the fix"}
      </Button>
    </>
  );
  const description = describe(detail.entry.date, closeDate, badDate === null ? date : null);
  return (
    <Dialog
      open
      onClose={onClose}
      title={TITLE}
      titleMeta={<HelpTerm id="fix-in-a-later-month" />}
      description={description}
      footer={footer}
      size="lg"
    >
      <FixFields detail={detail} closeDate={closeDate} draft={draft} badDate={badDate} sums={sums} ledgers={ledgers} />
      {missing ? <p className="mb-correction__hint">{missing}</p> : null}
      <ErrorAlert message={submit.error} />
    </Dialog>
  );
}

/** The form's fields: what it fixes, the date, the Move rows, the note and Accounting view's editor. */
function FixFields(props: {
  detail: EntryDetail;
  closeDate: string;
  draft: ReturnType<typeof useDraft>;
  badDate: string | null;
  sums: DraftTotals;
  ledgers: LedgerNode[];
}) {
  const { detail, draft, ledgers } = props;
  return (
    <>
      <p className="mb-correction__original">
        {`Fixes “${detail.entry.description}”, dated ${formatDate(detail.entry.date, "long")}.`}
      </p>
      <DateField
        label="Add the fix on"
        value={draft.date}
        min={nextDay(props.closeDate)}
        problem={props.badDate}
        onChange={draft.setDate}
      />
      <CorrectionPlainRows
        lines={draft.lines}
        edited={draft.edited}
        ledgers={ledgers}
        onPick={draft.pick}
        onReset={draft.reset}
      />
      <NoteField value={draft.note} onChange={draft.setNote} />
      <CorrectionEditor
        lines={draft.lines}
        sums={props.sums}
        ledgers={ledgers}
        onChange={draft.edit}
        onClosed={draft.viewClosed}
      />
    </>
  );
}

/**
 * Spec A7: the locked entry's month stays locked ("January", or "November 2025" in another year than the fix); the
 * fix is added on the chosen date, once it is a valid one.
 */
function describe(entryDate: string, closeDate: string, date: string | null): string {
  const on = date === null ? `on a day after ${formatDate(closeDate, "long")}` : `on ${formatDate(date, "long")}`;
  const month = monthName(entryDate, date ?? nextDay(closeDate));
  return `${month} stays locked. The fix is added ${on}, marked as a fix for your CPA.`;
}

function NoteField({ value, onChange }: { value: string; onChange: (note: string) => void }) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        Note
      </label>
      <textarea
        id={id}
        className="mb-input mb-correction__note"
        required
        rows={2}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Saves the fix, then re-checks the tasks; a failed re-check after a successful save only toasts. */
function useSubmitCorrection(entryId: string, onClose: () => void) {
  const post = usePostCorrection();
  const refresh = useRefreshTasks();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const run = async (input: { date: string; lines: EntryLineInput[]; note: string }) => {
    setError(null);
    setPending(true);
    try {
      await post.mutateAsync({ correctsEntryId: entryId, ...input });
    } catch (e) {
      setPending(false);
      setError(`Could not add the fix: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    toast.show("Fix added", { tone: "success" });
    try {
      await refresh.mutateAsync(undefined);
    } catch (e) {
      toast.show(`Could not re-check the tasks: ${e instanceof Error ? e.message : String(e)}`, { tone: "error" });
    }
    onClose();
  };
  return { run, pending, error };
}
