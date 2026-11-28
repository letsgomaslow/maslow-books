import { useEffect, useId, useRef, useState } from "react";
import { useRecategorize, useRestoreCategorization } from "../../api/hooks";
import type { EntryDetail, LedgerNode, SplitInput } from "../../api/types";
import { Button } from "../../components/Button";
import { Icon } from "../../components/icons";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useFailureToast, useSavedUndoToast } from "../../components/Toast";
import { todayIso } from "../../format/date";
import { formatCents, parseDecimalCents, sumCents, toBigCents } from "../../format/money";
import { monthName } from "../home/needsYouText";

interface SplitRow {
  key: number;
  ledgerId: string | null;
  /** `code name` from the entry line: what the picker shows if that ledger is archived (not offered). */
  label: string;
  /** Dollars as typed, shown positive for the transaction's own direction. */
  amount: string;
  memo: string;
}

export interface SplitEditorProps {
  detail: EntryDetail;
  ledgers: LedgerNode[];
  /** Reports unsaved edits (true while dirty; false again on save, reset or unmount). */
  onDirtyChange?: (dirty: boolean) => void;
  /** The splits were saved (with the entry's id and the splits as sent). */
  onSaved?: (entryId: string, splits: SplitInput[]) => void;
}

/**
 * The bank entry's category lines as editable splits (ledger, amount, memo). Amounts are shown positive;
 * on save they get the stored sign so that Σ splits = −Σ bank lines (debit-positive). Save is enabled only
 * when the remainder is exactly 0, computed in bigint. Remount it (`key`) per entry; new lines from the
 * server replace the rows only while there are no unsaved edits.
 */
export function SplitEditor({ detail, ledgers, onDirtyChange, onSaved }: SplitEditorProps) {
  const id = useId();
  const failed = useFailureToast();
  const recategorize = useRecategorize();
  const restore = useRestoreCategorization();
  const savedUndo = useSavedUndoToast();
  const split = useSplitRows(detail);
  useReportDirty(split.dirty, onDirtyChange);
  const { rows, amounts, remaining } = split;
  const canSave = split.dirty && split.complete && remaining === 0n && !recategorize.isPending;
  const save = () => {
    split.adoptNextLines();
    const splits = split.toSplits();
    recategorize.mutateAsync({ entryId: detail.entry.id, splits }).then(
      ({ prior }) => {
        onSaved?.(detail.entry.id, splits);
        savedUndo(() => restore.mutateAsync(prior));
      },
      (e: Error) => {
        split.keepLines();
        failed("save", e, { month: monthName(detail.entry.date, todayIso()), correctEntryId: detail.entry.id });
      },
    );
  };
  return (
    <fieldset className="mb-splits">
      <legend className="mb-splits__legend">Splits</legend>
      <div className="mb-splits__head" aria-hidden="true">
        <span>Category</span>
        <span className="mb-num">Amount</span>
        <span>Memo</span>
      </div>
      {rows.map((row, i) => (
        <SplitLine
          key={row.key}
          id={`${id}-${row.key}`}
          n={i + 1}
          row={row}
          invalid={row.amount.trim() !== "" && amounts[i] === null}
          ledgers={ledgers}
          onChange={(patch) => split.change(row.key, patch)}
          onRemove={rows.length > 1 ? () => split.remove(row.key) : undefined}
        />
      ))}
      <SplitFooter
        remaining={remaining}
        dirty={split.dirty}
        canSave={canSave}
        onAdd={split.add}
        onReset={split.reset}
        onSave={save}
      />
    </fieldset>
  );
}

interface SplitFooterProps {
  remaining: bigint;
  dirty: boolean;
  canSave: boolean;
  onAdd: () => void;
  onReset: () => void;
  onSave: () => void;
}

function SplitFooter({ remaining, dirty, canSave, onAdd, onReset, onSave }: SplitFooterProps) {
  return (
    <>
      <div className="mb-splits__foot">
        <Button size="sm" variant="ghost" onClick={onAdd}>
          Add split
        </Button>
        <span className="mb-splits__remaining mb-num" data-balanced={remaining === 0n || undefined} aria-live="polite">
          {`Remaining ${formatCents(remaining)}`}
        </span>
      </div>
      <div className="mb-splits__actions">
        {dirty ? (
          <Button size="sm" onClick={onReset}>
            Discard
          </Button>
        ) : null}
        <Button size="sm" variant="primary" disabled={!canSave} onClick={onSave}>
          Save splits
        </Button>
      </div>
    </>
  );
}

function useReportDirty(dirty: boolean, onDirtyChange: ((dirty: boolean) => void) | undefined) {
  const report = useRef(onDirtyChange);
  useEffect(() => {
    report.current = onDirtyChange;
  });
  useEffect(() => report.current?.(dirty), [dirty]);
  useEffect(() => () => report.current?.(false), []);
}

