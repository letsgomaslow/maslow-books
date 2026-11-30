import { Fragment, useMemo } from "react";
import { Link } from "react-router";
import { useAccountantWords, useLedgers, useTaxSummary, useTaxSummaryCsvUrl } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { CentsString, IsoDate, TaxSummary, TaxSummaryLedger, TaxSummaryLine } from "../../api/types";
import { CategorizeLink } from "../../components/CategorizeLink";
import { ErrorAlert } from "../../components/ErrorAlert";
import { HelpTerm } from "../../components/HelpTerm";
import { plainLedgerLabels } from "../../components/LedgerPicker";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { dollars, formatCents, toBigCents } from "../../format/money";
import { DrillDrawer } from "../reports/DrillDrawer";
import type { ModelColumn, ModelRow } from "../reports/model";
import { useDrill } from "../reports/useDrill";
import { NoTaxClassification, SECTION_TITLES, useTaxForm } from "./common";
import { Disclaimer } from "./Disclaimer";
import { TaxYearPicker, useTaxYear } from "./TaxYearPicker";

type OnDrill = (row: ModelRow, column: ModelColumn, value: CentsString, trigger: HTMLElement) => void;

/**
 * The books by tax-form line for a calendar year: each line with its categories (a category's amount opens its lines),
 * meals at full and deductible amounts with the IRS rule, the categories that need a tax category, the totals and a
 * CSV export. The form is the business profile's tax classification.
 */
export function TaxSummaryScreen({ today }: { today?: IsoDate }) {
  const { company } = useCompany();
  const { who } = useAccountantWords();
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
        subtitle="Your year's totals, grouped the way your tax return asks for them."
        meta={
          data ? (
            <>
              <span>{`${data.formName}, ${data.taxYear}`}</span> <span>Tax category</span>{" "}
              <HelpTerm id="tax-category" />
            </>
          ) : undefined
        }
        actions={
          href && data ? (
            <>
              <a className="mb-button mb-button--secondary mb-button--sm" href={href} download>
                Export CSV
              </a>
              <Link to={`/taxes/year-end?year=${data.taxYear}`}>{`Get the package for ${who}`}</Link>
            </>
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
        // Review lines are listed under Needs a tax category instead.
        const lines = s.lines.filter((l) => l.key !== "review");
        if (lines.length === 0) return null;
        return (
          <SectionTable
            key={s.section}
            title={SECTION_TITLES[s.section]}
            deductions={s.section === "deductions"}
            lines={lines}
            column={column}
            onDrill={onDrill}
          />
        );
      })}
      <NeedsTaxCategory summary={summary} />
      <Totals summary={summary} />
    </>
  );
}

const HEADERS = ["Line", "Label", "Amount", "Deductible", "Rule"] as const;

interface SectionProps {
  title: string;
  /** The Deductible column is filled for deductions only (elsewhere the form amount is the amount). */
  deductions: boolean;
  lines: TaxSummaryLine[];
  column: ModelColumn;
  onDrill: OnDrill;
}

/** Consecutive lines printed with the same number (line 20 and its meals sub-line), grouped (ruling F6). */
function byPrintedLine(lines: TaxSummaryLine[]): TaxSummaryLine[][] {
  const groups: TaxSummaryLine[][] = [];
  for (const l of lines) {
    const last = groups.at(-1);
    if (last && l.line !== null && last[0]?.line === l.line) last.push(l);
    else groups.push([l]);
  }
  return groups;
}

function SectionTable({ title, deductions, lines, column, onDrill }: SectionProps) {
  const block = (l: TaxSummaryLine, depth: number) => (
    <Fragment key={l.key}>
      <LineRow line={l} depth={depth} deductions={deductions} />
      {l.ledgers.map((g) => (
        <LedgerRow
          key={`${g.ledgerId}-${g.remainderOf ?? ""}`}
          ledger={g}
          depth={depth + 1}
          column={column}
          onDrill={onDrill}
        />
      ))}
    </Fragment>
  );
  return (
    <section className="mb-tax__section" aria-label={title}>
      <h2 className="mb-section-title">{title}</h2>
      <StackTable className="mb-report-table mb-tax__table mb-stack" aria-label={title}>
        <StackHead>
          <StackRow>
            {HEADERS.map((h) => (
              <StackTh key={h} scope="col" className="mb-report-cell mb-report-cell--head">
                {h}
              </StackTh>
            ))}
          </StackRow>
        </StackHead>
        <StackBody>
          {byPrintedLine(lines).map((group) =>
            group.length === 1 && group[0] ? (
              block(group[0], 0)
            ) : (
              <Fragment key={group.map((l) => l.key).join("+")}>
                <GroupRow lines={group} deductions={deductions} />
                {group.map((l) => block(l, 1))}
              </Fragment>
            ),
          )}
        </StackBody>
      </StackTable>
    </section>
  );
}

/** Indents a label cell by its depth under the printed line (as the report tables do). */
const indent = (depth: number) => ({ paddingInlineStart: 12 + depth * 16 });

const sumOf = (values: (CentsString | null)[]): CentsString =>
  values.reduce<bigint>((sum, v) => sum + toBigCents(v ?? "0"), 0n).toString();

