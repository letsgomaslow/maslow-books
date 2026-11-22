import { useId, useState } from "react";
import { useEntry, useLedgers, usePostCorrection, useRefreshTasks } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { EntryDetail, EntryLineInput, LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useToast } from "../../components/Toast";
import { formatDate, isIsoDate, nextDay } from "../../format/date";
import { formatCents, parseDecimalCents, toBigCents } from "../../format/money";

const TITLE = "Post correcting entry";
const NO_LEDGERS: LedgerNode[] = [];

export interface CorrectionDialogProps {
  /** The locked (closed-period) entry to correct. */
  entryId: string;
  onClose: () => void;
}

type Side = "debit" | "credit";

/** One line of the correcting entry, amounts as typed (positive decimals on `side`). */
interface DraftLine {
  key: string;
  side: Side;
  ledgerId: string | null;
  /** The reversed line's ledger, fixed (`21000 Credit Cards Payable`); null for a line whose ledger is chosen. */
  fixedLabel: string | null;
  /** The original line's ledger name, used to label this line's controls. */
  forName: string;
  amount: string;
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

/** Exact bigint totals; `valid` only when every amount is a positive decimal. */
function totals(lines: DraftLine[]) {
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

/** The editable lines, set once from the entry when it loads, the note and the date (the first open day). */
function useDraft(detail: EntryDetail | undefined, firstOpenDay: string | null) {
  const [lines, setLines] = useState<DraftLine[] | null>(null);
  const [note, setNote] = useState("");
  const [date, setDate] = useState(firstOpenDay ?? "");
  // Initialise from the loaded entry during render (React's "adjust state on prop change" pattern).
  if (detail && lines === null) setLines(draftLines(detail));
  const update = (key: string, patch: Partial<DraftLine>) =>
    setLines((all) => (all ?? []).map((l) => (l.key === key ? { ...l, ...patch } : l)));
  return { lines: lines ?? [], note, setNote, update, date, setDate };
}

/** Why the chosen date can't be posted (the server checks it too); null when it can. */
function dateProblem(date: string, closeDate: string): string | null {
  if (!isIsoDate(date)) return "Choose a date for the correcting entry.";
  if (date <= closeDate) return `Choose a date after ${formatDate(closeDate, "long")}, the close date.`;
  return null;
}

/** Why Post is still disabled, besides the amounts (the balance line says those); null when nothing is missing. */
function missingInputs(lines: DraftLine[], note: string): string | null {
  const noLedger = lines.some((l) => l.ledgerId === null);
  const noNote = note.trim() === "";
  if (noLedger && noNote) return "Choose the correct ledger and add a note to post.";
  if (noLedger) return "Choose the correct ledger to post.";
  if (noNote) return "Add a note to post.";
  return null;
}

function notCorrectableMessage(entry: ReturnType<typeof useEntry>, locked: boolean, closeDate: string | null) {
  if (entry.error) return `Could not load the entry: ${entry.error.message}`;
  if (!entry.data) return "Loading entry…";
  if (!locked || !closeDate)
    return "This entry is in an open period: edit it directly instead of posting a correction.";
  return "This entry has no category lines to correct.";
}

/**
 * Corrects a closed-period entry without touching it: a new entry dated the first open day reverses the
 * original's non-bank lines to the ledgers the user picks. The server resolves the entry's open tasks in the
 * same transaction; the dialog then re-checks, since the correction moves balances other tasks report.
 * Mount it keyed by `entryId`: the draft is initialised once from the entry.
 */
export function CorrectionDialog({ entryId, onClose }: CorrectionDialogProps) {
  const closeDate = useCompany().company?.closeDate ?? null;
  const entry = useEntry(entryId);
  const detail = entry.data?.entry.id === entryId ? entry.data : undefined;
  const draft = useDraft(detail, closeDate ? nextDay(closeDate) : null);
  const submit = useSubmitCorrection(entryId, onClose);
  const locked = detail?.entry.locked === true;
  if (!detail || !closeDate || !locked || draft.lines.length === 0) {
    const message = notCorrectableMessage(entry, locked, closeDate);
    return (
      <Dialog open onClose={onClose} title={TITLE} footer={<Button onClick={onClose}>Close</Button>} size="lg">
        <p role={entry.error ? "alert" : undefined}>{message}</p>
      </Dialog>
    );
  }
  const { date } = draft;
  const badDate = dateProblem(date, closeDate);
  const sums = totals(draft.lines);
  const missing = missingInputs(draft.lines, draft.note);
  const ready = sums.valid && sums.debit === sums.credit && missing === null && badDate === null;
  const post = () => submit.run({ date, lines: toInput(draft.lines), note: draft.note.trim() });
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!ready || submit.pending} onClick={post}>
        {submit.pending ? "Posting…" : "Post"}
      </Button>
    </>
  );
  const description = describe(closeDate, badDate === null ? date : null);
  return (
    <Dialog open onClose={onClose} title={TITLE} description={description} footer={footer} size="lg">
      <p className="mb-correction__original">
        {`Corrects “${detail.entry.description}”, dated ${formatDate(detail.entry.date, "long")}.`}
      </p>
      <DateField
        label="Correction date"
        value={date}
        min={nextDay(closeDate)}
        problem={badDate}
        onChange={draft.setDate}
      />
      <CorrectionLines lines={draft.lines} onChange={draft.update} />
      <Balance debit={sums.debit} credit={sums.credit} valid={sums.valid} />
      <NoteField value={draft.note} onChange={draft.setNote} />
      {missing ? <p className="mb-correction__hint">{missing}</p> : null}
      {submit.error ? (
        <p role="alert" className="mb-report__error">
          {submit.error}
        </p>
      ) : null}
    </Dialog>
  );
}