const linesSignature = (detail: EntryDetail): string =>
  detail.lines.map((l) => `${l.id}:${l.ledgerId}:${l.amountCents}:${l.memo ?? ""}`).join("|");

/** The editable rows and their bigint math: parsed amounts, the remainder, and the stored-sign splits. */
function useSplitRows(detail: EntryDetail) {
  const bankTotal = sumCents(detail.lines.filter((l) => l.bankTransactionId !== null).map((l) => l.amountCents));
  // Money out (bank line negative) shows its splits as positive debits; money in flips them.
  const sign = bankTotal < 0n ? 1n : -1n;
  const linesKey = linesSignature(detail);
  const [base, setBase] = useState(() => ({ linesKey, rows: initialRows(detail, sign) }));
  const [rows, setRows] = useState(base.rows);
  const nextKey = useRef(base.rows.length);
  // Set while a save is in flight: the lines it produces replace the (saved) rows.
  const adopt = useRef(false);
  const dirty = JSON.stringify(rows) !== JSON.stringify(base.rows);
  if (base.linesKey !== linesKey && (!dirty || adopt.current)) {
    // New lines from the server: take them, unless that would silently drop unsaved edits.
    const fresh = initialRows(detail, sign);
    adopt.current = false;
    nextKey.current = Math.max(nextKey.current, fresh.length);
    setBase({ linesKey, rows: fresh });
    setRows(fresh);
  }
  const amounts = rows.map((r) => parseDecimalCents(r.amount));
  const remaining = -bankTotal * sign - amounts.reduce<bigint>((sum, a) => sum + (a ?? 0n), 0n);
  return {
    rows,
    amounts,
    remaining,
    dirty,
    complete: rows.length > 0 && rows.every((r, i) => r.ledgerId !== null && amounts[i] !== null),
    change: (key: number, patch: Partial<SplitRow>) =>
      setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r))),
    remove: (key: number) => setRows((all) => all.filter((r) => r.key !== key)),
    reset: () => setRows(base.rows),
    add: () => {
      const key = nextKey.current++;
      const amount = remaining > 0n ? formatCents(remaining) : "";
      setRows((all) => [...all, { key, ledgerId: null, label: "", amount, memo: "" }]);
    },
    adoptNextLines: () => {
      adopt.current = true;
    },
    keepLines: () => {
      adopt.current = false;
    },
    toSplits: (): SplitInput[] =>
      rows.map((r, i) => ({
        ledgerId: r.ledgerId ?? "",
        amountCents: ((amounts[i] ?? 0n) * sign).toString(),
        ...(r.memo.trim() ? { memo: r.memo.trim() } : {}),
      })),
  };
}

function initialRows(detail: EntryDetail, sign: bigint): SplitRow[] {
  return detail.lines
    .filter((l) => l.bankTransactionId === null)
    .map((l, i) => ({
      key: i,
      ledgerId: l.ledgerId,
      label: l.ledgerName,
      amount: formatCents(toBigCents(l.amountCents) * sign),
      memo: l.memo ?? "",
    }));
}

interface SplitLineProps {
  id: string;
  n: number;
  row: SplitRow;
  invalid: boolean;
  ledgers: LedgerNode[];
  onChange: (patch: Partial<SplitRow>) => void;
  onRemove?: () => void;
}

function SplitLine({ id, n, row, invalid, ledgers, onChange, onRemove }: SplitLineProps) {
  return (
    <div className="mb-splits__row">
      <LedgerPicker
        label={`Category, split ${n}`}
        hideLabel
        ledgers={ledgers}
        selectedLabel={row.label}
        value={row.ledgerId}
        onChange={(ledgerId) => onChange({ ledgerId })}
        placeholder="Choose a category"
      />
      <label htmlFor={`${id}-amount`} className="mb-sr-only">{`Amount, split ${n}`}</label>
      <input
        id={`${id}-amount`}
        className="mb-input mb-num"
        inputMode="decimal"
        value={row.amount}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange({ amount: e.target.value })}
      />
      <label htmlFor={`${id}-memo`} className="mb-sr-only">{`Memo, split ${n}`}</label>
      <input
        id={`${id}-memo`}
        className="mb-input"
        value={row.memo}
        placeholder="Memo"
        onChange={(e) => onChange({ memo: e.target.value })}
      />
      {onRemove ? (
        <button type="button" className="mb-icon-button" aria-label={`Remove split ${n}`} onClick={onRemove}>
          <Icon name="close" size={14} />
        </button>
      ) : (
        <span aria-hidden="true" />
      )}
    </div>
  );
}
