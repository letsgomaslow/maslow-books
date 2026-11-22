import { useMemo } from "react";
import { Link } from "react-router";
import { useLineEntries } from "../../api/hooks";
import type { CentsString, IsoDate, LineRow } from "../../api/types";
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

/** The API's largest page: a drawer shows up to this many lines and links to the general ledger for more. */
const DRILL_LIMIT = 500;

interface DrillLine {
  line: LineRow;
  running: CentsString | null;
}

/**
 * Running balance in the cell's own terms, so the last line ends at the cell: a balance as the API gives
 * it (from books start, opening included); activity net of the opening balance; cash inflow-positive.
 */
export function drillRunning(lines: LineRow[], mode: DrillMode, opening: CentsString | null): (CentsString | null)[] {
  if (mode === "cash") {
    let acc = 0n;
    return lines.map((l) => {
      acc += toBigCents(l.creditCents) - toBigCents(l.debitCents);
      return acc.toString();
    });
  }
  const base = mode === "activity" ? toBigCents(opening ?? "0") : 0n;
  return lines.map((l) =>
    l.runningBalanceCents === null ? null : (toBigCents(l.runningBalanceCents) - base).toString(),
  );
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

/**
 * The lines behind one report cell, in a side panel (focus trapped, Esc closes, focus returns to the
 * cell). A line opens its entry: bank-linked ones on Transactions, others on Journal entries.
 */
export function DrillDrawer({ target, booksStartDate, onClose }: DrillDrawerProps) {
  const range = target ? drillRange(target.mode, target.column, booksStartDate) : null;
  const query = useLineEntries(
    target && range ? { ...range, ledgerId: target.row.ledgerId, includeDescendants: true, limit: DRILL_LIMIT } : null,
  );
  const openEntry = useOpenEntry();
  // Another cell's lines (kept as placeholder while these load) must never show under this cell.
  const data = query.isPlaceholderData ? undefined : query.data;
  const lines = useMemo(() => {
    if (!data || !target) return [];
    const running = drillRunning(data.rows, target.mode, data.openingBalanceCents);
    return data.rows.map((line, i) => ({ line, running: running[i] ?? null }));
  }, [data, target]);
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
            empty={
              query.error
                ? `Could not load lines: ${query.error.message}`
                : !data
                  ? "Loading lines…"
                  : "No lines in this period"
            }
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

/** Says when the list is cut off, or when its running balance does not end at the report amount. */
function DrillNotes({ target, range, lines, total }: NotesProps) {
  if (total > lines.length) {
    const params = new URLSearchParams({ from: range.from, to: range.to, ledger: target.row.ledgerId ?? "" });
    return (
      <p className="mb-drill__note">
        {`Showing the first ${lines.length} of ${total} lines. `}
        <Link to={`/reports/general-ledger?${params.toString()}`}>Open in General ledger</Link>
      </p>
    );
  }
  const end = lines.at(-1)?.running ?? null;
  if (end === null || toBigCents(end) === toBigCents(target.value)) return null;
  return (
    <p className="mb-drill__note" role="status">
      {`The lines total ${formatCents(end)}, not ${formatCents(target.value)}.`}
      {target.mode === "cash" ? " Some of these lines are in entries that do not move cash." : null}
    </p>
  );
}