/** The printed line's total over its sub-lines: the figures that go on the form for that line number. */
function GroupRow({ lines, deductions }: { lines: TaxSummaryLine[]; deductions: boolean }) {
  const printed = lines[0]?.line ?? "";
  return (
    <StackRow className="mb-report-table__row mb-report-table__row--computed">
      <StackCell className="mb-report-cell mb-report-cell--code" data-label="Line">
        {printed}
      </StackCell>
      <StackTh scope="row" className="mb-report-cell mb-tax__label mb-stack__lead" style={indent(0)}>
        {`Line ${printed} total`}
      </StackTh>
      <StackCell className="mb-report-cell mb-num mb-stack__end">
        {formatCents(sumOf(lines.map((l) => l.amountCents)))}
      </StackCell>
      <StackCell className="mb-report-cell mb-num" data-label={deductions ? "Deductible" : undefined}>
        {deductions ? formatCents(sumOf(lines.map((l) => l.deductibleCents))) : ""}
      </StackCell>
      <StackCell className="mb-report-cell" />
    </StackRow>
  );
}

/** `200.00 (50%)` for a line with a percentage, else its form amount. */
function deductibleText(l: TaxSummaryLine): string {
  if (l.deductibleCents === null) return "";
  const amount = formatCents(l.deductibleCents);
  return l.deductiblePct === null ? amount : `${amount} (${l.deductiblePct}%)`;
}

function LineRow({ line, depth, deductions }: { line: TaxSummaryLine; depth: number; deductions: boolean }) {
  return (
    <StackRow className="mb-report-table__row mb-report-table__row--summary" data-line={line.key}>
      <StackCell className="mb-report-cell mb-report-cell--code" data-label={depth === 0 ? "Line" : undefined}>
        {depth === 0 ? (line.line ?? "—") : ""}
      </StackCell>
      <StackTh scope="row" className="mb-report-cell mb-tax__label mb-stack__lead" style={indent(depth)}>
        {line.label}
        {line.note ? <span className="mb-tax__line-note">{line.note}</span> : null}
      </StackTh>
      <StackCell className="mb-report-cell mb-num mb-stack__end">{formatCents(line.amountCents)}</StackCell>
      <StackCell
        className="mb-report-cell mb-num"
        data-label={deductions && line.deductibleCents !== null ? "Deductible" : undefined}
      >
        {deductions ? deductibleText(line) : ""}
      </StackCell>
      <StackCell className="mb-report-cell mb-tax__rule">
        {line.rule ? (
          <>
            {line.rule.text}{" "}
            <a href={line.rule.source} target="_blank" rel="noreferrer">
              {`IRS source: ${line.rule.section}`}
            </a>
          </>
        ) : null}
      </StackCell>
    </StackRow>
  );
}

interface LedgerRowProps {
  ledger: TaxSummaryLedger;
  depth: number;
  column: ModelColumn;
  onDrill: OnDrill;
}

/** A category as the owner reads it: its name, plus a type or the code only when the chart needs it (never the code first). */
function useCategoryName(): (ledgerId: string, name: string) => string {
  const chart = useLedgers().data;
  const labels = useMemo(() => (chart ? plainLedgerLabels(chart) : null), [chart]);
  return (ledgerId, name) => labels?.get(ledgerId) ?? name;
}

/** A ledger under its line; its amount opens the year's lines. A remainder row (half of meals) isn't a drill. */
function LedgerRow({ ledger, depth, column, onDrill }: LedgerRowProps) {
  const name = useCategoryName()(ledger.ledgerId, ledger.name);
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
    <StackRow className="mb-report-table__row">
      <StackCell className="mb-report-cell mb-report-cell--code" />
      <StackTh scope="row" className="mb-report-cell mb-tax__label mb-stack__lead" style={indent(depth)}>
        {ledger.remainderOf === null ? name : `${name} — non-deductible part`}
      </StackTh>
      <StackCell className="mb-report-cell mb-num mb-stack__end">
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
      </StackCell>
      <StackCell className="mb-report-cell" />
      <StackCell className="mb-report-cell" />
    </StackRow>
  );
}

/** Categories no line takes yet (`review`; never Uncategorized), with the way to choose their tax categories. */
function NeedsTaxCategory({ summary }: { summary: TaxSummary }) {
  const nameOf = useCategoryName();
  if (summary.unmapped.length === 0) return null;
  const to = `/taxes/mapping?year=${summary.taxYear}`;
  return (
    <section className="mb-tax__section" aria-label="Needs a tax category">
      <h2 className="mb-section-title">Needs a tax category</h2>
      <p className="mb-report__note">
        {"These categories have no tax category yet. "}
        <Link to={to}>Choose their tax categories</Link>
      </p>
      <StackTable className="mb-report-table mb-tax__table mb-stack" aria-label="Needs a tax category">
        <StackHead>
          <StackRow>
            {["Name", "Amount", ""].map((h) => (
              <StackTh key={h} scope="col" className="mb-report-cell mb-report-cell--head">
                {h}
              </StackTh>
            ))}
          </StackRow>
        </StackHead>
        <StackBody>
          {summary.unmapped.map((u) => (
            <StackRow key={u.ledgerId} className="mb-report-table__row">
              <StackTh scope="row" className="mb-report-cell mb-tax__label mb-stack__lead">
                {nameOf(u.ledgerId, u.name)}
              </StackTh>
              <StackCell className="mb-report-cell mb-num mb-stack__end">{formatCents(u.amountCents)}</StackCell>
              <StackCell className="mb-report-cell">
                <Link to={to} aria-label={`Choose a tax category for ${nameOf(u.ledgerId, u.name)}`}>
                  Choose
                </Link>
              </StackCell>
            </StackRow>
          ))}
        </StackBody>
      </StackTable>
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
        <p className="mb-report__note">
          {`Uncategorized in ${summary.taxYear}, as this tax summary adds up income and expenses: ${dollars(summary.uncategorizedCents)} `}
          <CategorizeLink from={summary.period.from} to={summary.period.to} />
        </p>
      )}
    </section>
  );
}
