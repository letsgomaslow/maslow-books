import { Fragment } from "react";
import { Link } from "react-router";
import { useTaxSummary, useTaxSummaryCsvUrl } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { CentsString, IsoDate, TaxSummary, TaxSummaryLedger, TaxSummaryLine } from "../../api/types";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatCents, toBigCents } from "../../format/money";
import { DrillDrawer } from "../reports/DrillDrawer";
import type { ModelColumn, ModelRow } from "../reports/model";
import { useDrill } from "../reports/useDrill";
import { NoTaxClassification, SECTION_TITLES, useTaxForm } from "./common";
import { Disclaimer } from "./Disclaimer";
import { TaxYearPicker, useTaxYear } from "./TaxYearPicker";

type OnDrill = (row: ModelRow, column: ModelColumn, value: CentsString, trigger: HTMLElement) => void;

/**
 * The books by tax-form line for a calendar year: each line with its ledgers (a ledger's amount opens its lines),
 * meals at full and deductible amounts with the IRS rule, the unmapped ledgers, the totals and a CSV export. The form
 * is the business profile's tax classification.
 */
export function TaxSummaryScreen({ today }: { today?: IsoDate }) {
  const { company } = useCompany();
  const { year, setYear, years } = useTaxYear(today);
  const { form, pending, error } = useTaxForm();
  const params = form ? { year, form } : null;
  const summary = useTaxSummary(params);
  const csvUrl = useTaxSummaryCsvUrl();
  const drill = useDrill();
  const data = summary.isPlaceholderData ? undefined : summary.data;
  const href = params ? csvUrl(params) : null;
  return (
    <div className="mb-report mb-tax">
      <PageHeader
        title="Tax summary"
        meta={data ? `${data.formName}, ${data.taxYear}` : undefined}
        actions={
          href && data ? (
            <a className="mb-button mb-button--secondary mb-button--sm" href={href} download>
              Export CSV
            </a>
          ) : null
        }
      />
      <div className="mb-report__controls">
        <TaxYearPicker years={years} value={year} onChange={setYear} />
      </div>
      {error ? <ErrorAlert message={`Could not load the business details: ${error.message}`} /> : null}
      {pending ? <p className="mb-report__loading">Loading…</p> : null}
      {!pending && !error && !form ? <NoTaxClassification /> : null}
      {summary.error ? <ErrorAlert message={`Could not load the tax summary: ${summary.error.message}`} /> : null}
      {form && !summary.error && !data ? <p className="mb-report__loading">Loading tax summary…</p> : null}
      {data ? <SummaryBody summary={data} onDrill={drill.open} /> : null}
      <DrillDrawer
        target={drill.target}
        booksStartDate={company?.booksStartDate ?? `${year}-01-01`}
        onClose={drill.close}
      />
    </div>
  );
}

function SummaryBody({ summary, onDrill }: { summary: TaxSummary; onDrill: OnDrill }) {
  const column: ModelColumn = {
    key: String(summary.taxYear),
    label: String(summary.taxYear),
    startDate: summary.period.from,
    endDate: summary.period.to,
  };
  return (
    <>
      <Disclaimer text={summary.disclaimer} caveat={summary.caveat} />
      {summary.sections.length === 0 ? <p className="mb-report__note">{`No activity in ${summary.taxYear}.`}</p> : null}
      {summary.sections.map((s) => {
        // Review lines are listed under Unmapped instead.
        const lines = s.lines.filter((l) => l.key !== "review");
        if (lines.length === 0) return null;
        return (
          <SectionTable
            key={s.section}
            title={SECTION_TITLES[s.section]}
            lines={lines}
            column={column}
            onDrill={onDrill}
          />
        );
      })}
      <UnmappedTable summary={summary} />
      <Totals summary={summary} />
    </>
  );
}

const HEADERS = ["Line", "Label", "Amount", "Deductible", "Rule"] as const;

interface SectionProps {
  title: string;
  lines: TaxSummaryLine[];
  column: ModelColumn;
  onDrill: OnDrill;
}

