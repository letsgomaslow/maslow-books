import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router";
import { useLedgers, useReport } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { CentsString, LedgerNode, ReportParams, ReportPeriod } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { usePeriodSearch } from "../../components/shell/period";
import { useAccountingFirst } from "../../components/shell/style";
import { ExportXlsxButton } from "../../export/ExportXlsxButton";
import { exportFileName, reportSheet } from "../../export/sheet";
import { formatDate } from "../../format/date";
import { csvFileName, downloadCsv, reportCsv } from "./csv";
import { DrillDrawer } from "./DrillDrawer";
import {
  balanceSheetModel,
  cashFlowModel,
  type ModelColumn,
  type ModelRow,
  profitAndLossModel,
  type ReportModel,
} from "./model";
import { REPORT_NAMES, REPORTS, type StatementKind } from "./names";
import { parentKeys, ReportTable } from "./ReportTable";
import { useFrequency, useReportRange } from "./range";
import { useDrill } from "./useDrill";

export type { StatementKind } from "./names";

export interface ReportScreenProps {
  kind: StatementKind;
  /** Test seam: "today" (defaults to the machine's local date). */
  today?: string;
}

const SUBTITLES: Record<StatementKind, string> = {
  "balance-sheet": "What the business owns, what it owes, and what's yours, on one day.",
  "profit-and-loss": "Money in, money out, and what's left, for the dates you pick.",
  "cash-flow": "Where cash came from and where it went.",
};

const FREQUENCY_LABELS: { value: ReportPeriod; label: string }[] = [
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Annual" },
  { value: "total", label: "Total" },
];

/**
 * Balance sheet, profit & loss or cash flow (Mercury's reports): frequency and the shared period, a tree
 * table with expand/collapse, drill-down from any ledger cell, and CSV and XLSX export. Keyed by kind, so moving
 * between reports starts fresh (nothing collapsed, no drawer open).
 */
export function ReportScreen(props: ReportScreenProps) {
  return <Statement key={props.kind} {...props} />;
}

