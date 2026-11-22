import { type FormEvent, useId, useState } from "react";
import { useLedgers, useManualEntry } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { EntryDetail, LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useToast } from "../../components/Toast";
import { formatCents } from "../../format/money";
import {
  blankLine,
  checkDraft,
  type DraftLine,
  draftFromEntry,
  type EntryDraft,
  newDraft,
  toLines,
} from "./entryDraft";

const NO_LEDGERS: LedgerNode[] = [];

export interface JournalEntryFormProps {
  /** The manual entry to edit; omitted for a new entry. */
  entry?: EntryDetail;
  /** A new entry's date. */
  defaultDate: string;
  onSaved: () => void;
  onCancel: () => void;
}

/**
 * A manual journal entry: date, description and ledger / debit / credit / memo lines with running totals.
 * Save is enabled only with at least two complete lines, a 0.00 difference and a date after the close.
 */
export function JournalEntryForm({ entry, defaultDate, onSaved, onCancel }: JournalEntryFormProps) {
  const closeDate = useCompany().company?.closeDate ?? null;
  const [draft, setDraft] = useState<EntryDraft>(() => (entry ? draftFromEntry(entry) : newDraft(defaultDate)));
  const check = checkDraft(draft, closeDate);
  const submit = useSubmitEntry(entry?.entry.id, onSaved);
  const set = (patch: Partial<EntryDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setLine = (key: string, patch: Partial<DraftLine>) =>
    setDraft((d) => ({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)) }));
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (check.blocker === null && !submit.pending) void submit.run(draft);
  };
  return (
    <form className="mb-entry-form" onSubmit={onSubmit} noValidate>
      <EntryHeaderFields draft={draft} set={set} />
      <LineTable
        lines={draft.lines}
        setLine={setLine}
        onRemove={(key) => set({ lines: draft.lines.filter((l) => l.key !== key) })}
      />
      <div className="mb-entry-form__add">
        <Button size="sm" onClick={() => set({ lines: [...draft.lines, blankLine()] })}>
          Add line
        </Button>
      </div>
      <Totals debit={check.debit} credit={check.credit} difference={check.difference} />
      {check.blocker ? <p className="mb-correction__hint">{check.blocker}</p> : null}
      {submit.error ? (
        <p role="alert" className="mb-report__error">
          {submit.error}
        </p>
      ) : null}
      <div className="mb-form-actions">
        <Button onClick={onCancel}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={check.blocker !== null || submit.pending}>
          {submit.pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
}

function useSubmitEntry(entryId: string | undefined, onSaved: () => void) {
  const save = useManualEntry();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const run = async (draft: EntryDraft) => {
    setError(null);
    const input = { date: draft.date, description: draft.description.trim(), lines: toLines(draft) };
    try {
      await save.mutateAsync({ id: entryId, input });
    } catch (e) {
      setError(`Could not save the entry: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    toast.show(entryId ? "Journal entry saved" : "Journal entry posted", { tone: "success" });
    onSaved();
  };
  return { run, error, pending: save.isPending };
}

function EntryHeaderFields({ draft, set }: { draft: EntryDraft; set: (patch: Partial<EntryDraft>) => void }) {
  const dateId = useId();
  const descriptionId = useId();
  return (
    <div className="mb-entry-form__head">
      <div className="mb-field">
        <label htmlFor={dateId} className="mb-field__label">
          Date
        </label>
        <input
          id={dateId}
          className="mb-input"
          type="date"
          value={draft.date}
          onChange={(e) => set({ date: e.target.value })}
        />
      </div>
      <div className="mb-field mb-entry-form__description">
        <label htmlFor={descriptionId} className="mb-field__label">
          Description
        </label>
        <input
          id={descriptionId}
          className="mb-input"
          value={draft.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </div>
    </div>
  );
}

interface LineTableProps {
  lines: DraftLine[];
  setLine: (key: string, patch: Partial<DraftLine>) => void;
  onRemove: (key: string) => void;
}

function LineTable({ lines, setLine, onRemove }: LineTableProps) {
  const ledgers = useLedgers().data ?? NO_LEDGERS;
  return (
    <table className="mb-entry-lines">
      <caption className="mb-sr-only">Lines</caption>
      <thead>
        <tr>
          <th scope="col">Ledger account</th>
          <th scope="col" className="mb-num">
            Debit
          </th>
          <th scope="col" className="mb-num">
            Credit
          </th>
          <th scope="col">Memo</th>
          <th scope="col">
            <span className="mb-sr-only">Remove</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          <LineRow key={l.key} line={l} n={i + 1} ledgers={ledgers} setLine={setLine} onRemove={onRemove} />
        ))}
      </tbody>
    </table>
  );
}

interface LineRowProps {
  line: DraftLine;
  n: number;
  ledgers: LedgerNode[];
  setLine: (key: string, patch: Partial<DraftLine>) => void;
  onRemove: (key: string) => void;
}

/** Typing on one side clears the other: a line is either a debit or a credit. */
function LineRow({ line, n, ledgers, setLine, onRemove }: LineRowProps) {
  const set = (patch: Partial<DraftLine>) => setLine(line.key, patch);
  return (
    <tr>
      <td>
        <LedgerPicker
          label={`Line ${n} ledger account`}
          hideLabel
          ledgers={ledgers}
          value={line.ledgerId}
          selectedLabel={line.ledgerLabel}
          onChange={(ledgerId) => set({ ledgerId, ledgerLabel: undefined })}
          placeholder="Choose an account"
        />
      </td>
      <td className="mb-num">
        <AmountInput label={`Line ${n} debit`} value={line.debit} onChange={(debit) => set({ debit, credit: "" })} />
      </td>
      <td className="mb-num">
        <AmountInput label={`Line ${n} credit`} value={line.credit} onChange={(credit) => set({ credit, debit: "" })} />
      </td>
      <td>
        <input
          className="mb-input"
          aria-label={`Line ${n} memo`}
          value={line.memo}
          onChange={(e) => set({ memo: e.target.value })}
        />
      </td>
      <td>
        <Button size="sm" variant="ghost" aria-label={`Remove line ${n}`} onClick={() => onRemove(line.key)}>
          Remove
        </Button>
      </td>
    </tr>
  );
}

function AmountInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <input
      className="mb-input mb-num mb-entry-lines__amount"
      inputMode="decimal"
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function Totals({ debit, credit, difference }: { debit: bigint; credit: bigint; difference: bigint }) {
  return (
    <div className="mb-correction__balance">
      <span className="mb-num">{`Debits ${formatCents(debit)} · Credits ${formatCents(credit)}`}</span>
      <span
        className="mb-correction__status mb-num"
        aria-live="polite"
        data-balanced={difference === 0n && debit > 0n ? "" : undefined}
      >
        {`Difference ${formatCents(difference)}`}
      </span>
    </div>
  );
}