function SectionTable({ title, lines, column, onDrill }: SectionProps) {
  return (
    <section className="mb-tax__section" aria-label={title}>
      <h2 className="mb-section-title">{title}</h2>
      <table className="mb-report-table mb-tax__table" aria-label={title}>
        <thead>
          <tr>
            {HEADERS.map((h) => (
              <th key={h} scope="col" className="mb-report-cell mb-report-cell--head">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <Fragment key={l.key}>
              <LineRow line={l} />
              {l.ledgers.map((g) => (
                <LedgerRow key={`${g.ledgerId}-${g.remainderOf ?? ""}`} ledger={g} column={column} onDrill={onDrill} />
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** `200.00 (50%)` for a line with a percentage; the amount for any other deduction line; blank elsewhere. */
function deductibleText(l: TaxSummaryLine): string {
  if (l.deductibleCents === null) return "";
  const amount = formatCents(l.deductibleCents);
  return l.deductiblePct === null ? amount : `${amount} (${l.deductiblePct}%)`;
}

function LineRow({ line }: { line: TaxSummaryLine }) {
  return (
    <tr className="mb-report-table__row mb-report-table__row--summary" data-line={line.key}>
      <td className="mb-report-cell mb-report-cell--code">{line.line ?? "—"}</td>
      <th scope="row" className="mb-report-cell mb-tax__label">
        {line.label}
        {line.note ? <span className="mb-tax__line-note">{line.note}</span> : null}
      </th>
      <td className="mb-report-cell mb-num">{formatCents(line.amountCents)}</td>
      <td className="mb-report-cell mb-num">{deductibleText(line)}</td>
      <td className="mb-report-cell mb-tax__rule">
        {line.rule ? (
          <>
            {line.rule.text}{" "}
            <a href={line.rule.source} target="_blank" rel="noreferrer">
              {`IRS source: ${line.rule.section}`}
            </a>
          </>
        ) : null}
      </td>
    </tr>
  );
}

interface LedgerRowProps {
  ledger: TaxSummaryLedger;
  column: ModelColumn;
  onDrill: OnDrill;
}

/** A ledger under its line; its amount opens the year's lines. A remainder row (half of meals) isn't a drill. */
function LedgerRow({ ledger, column, onDrill }: LedgerRowProps) {
  const name = `${ledger.code} ${ledger.name}`;
  const row: ModelRow = {
    key: ledger.ledgerId,
    name,
    kind: "ledger",
    ledgerId: ledger.ledgerId,
    values: [ledger.amountCents],
    drill: "activity",
    children: [],
  };
  return (
    <tr className="mb-report-table__row">
      <td className="mb-report-cell mb-report-cell--code" />
      <th scope="row" className="mb-report-cell mb-tax__label">
        <span className="mb-report-table__leaf">
          {ledger.remainderOf === null ? name : `${name} — non-deductible part`}
        </span>
      </th>
      <td className="mb-report-cell mb-num">
        {ledger.remainderOf === null ? (
          <button
            type="button"
            className="mb-report-table__drill"
            aria-label={`${name}, ${column.label}: ${formatCents(ledger.amountCents)}`}
            onClick={(e) => onDrill(row, column, ledger.amountCents, e.currentTarget)}
          >
            {formatCents(ledger.amountCents)}
          </button>
        ) : (
          formatCents(ledger.amountCents)
        )}
      </td>
      <td className="mb-report-cell" />
      <td className="mb-report-cell" />
    </tr>
  );
}

/** Ledgers no line takes yet (`review`), with the way to map them. */
function UnmappedTable({ summary }: { summary: TaxSummary }) {
  if (summary.unmapped.length === 0) return null;
  const to = `/taxes/mapping?year=${summary.taxYear}`;
  return (
    <section className="mb-tax__section" aria-label="Unmapped">
      <h2 className="mb-section-title">Unmapped</h2>
      <p className="mb-report__note">
        {"These ledgers have no tax line yet. "}
        <Link to={to}>Choose their lines in Tax mapping</Link>
      </p>
      <table className="mb-report-table mb-tax__table" aria-label="Unmapped">
        <thead>
          <tr>
            {["Code", "Name", "Amount", ""].map((h) => (
              <th key={h} scope="col" className="mb-report-cell mb-report-cell--head">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {summary.unmapped.map((u) => (
            <tr key={u.ledgerId} className="mb-report-table__row">
              <td className="mb-report-cell mb-report-cell--code">{u.code}</td>
              <th scope="row" className="mb-report-cell mb-tax__label">
                {u.name}
              </th>
              <td className="mb-report-cell mb-num">{formatCents(u.amountCents)}</td>
              <td className="mb-report-cell">
                <Link to={to} aria-label={`Map ${u.code} ${u.name} in Tax mapping`}>
                  Map
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Income − deductions − other activity = the P&L's net income for the year. */
function Totals({ summary }: { summary: TaxSummary }) {
  const t = summary.totals;
  const net = toBigCents(t.incomeCents) - toBigCents(t.deductionsCents) - toBigCents(t.otherNetCents);
  const rows: [string, string][] = [
    ["Total income", formatCents(t.incomeCents)],
    ["Total deductions (books)", formatCents(t.deductionsCents)],
    ["Total deductions (deductible)", formatCents(t.deductibleDeductionsCents)],
    ["Other activity not on page 1 (net expense)", formatCents(t.otherNetCents)],
    ["Net income (books)", formatCents(net)],
  ];
  return (
    <section className="mb-tax__section" aria-label="Totals">
      <h2 className="mb-section-title">Totals</h2>
      <dl className="mb-tax__totals">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="mb-num">{value}</dd>
          </div>
        ))}
      </dl>
      {toBigCents(summary.uncategorizedCents) === 0n ? null : (
        <p className="mb-report__note">{`Uncategorized: ${formatCents(summary.uncategorizedCents)}`}</p>
      )}
    </section>
  );
}
