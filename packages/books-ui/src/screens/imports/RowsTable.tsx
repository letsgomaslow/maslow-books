import { type FormEvent, useState } from "react";
import { useAddImportRow, useEditImportRow } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { BatchReview, ImportReviewRow, ImportRowPatch, LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { DataGrid, type GridColumn } from "../../components/DataGrid";
import { DateField } from "../../components/DateField";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LedgerPicker } from "../../components/LedgerPicker";
import { useNarrow } from "../../components/shell/useNarrow";
import { formatDate, isIsoDate } from "../../format/date";
import { formatCents, parseDecimalCents } from "../../format/money";
import { TextField } from "../chart/fields";

/** "Too old to add (books locked through Dec 31, 2025)": what a row dated in a locked month is called (spec §5.3). */
export function tooOldToAdd(closeDate: string | null | undefined): string {
  return closeDate
    ? `Too old to add (books locked through ${formatDate(closeDate, "long")})`
    : "Too old to add (books are locked)";
}

/** The row's status in words (never colour alone). */
export function rowStatus(r: ImportReviewRow, closeDate: string | null | undefined): string {
  if (r.excluded) return "Excluded";
  if (r.status === "held") return tooOldToAdd(closeDate);
  if (r.transfer) return `Transfer ↔ ${r.transfer.counterpart.accountName}`;
  if (r.status === "duplicate") return r.decision === "post" ? "Duplicate — adding" : "Duplicate — skipped";
  if (r.status === "probableDuplicate") return "Possible duplicate";
  if (r.decision === "skip") return "Skipped";
  return r.added ? "New (added by you)" : "New";
}

const SOURCE_TEXT = { rule: "Rule", user: "You", transfer: "Transfer", ai: "AI" } as const;

function categoryText(r: ImportReviewRow): string {
  const { ledgerName, source } = r.category;
  if (!ledgerName) return r.transfer ? "Transfer" : "Uncategorized";
  return source ? `${ledgerName} (${SOURCE_TEXT[source]})` : ledgerName;
}

interface Draft {
  date: string;
  description: string;
  amount: string;
  ledgerId: string | null;
}

const draftOf = (r: ImportReviewRow | null): Draft => ({
  date: r?.date ?? "",
  description: r?.description ?? "",
  amount: r ? formatCents(r.amountCents) : "",
  ledgerId: r?.category.ledgerId ?? null,
});

/** Only what changed; null when the draft can't be saved (with why). */
function patchOf(row: ImportReviewRow | null, d: Draft): { patch: ImportRowPatch } | { problem: string } {
  const cents = parseDecimalCents(d.amount);
  if (!isIsoDate(d.date)) return { problem: "Choose the date" };
  if (d.description.trim() === "") return { problem: "Enter a description" };
  if (cents === null) return { problem: "Enter the amount, e.g. -12.50 for money out" };
  const patch: ImportRowPatch = {};
  if (d.date !== row?.date) patch.date = d.date;
  if (d.description.trim() !== row?.description) patch.description = d.description.trim();
  if (cents.toString() !== row?.amountCents) patch.amountCents = cents.toString();
  if (row && d.ledgerId !== row.category.ledgerId) patch.ledgerId = d.ledgerId;
  return { patch };
}

