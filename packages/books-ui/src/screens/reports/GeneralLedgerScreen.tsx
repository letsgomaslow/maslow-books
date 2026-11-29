import { type ReactNode, useCallback, useId } from "react";
import { useSearchParams } from "react-router";
import { useLedgers, useLineEntries } from "../../api/hooks";
import type { IsoDate, LedgerNode, LineRow } from "../../api/types";
import { Button } from "../../components/Button";
import { DataGrid, type GridColumn } from "../../components/DataGrid";
import { LedgerPicker } from "../../components/LedgerPicker";
import { PageHeader } from "../../components/shell/PageHeader";
import { ExportXlsxButton } from "../../export/ExportXlsxButton";
import { exportFileName, generalLedgerSheet } from "../../export/sheet";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { useReportRange } from "./range";
import { useOpenEntry } from "./useOpenEntry";

/** Lines per page. */
export const GL_PAGE_SIZE = 100;
const NO_LEDGERS: LedgerNode[] = [];

const amount = (cents: string): string => (toBigCents(cents) === 0n ? "" : formatCents(cents));

const BASE_COLUMNS: GridColumn<LineRow>[] = [
  { id: "date", header: "Date", width: 104, cell: (r) => formatDate(r.date, "grid") },
  {
    id: "ledger",
    header: "Ledger account",
    width: "minmax(220px, 1.5fr)",
    cell: (r) => `${r.ledgerCode} ${r.ledgerName}`,
  },
  { id: "description", header: "Description", width: "minmax(180px, 2fr)", cell: (r) => r.description || r.memo },
  {
    id: "contra",
    header: "Contra accounts",
    width: "minmax(160px, 1.5fr)",
    cell: (r) => r.contraLedgerNames.join(", "),
  },
  { id: "debit", header: "Debit", align: "end", width: 120, cell: (r) => amount(r.debitCents) },
  { id: "credit", header: "Credit", align: "end", width: 120, cell: (r) => amount(r.creditCents) },
];
const BALANCE_COLUMN: GridColumn<LineRow> = {
  id: "balance",
  header: "Balance",
  align: "end",
  width: 132,
  cell: (r) => (r.runningBalanceCents === null ? "" : formatCents(r.runningBalanceCents)),
};

/** `ledger` (optional) and `page` (1-based) in the URL; the range is the shell's shared period. */
function useLedgerFilter() {
  const [params, setParams] = useSearchParams();
  const ledgerId = params.get("ledger") || null;
  const rawPage = Number(params.get("page") ?? "1");
  const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage - 1 : 0;
  const update = useCallback(
    (next: { ledger?: string | null; page?: number }) =>
      setParams((prev) => {
        const out = new URLSearchParams(prev);
        if (next.ledger !== undefined) {
          if (next.ledger) out.set("ledger", next.ledger);
          else out.delete("ledger");
          out.delete("page");
        }
        if (next.page !== undefined) {
          if (next.page > 0) out.set("page", String(next.page + 1));
          else out.delete("page");
        }
        return out;
      }),
    [setParams],
  );
  return { ledgerId, page, update };
}

/**
 * General ledger: every line in the period, or one ledger's (with its sub-ledgers) with the opening and
 * running balance. Paged; a row opens its entry.
 */
