import { useMemo } from "react";
import { Link } from "react-router";
import { useLedgers, useLineEntries } from "../../api/hooks";
import type { CentsString, IsoDate, LedgerNode, LineFilter, LineRow, NormalSide } from "../../api/types";
import { DataGrid, type GridColumn } from "../../components/DataGrid";
import { SidePanel } from "../../components/SidePanel";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { type DrillMode, drillRange, type ModelColumn, type ModelRow } from "./model";
import { useOpenEntry } from "./useOpenEntry";

/** The cell being drilled into. */
export interface DrillTarget {
  row: ModelRow;
  column: ModelColumn;
  value: CentsString;
  mode: DrillMode;
}

export interface DrillDrawerProps {
  target: DrillTarget | null;
  booksStartDate: IsoDate;
  onClose: () => void;
}

/** The API's largest page. A longer drill shows its latest lines, so the running balance still ends at the cell. */
export const DRILL_LIMIT = 500;

interface DrillLine {
  line: LineRow;
  running: CentsString | null;
}

/**
 * Running balance in the cell's own terms, so the last line ends at the cell. The API's running balance
 * is on the ledger's natural side and includes everything before the first line shown (opening included):
 * a balance uses it as is; activity nets out the opening balance; cash movement is that activity turned
 * inflow-positive (a debit-normal ledger's activity is cash out).
 */
export function drillRunning(
  lines: LineRow[],
  mode: DrillMode,
  opening: CentsString | null,
  normalSide: NormalSide | null,
): (CentsString | null)[] {
  const base = mode === "activity" || mode === "cash" ? toBigCents(opening ?? "0") : 0n;
  const sign = mode !== "cash" ? 1n : normalSide === "debit" ? -1n : normalSide === "credit" ? 1n : null;
  return lines.map((l) =>
    l.runningBalanceCents === null || sign === null
      ? null
      : (sign * (toBigCents(l.runningBalanceCents) - base)).toString(),
  );
}

function normalSideOf(nodes: LedgerNode[], id: string | undefined): NormalSide | null {
  for (const n of nodes) {
    if (n.id === id) return n.normalSide;
    const found = normalSideOf(n.children, id);
    if (found) return found;
  }
  return null;
}

/** The drill's lines: one page, or, past `DRILL_LIMIT`, the latest page (still in date order). */
function useLatestLines(filter: LineFilter | null) {
  const first = useLineEntries(filter);
  const total = first.isPlaceholderData ? undefined : first.data?.total;
  const tailOffset = filter && total !== undefined && total > DRILL_LIMIT ? total - DRILL_LIMIT : null;
  const tail = useLineEntries(filter && tailOffset !== null ? { ...filter, offset: tailOffset } : null);
  const source = tailOffset === null ? first : tail;
  // Another cell's lines (kept as placeholder while these load) must never show under this cell.
  const data = source.isPlaceholderData ? undefined : source.data;
  return { data, error: first.error ?? tail.error };
}

const amount = (cents: CentsString): string => (toBigCents(cents) === 0n ? "" : formatCents(cents));

const COLUMNS: GridColumn<DrillLine>[] = [
  { id: "date", header: "Date", width: 104, cell: (r) => formatDate(r.line.date, "grid") },
  {
    id: "description",
    header: "Description",
    width: "minmax(160px, 2fr)",
    cell: (r) => r.line.description || r.line.memo,
  },
  {
    id: "contra",
    header: "Contra accounts",
    width: "minmax(140px, 1.5fr)",
    cell: (r) => r.line.contraLedgerNames.join(", "),
  },
  { id: "debit", header: "Debit", align: "end", width: 112, cell: (r) => amount(r.line.debitCents) },
  { id: "credit", header: "Credit", align: "end", width: 112, cell: (r) => amount(r.line.creditCents) },
  {
    id: "running",
    header: "Running balance",
    align: "end",
    width: 132,
    cell: (r) => (r.running === null ? "" : formatCents(r.running)),
  },
];