function Statement({ kind, today }: ReportScreenProps) {
  const { company } = useCompany();
  const range = useReportRange(today);
  const { frequency, setFrequency } = useFrequency();
  const report = useReportModel(kind, { start: range.from, end: range.to, period: frequency, asOf: range.asOf });
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const drill = useDrill();
  // The accounting name: the table's name, exports and error text keep it; the page leads with the plain name
  // in Coach and with this name in Classic (R4).
  const { name, term: title } = REPORT_NAMES[kind];
  // Classic lists every report in its sidebar, as on 2026-11-27, so the switch between them is Coach's only.
  const accountingFirst = useAccountingFirst();
  const model = report.model;

  const onToggle = useCallback(
    (key: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );
  return (
    <div className="mb-report">
      <PageHeader
        title={name}
        term={title}
        subtitle={SUBTITLES[kind]}
        meta={`${formatDate(range.from, "long")} – ${formatDate(range.asOf ?? range.to, "long")}`}
      />
      {accountingFirst ? null : <ReportSwitch current={kind} />}
      <div className="mb-report__controls">
        <FrequencyPicker value={frequency} onChange={setFrequency} />
        <ExpandButtons
          onExpand={() => setCollapsed(new Set())}
          onCollapse={() => setCollapsed(new Set(parentKeys(model?.rows ?? [])))}
        />
        <ExportActions kind={kind} title={title} model={model} />
      </div>
      <ReportBody title={title} report={report} collapsed={collapsed} onToggle={onToggle} onDrill={drill.open} />
      <DrillDrawer target={drill.target} booksStartDate={company?.booksStartDate ?? range.from} onClose={drill.close} />
    </div>
  );
}

/**
 * The three reports by their plain names (Coach only: Classic's sidebar lists them); each keeps the period, so a
 * switch compares the same dates (R16).
 */
function ReportSwitch({ current }: { current: StatementKind }) {
  const search = usePeriodSearch();
  return (
    <nav aria-label="Reports" className="mb-report-switch">
      {REPORTS.map((r) => (
        <Link
          key={r.kind}
          to={{ pathname: r.to, search }}
          className="mb-report-switch__link"
          aria-current={r.kind === current ? "page" : undefined}
        >
          {r.name}
        </Link>
      ))}
    </nav>
  );
}

/** Export CSV and Export XLSX (end of the controls row), both named by the first column's start and the last column's end. */
function ExportActions({ kind, title, model }: { kind: StatementKind; title: string; model: ReportModel | null }) {
  const first = model?.columns[0];
  const last = model?.columns.at(-1);
  const ready = model && first && last ? { model, from: first.startDate, to: last.endDate } : null;
  return (
    <div className="mb-report__export">
      <Button
        size="sm"
        onClick={() => ready && downloadCsv(csvFileName(kind, ready.from, ready.to), reportCsv(ready.model))}
        disabled={!ready}
      >
        Export CSV
      </Button>
      <ExportXlsxButton
        label={`${title} export`}
        build={
          ready
            ? () => ({
                fileName: exportFileName(kind, ready.from, ready.to, "xlsx"),
                sheets: [reportSheet(ready.model, title)],
              })
            : null
        }
      />
    </div>
  );
}

interface BodyProps {
  title: string;
  report: ReturnType<typeof useReportModel>;
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onDrill: (row: ModelRow, column: ModelColumn, value: CentsString, trigger: HTMLElement) => void;
}

function ReportBody({ title, report, collapsed, onToggle, onDrill }: BodyProps) {
  if (report.error) {
    return <ErrorAlert message={`Could not load the ${title.toLowerCase()}: ${report.error.message}`} />;
  }
  if (!report.model) return <p className="mb-report__loading">Loading report…</p>;
  if (report.model.columns.length === 0) {
    return <EmptyState title="No periods in this range" description="Choose a period that has started." />;
  }
  return <ReportTable label={title} model={report.model} collapsed={collapsed} onToggle={onToggle} onDrill={onDrill} />;
}

function ExpandButtons({ onExpand, onCollapse }: { onExpand: () => void; onCollapse: () => void }) {
  return (
    <div className="mb-report__expand">
      <Button variant="ghost" size="sm" onClick={onExpand}>
        Expand all
      </Button>
      <Button variant="ghost" size="sm" onClick={onCollapse}>
        Collapse all
      </Button>
    </div>
  );
}

function FrequencyPicker({ value, onChange }: { value: ReportPeriod; onChange: (p: ReportPeriod) => void }) {
  return (
    <fieldset className="mb-report__frequency">
      <legend className="mb-sr-only">Frequency</legend>
      {FREQUENCY_LABELS.map((f) => (
        <button
          key={f.value}
          type="button"
          className="mb-chip"
          aria-pressed={value === f.value}
          onClick={() => onChange(f.value)}
        >
          {f.label}
        </button>
      ))}
    </fieldset>
  );
}

/** Ids of the ledgers whose balance-sheet figure is computed net income, with that purpose. */
function earningsLedgers(nodes: LedgerNode[], out = new Map<string, string>()): Map<string, string> {
  for (const n of nodes) {
    if (n.requiredPurpose === "retainedEarnings" || n.requiredPurpose === "currentYearEarnings") {
      out.set(n.id, n.requiredPurpose);
    }
    earningsLedgers(n.children, out);
  }
  return out;
}

/** The selected statement's data as a table model (one query per kind; the others stay idle). */
function useReportModel(kind: StatementKind, params: ReportParams): { model: ReportModel | null; error: Error | null } {
  const request = params.asOf === undefined ? { start: params.start, end: params.end, period: params.period } : params;
  const bs = useReport("balance-sheet", kind === "balance-sheet" ? request : null);
  const pl = useReport("profit-and-loss", kind === "profit-and-loss" ? request : null);
  const cf = useReport("cash-flow", kind === "cash-flow" ? request : null);
  const ledgers = useLedgers();
  const withTotal = params.period !== "total";
  const model = useMemo(() => {
    if (kind === "profit-and-loss") return pl.data ? profitAndLossModel(pl.data, { withTotal }) : null;
    if (kind === "cash-flow") return cf.data ? cashFlowModel(cf.data, { withTotal }) : null;
    // Wait for the chart so the computed earnings lines never show as drillable ledgers.
    if (!bs.data || ledgers.isPending) return null;
    return balanceSheetModel(bs.data, earningsLedgers(ledgers.data ?? []));
  }, [kind, withTotal, bs.data, pl.data, cf.data, ledgers.isPending, ledgers.data]);
  const error = { "balance-sheet": bs.error, "profit-and-loss": pl.error, "cash-flow": cf.error }[kind];
  return { model, error };
}