/** The dialog's description, with the chosen date once it is a valid one. */
function describe(closeDate: string, date: string | null): string {
  const dated = date === null ? "dated after the close date" : `dated ${formatDate(date, "long")}`;
  return `Your ${closeDate.slice(0, 4)} books stay unchanged; this entry is ${dated} and flagged for your accountant.`;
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

function CorrectionLines(props: { lines: DraftLine[]; onChange: (key: string, patch: Partial<DraftLine>) => void }) {
  const ledgers = useLedgers().data ?? NO_LEDGERS;
  return (
    <table className="mb-correction">
      <thead>
        <tr>
          <th scope="col">Ledger account</th>
          <th scope="col" className="mb-num">
            Debit
          </th>
          <th scope="col" className="mb-num">
            Credit
          </th>
        </tr>
      </thead>
      <tbody>
        {props.lines.map((l) => (
          <tr key={l.key}>
            <td>
              {l.fixedLabel ?? (
                <LedgerPicker
                  label={`Correct ledger for ${l.forName}`}
                  hideLabel
                  ledgers={ledgers}
                  value={l.ledgerId}
                  onChange={(ledgerId) => props.onChange(l.key, { ledgerId })}
                  placeholder="Choose the correct ledger"
                />
              )}
            </td>
            {(["debit", "credit"] as const).map((side) => (
              <td key={side} className="mb-num">
                {l.side === side ? (
                  <AmountInput line={l} onChange={(amount) => props.onChange(l.key, { amount })} />
                ) : null}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AmountInput({ line, onChange }: { line: DraftLine; onChange: (amount: string) => void }) {
  const cents = parseDecimalCents(line.amount);
  const side = line.side === "debit" ? "Debit" : "Credit";
  const target = line.fixedLabel === null ? `correct ledger for ${line.forName}` : line.forName;
  return (
    <input
      className="mb-input mb-num mb-correction__amount"
      inputMode="decimal"
      aria-label={`${side} to ${target}`}
      aria-invalid={cents === null || cents <= 0n ? true : undefined}
      value={line.amount}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function Balance({ debit, credit, valid }: { debit: bigint; credit: bigint; valid: boolean }) {
  const status = !valid
    ? "Enter a positive amount on every line"
    : debit === credit
      ? "Balanced"
      : `Out of balance by ${formatCents(abs(debit - credit))}`;
  return (
    <div className="mb-correction__balance">
      <span className="mb-num">{`Debits ${formatCents(debit)} · Credits ${formatCents(credit)}`}</span>
      <span
        className="mb-correction__status"
        aria-live="polite"
        data-balanced={valid && debit === credit ? "" : undefined}
      >
        {status}
      </span>
    </div>
  );
}

/** Posts the correction, then re-checks the tasks; a failed re-check after a successful post only toasts. */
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
      setError(`Could not post the correction: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    toast.show("Correcting entry posted", { tone: "success" });
    try {
      await refresh.mutateAsync(undefined);
    } catch (e) {
      toast.show(`Could not re-check the tasks: ${e instanceof Error ? e.message : String(e)}`, { tone: "error" });
    }
    onClose();
  };
  return { run, pending, error };
}