/** Lines of the cell's ledger and its sub-ledgers; a cash movement cell counts only cash-moving entries. */
const drillFilter = (target: DrillTarget, range: { from: IsoDate; to: IsoDate }): LineFilter => ({
  ...range,
  ledgerId: target.row.ledgerId,
  includeDescendants: true,
  ...(target.mode === "cash" ? { cashMovement: true } : {}),
  limit: DRILL_LIMIT,
});

const emptyText = (error: Error | null, loaded: boolean): string =>
  error ? `Could not load lines: ${error.message}` : loaded ? "No lines in this period" : "Loading lines…";

/**
 * The lines behind one report cell, in a side panel (focus trapped, Esc closes, focus returns to the
 * cell). A line opens its entry: bank-linked ones on Transactions, others on Journal entries.
 */
export function DrillDrawer({ target, booksStartDate, onClose }: DrillDrawerProps) {
  const range = target ? drillRange(target.mode, target.column, booksStartDate) : null;
  const query = useLatestLines(target && range ? drillFilter(target, range) : null);
  const normalSide = normalSideOf(useLedgers().data ?? [], target?.row.ledgerId);
  const openEntry = useOpenEntry();
  const data = query.data;
  const lines = useMemo(() => {
    if (!data || !target) return [];
    const running = drillRunning(data.rows, target.mode, data.openingBalanceCents, normalSide);
    return data.rows.map((line, i) => ({ line, running: running[i] ?? null }));
  }, [data, target, normalSide]);
  if (!target || !range) return null;
  return (
    <SidePanel
      open
      onClose={onClose}
      title={target.row.name}
      subtitle={`${target.column.label} · ${formatDate(range.from, "long")} – ${formatDate(range.to, "long")}`}
      width={900}
    >
      <div className="mb-drill">
        <DrillSummary target={target} opening={target.mode.startsWith("balance") ? data?.openingBalanceCents : null} />
        <div className="mb-drill__grid">
          <DataGrid
            ariaLabel="Lines"
            rows={lines}
            columns={COLUMNS}
            getRowId={(r) => r.line.lineId}
            rowCount={data?.total}
            onActivate={(r) => void openEntry(r.line.entryId)}
            rowLabel={(r) => r.line.description}
            empty={emptyText(query.error, data !== undefined)}
          />
        </div>
        <DrillNotes target={target} range={range} lines={lines} total={data?.total ?? 0} />
      </div>
    </SidePanel>
  );
}

function DrillSummary({ target, opening }: { target: DrillTarget; opening: CentsString | null | undefined }) {
  return (
    <dl className="mb-drill__summary">
      <div>
        <dt>Report amount</dt>
        <dd className="mb-num">{formatCents(target.value)}</dd>
      </div>
      {opening && toBigCents(opening) !== 0n ? (
        <div>
          <dt>Opening balance</dt>
          <dd className="mb-num">{formatCents(opening)}</dd>
        </div>
      ) : null}
    </dl>
  );
}

interface NotesProps {
  target: DrillTarget;
  range: { from: IsoDate; to: IsoDate };
  lines: DrillLine[];
  total: number;
}

/**
 * Says when only the latest lines are shown (with a link to the full history). A running balance that
 * does not end at the report amount should not happen; if it does, say so rather than hide it.
 */
function DrillNotes({ target, range, lines, total }: NotesProps) {
  const end = lines.at(-1)?.running ?? null;
  const mismatch = end !== null && toBigCents(end) !== toBigCents(target.value);
  const params = new URLSearchParams({ from: range.from, to: range.to, ledger: target.row.ledgerId ?? "" });
  return (
    <>
      {total > lines.length ? (
        <p className="mb-drill__note">
          {`Showing the latest ${lines.length} of ${total} lines. `}
          <Link to={`/reports/general-ledger?${params.toString()}`}>Open in General ledger</Link>
        </p>
      ) : null}
      {mismatch ? (
        <p className="mb-drill__note" role="status">
          {`The lines end at ${formatCents(end)}, not ${formatCents(target.value)}.`}
        </p>
      ) : null}
    </>
  );
}