export function GeneralLedgerScreen({ today }: { today?: string }) {
  const range = useReportRange(today);
  const filter = useLedgerFilter();
  const ledgers = useLedgers().data ?? NO_LEDGERS;
  const openEntry = useOpenEntry();
  const query = useLineEntries({
    from: range.from,
    to: range.to,
    ...(filter.ledgerId ? { ledgerId: filter.ledgerId, includeDescendants: true } : {}),
    limit: GL_PAGE_SIZE,
    offset: filter.page * GL_PAGE_SIZE,
  });
  const data = query.data;
  const columns = filter.ledgerId ? [...BASE_COLUMNS, BALANCE_COLUMN] : BASE_COLUMNS;
  const empty = query.error
    ? `Could not load lines: ${query.error.message}`
    : query.isPending
      ? "Loading lines…"
      : "No lines in this period";
  return (
    <div className="mb-report">
      <PageHeader
        title="General ledger"
        subtitle="Every category's activity, line by line. For your accountant."
        meta={`${formatDate(range.from, "long")} – ${formatDate(range.to, "long")}`}
      />
      <LedgerFilter
        ledgers={ledgers}
        ledgerId={filter.ledgerId}
        opening={data?.openingBalanceCents ?? null}
        onChange={(ledger) => filter.update({ ledger })}
        exportAction={<ExportLines rows={data?.rows ?? []} range={range} page={filter.page} total={data?.total ?? 0} />}
      />
      <div className="mb-report__grid">
        <DataGrid
          ariaLabel="General ledger lines"
          density="dense"
          rows={data?.rows ?? []}
          columns={columns}
          getRowId={(r) => r.lineId}
          rowCount={data?.total}
          onActivate={(r) => void openEntry(r.entryId)}
          rowLabel={(r) => r.description}
          empty={empty}
        />
      </div>
      <Pager page={filter.page} total={data?.total ?? 0} onPage={(page) => filter.update({ page })} />
    </div>
  );
}

interface ExportLinesProps {
  /** The rows on screen: this page's. */
  rows: LineRow[];
  range: { from: IsoDate; to: IsoDate };
  /** 0-based page. */
  page: number;
  total: number;
}

/**
 * Export XLSX of the rows on screen. With more than one page it never truncates silently: a note beside the
 * button says which rows it saves, and the file name carries them (`general-ledger_<from>_<to>_rows-101-200.xlsx`).
 */
function ExportLines({ rows, range, page, total }: ExportLinesProps) {
  const noteId = useId();
  const first = page * GL_PAGE_SIZE + 1;
  const last = page * GL_PAGE_SIZE + rows.length;
  const paged = total > GL_PAGE_SIZE && rows.length > 0;
  const fileName = paged
    ? `general-ledger_${range.from}_${range.to}_rows-${first}-${last}.xlsx`
    : exportFileName("general-ledger", range.from, range.to, "xlsx");
  const build = rows.length > 0 ? () => ({ fileName, sheets: [generalLedgerSheet(rows)] }) : null;
  return (
    <div className="mb-report__export">
      {paged ? (
        <span id={noteId} className="mb-report__note">{`Exports this page (${first}–${last} of ${total})`}</span>
      ) : null}
      <ExportXlsxButton label="General ledger export" build={build} describedBy={paged ? noteId : undefined} />
    </div>
  );
}

interface LedgerFilterProps {
  ledgers: LedgerNode[];
  ledgerId: string | null;
  /** The chosen ledger's balance before the period (null with no ledger chosen). */
  opening: string | null;
  onChange: (ledgerId: string | null) => void;
  /** Export XLSX, at the row's end. */
  exportAction: ReactNode;
}

function LedgerFilter({ ledgers, ledgerId, opening, onChange, exportAction }: LedgerFilterProps) {
  return (
    <div className="mb-report__controls">
      <div className="mb-gl__ledger">
        <LedgerPicker
          label="Ledger account"
          showCodes
          ledgers={ledgers}
          value={ledgerId}
          onChange={onChange}
          placeholder="All accounts"
        />
        {ledgerId ? (
          <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
            Show all accounts
          </Button>
        ) : null}
      </div>
      {ledgerId && opening !== null ? (
        <dl className="mb-drill__summary">
          <div>
            <dt>Opening balance</dt>
            <dd className="mb-num">{formatCents(opening)}</dd>
          </div>
        </dl>
      ) : null}
      {exportAction}
    </div>
  );
}

function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) {
  if (total <= GL_PAGE_SIZE) return null;
  const first = page * GL_PAGE_SIZE + 1;
  const last = Math.min(total, (page + 1) * GL_PAGE_SIZE);
  return (
    <nav className="mb-gl__pager" aria-label="Pages">
      <span className="mb-gl__range">{`${first}–${last} of ${total}`}</span>
      <Button size="sm" disabled={page === 0} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <Button size="sm" disabled={last >= total} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
}