/** Edit a row (date, description, amount, category), or add one the file missed (`row` null). */
function RowDialog(props: {
  batchId: string;
  row: ImportReviewRow | null;
  ledgers: LedgerNode[];
  onClose: () => void;
}) {
  const { batchId, row } = props;
  const edit = useEditImportRow();
  const add = useAddImportRow();
  const [d, setD] = useState<Draft>(() => draftOf(row));
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const result = patchOf(row, d);
    if ("problem" in result) return setProblem(result.problem);
    const { patch } = result;
    const input = { date: d.date, description: d.description.trim(), amountCents: patch.amountCents ?? "0" };
    const done = row
      ? await edit.mutateAsync({ batchId, rowId: row.id, patch }).then(
          () => true,
          () => false,
        )
      : await add.mutateAsync({ batchId, input }).then(
          () => true,
          () => false,
        );
    if (done) props.onClose();
  };
  const error = edit.error ?? add.error;
  return (
    <Dialog open onClose={props.onClose} title={row ? "Edit row" : "Add a row"} size="md">
      <form onSubmit={(e) => void save(e)} className="mb-import__row-form">
        <DateField label="Date" value={d.date} onChange={(date) => set({ date })} />
        <TextField
          label="Description"
          value={d.description}
          disabled={false}
          onChange={(description) => set({ description })}
        />
        <TextField
          label="Amount"
          value={d.amount}
          disabled={false}
          hint="Money in to the account is positive; money out is negative"
          problem={problem}
          onChange={(amount) => set({ amount })}
        />
        {row ? (
          <LedgerPicker
            label="Category"
            ledgers={props.ledgers}
            value={d.ledgerId}
            onChange={(ledgerId) => set({ ledgerId })}
          />
        ) : null}
        <ErrorAlert message={error ? `Could not save the row: ${error.message}` : null} />
        <div className="mb-settings__actions">
          <Button onClick={props.onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={edit.isPending || add.isPending}>
            Save row
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RowActions(props: { row: ImportReviewRow; batchId: string; onEdit: () => void }) {
  const edit = useEditImportRow();
  const { row, batchId } = props;
  if (row.status === "held") return <span className="mb-muted">See below</span>;
  const patch = (p: ImportRowPatch) => edit.mutate({ batchId, rowId: row.id, patch: p });
  const skip = row.decision !== "skip";
  return (
    <span className="mb-import__row-actions">
      <Button size="sm" variant="ghost" aria-label={`Edit: ${row.description}`} onClick={props.onEdit}>
        Edit
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`${row.excluded ? "Include" : "Exclude"}: ${row.description}`}
        onClick={() => patch({ excluded: !row.excluded })}
      >
        {row.excluded ? "Include" : "Exclude"}
      </Button>
      {row.excluded ? null : (
        <Button
          size="sm"
          variant="ghost"
          aria-label={`${skip ? "Skip" : "Add"}: ${row.description}`}
          onClick={() => patch({ decision: skip ? "skip" : "post" })}
        >
          {skip ? "Skip" : "Add"}
        </Button>
      )}
    </span>
  );
}

/** A phone's row: two lines (DataGrid's default, the second may wrap), and with the row's actions, a 44px line more. */
const PHONE_ROW = 84;
// 10px top, a 23px first line, two 18px second lines, then 4px and the 44px actions: 119px, plus 9px under them.
const PHONE_ROW_WITH_ACTIONS = 128;
/** On a phone the rows' own scroller stays under half the screen, so the page around it is always in reach. */
const PHONE_GRID_MAX = 360;

/** The statement's rows: date, description, amount, status in words, category, and row actions. */
export function RowsTable({
  review,
  ledgers,
  editable,
}: {
  review: BatchReview;
  ledgers: LedgerNode[];
  editable: boolean;
}) {
  const closeDate = useCompany().company?.closeDate;
  const [editing, setEditing] = useState<ImportReviewRow | "new" | null>(null);
  const batchId = review.batch.id;
  const narrow = useNarrow();
  // On a phone (spec §6.3) each row is the description and amount, then date · status · category, then its actions.
  const columns: GridColumn<ImportReviewRow>[] = [
    { id: "date", header: "Date", cell: (r) => formatDate(r.date, "grid"), width: 110, narrow: "secondary" },
    {
      id: "description",
      header: "Description",
      cell: (r) => r.description,
      width: "minmax(200px, 2fr)",
      narrow: "primary",
    },
    {
      id: "amount",
      header: "Amount",
      cell: (r) => formatCents(r.amountCents),
      align: "end",
      width: 120,
      narrowWidth: 104,
    },
    {
      id: "status",
      header: "Status",
      cell: (r) => rowStatus(r, closeDate),
      width: "minmax(160px, 1fr)",
      narrow: "secondary",
    },
    { id: "category", header: "Category", cell: categoryText, width: "minmax(160px, 1fr)", narrow: "secondary" },
  ];
  if (editable) {
    const actions = (r: ImportReviewRow) => <RowActions row={r} batchId={batchId} onEdit={() => setEditing(r)} />;
    columns.push({ id: "actions", header: "Actions", cell: actions, width: 220, narrow: "below" });
  }
  const rowHeight = narrow ? (editable ? PHONE_ROW_WITH_ACTIONS : PHONE_ROW) : 40;
  return (
    <section className="mb-import__panel" aria-label="Rows">
      <DataGrid
        ariaLabel="Statement rows"
        rows={review.rows}
        columns={columns}
        getRowId={(r) => r.id}
        height={Math.min(narrow ? PHONE_GRID_MAX : 480, 44 + review.rows.length * rowHeight)}
        narrowRowHeight={editable ? PHONE_ROW_WITH_ACTIONS : PHONE_ROW}
        onActivate={editable ? (r) => r.status !== "held" && setEditing(r) : undefined}
        empty={<p className="mb-muted">No rows were read from this file.</p>}
      />
      {editable && review.parse.ok ? (
        <Button size="sm" onClick={() => setEditing("new")}>
          Add a row the file missed
        </Button>
      ) : null}
      {editing ? (
        <RowDialog
          batchId={batchId}
          row={editing === "new" ? null : editing}
          ledgers={ledgers}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}
