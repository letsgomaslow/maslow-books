import { Link } from "react-router";
import { useDashboard } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Dashboard, IsoDate, LedgerShare } from "../../api/types";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { type Period, useUrlPeriod } from "../../components/shell/period";
import { useQuestionsSummary } from "../../components/shell/useQuestionsCount";
import { formatCents, toBigCents } from "../../format/money";
import { withPeriod } from "../money/PeriodFigures";
import { GettingStartedCard } from "../onboarding/GettingStartedCard";
import { ClassicTaxDates } from "./ClassicTaxDates";
import { LineChart } from "./charts";
import { coverageText, dashboardMeta, marginText } from "./classicHomeText";
import { Card } from "./HomeCard";
import { NeedsYouList } from "./NeedsYouList";
import { comparedWith, formatChange, isWholeMonth } from "./periodText";

/** Categories listed per card (the API sends up to 15). */
const TOP_CATEGORIES = 5;

/** The card's main figure, with its change against the prior period (a sign and a word, never colour alone). */
function Headline(props: { label: string; value: string; change: number | null; against: string }) {
  return (
    <dl className="mb-home-headline">
      <div>
        <dt>{props.label}</dt>
        <dd className="mb-home__figure mb-num">{props.value}</dd>
        <dd className="mb-home__change">{formatChange(props.change, props.against)}</dd>
      </div>
    </dl>
  );
}

function Facts({ rows, label }: { rows: { label: string; value: string }[]; label?: string }) {
  return (
    <dl className="mb-home-facts" aria-label={label}>
      {rows.map((r) => (
        <div key={r.label} className="mb-home-facts__row">
          <dt>{r.label}</dt>
          <dd className="mb-num">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CashCard({ data, against }: { data: Dashboard; against: string }) {
  const { cash } = data;
  return (
    <Card title="Cash">
      <Headline
        label="Net cash flow"
        value={formatCents(cash.netCents, { sign: "always" })}
        change={cash.netChangePct}
        against={against}
      />
      <Facts
        rows={[
          { label: "Money in", value: formatCents(cash.inCents) },
          { label: "Money out", value: formatCents(cash.outCents) },
          { label: "Cash coverage", value: coverageText(cash.coverageMonths) },
          { label: "Monthly build", value: formatCents(cash.monthlyBuildCents, { sign: "always" }) },
        ]}
      />
      <LineChart
        title="Weekly net cash flow"
        points={cash.weekly.map((w) => ({ weekStart: w.weekStart, cents: toBigCents(w.netCents) }))}
      />
      <h3 className="mb-home-card__subtitle">Cash by account</h3>
      <Facts
        label="Cash by account"
        rows={[
          ...cash.byAccount.map((a) => ({ label: a.name, value: formatCents(a.balanceCents) })),
          { label: "Total cash", value: formatCents(cash.endingCents) },
        ]}
      />
    </Card>
  );
}

function ExpensesCard({ data, period, against }: { data: Dashboard; period: Period; against: string }) {
  const { expenses } = data;
  return (
    <Card title="Expenses">
      <Headline
        label="Total expenses"
        value={formatCents(expenses.totalCents)}
        change={expenses.changePct}
        against={against}
      />
      <Facts
        rows={[
          { label: "Net margin", value: marginText(expenses.netMarginPct) },
          { label: "Expense ratio", value: marginText(expenses.expenseRatioPct) },
        ]}
      />
      <TopCategories shares={expenses.byLedger} period={period} empty="No expenses in this period" />
    </Card>
  );
}

function RevenueCard({ data, period, against }: { data: Dashboard; period: Period; against: string }) {
  const { revenue } = data;
  return (
    <Card title="Revenue">
      <Headline
        label="Total revenue"
        value={formatCents(revenue.totalCents)}
        change={revenue.changePct}
        against={against}
      />
      <LineChart
        title="Weekly revenue"
        points={revenue.weekly.map((w) => ({ weekStart: w.weekStart, cents: toBigCents(w.cents) }))}
      />
      <TopCategories shares={revenue.byLedger} period={period} empty="No revenue in this period" />
    </Card>
  );
}

/** Top categories with share bars; each opens the general ledger for that category and period (its drill-down). */
function TopCategories(props: { shares: LedgerShare[]; period: Period; empty: string }) {
  const shares = props.shares.slice(0, TOP_CATEGORIES);
  return (
    <>
      <h3 className="mb-home-card__subtitle">Top categories</h3>
      {shares.length === 0 ? (
        <p className="mb-home__note">{props.empty}</p>
      ) : (
        <ul className="mb-home-shares">
          {shares.map((s) => (
            <li key={s.ledgerId}>
              <Link
                className="mb-home-share"
                to={withPeriod("/reports/general-ledger", { ledger: s.ledgerId }, props.period)}
              >
                <span className="mb-home-share__name">{s.name}</span>
                <span className="mb-num">{formatCents(s.cents)}</span>
                <span className="mb-home-share__pct mb-num">{`${s.sharePct}%`}</span>
                <span className="mb-home-share__bar" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, Math.max(0, s.sharePct))}%` }} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Needs you, as on Questions: its empty line is the mint panel only when nothing else waits either (R24). */
function NeedsYou({ today }: { today: IsoDate }) {
  const summary = useQuestionsSummary();
  return <NeedsYouList today={today} nothingWaits={summary.count === 0 && !summary.isError} />;
}

/** The three cards for the period, each change against the same prior period as Money › Overview's. */
function DashboardCards({ data, period }: { data: Dashboard; period: Period }) {
  const against = comparedWith(data.prior, data.period);
  return (
    <div className="mb-home__grid">
      <CashCard data={data} against={against} />
      <ExpensesCard data={data} period={period} against={against} />
      <RevenueCard data={data} period={period} against={against} />
    </div>
  );
}

/**
 * Classic Home (D3, F4): the 2026-11-27 dashboard. Getting started, Needs you, then Cash, Expenses and Revenue for the
 * period in the period bar (default last month), then the estimated tax dates. A whole month compares the same days
 * of the month before, as Money › Overview does, so the two pages agree. The read-only mirror has no Needs you.
 */
export function ClassicHome({ today }: { today: IsoDate }) {
  const { readOnly } = useCompany();
  const period = useUrlPeriod("lastMonth", today);
  const dashboard = useDashboard(isWholeMonth(period) ? { ...period, compare: "sameDays" } : period);
  const data = dashboard.data;
  return (
    <div className="mb-classic-home">
      <PageHeader title="Home" meta={data ? dashboardMeta(data) : undefined} />
      <GettingStartedCard />
      {readOnly ? null : <NeedsYou today={today} />}
      {dashboard.error ? <ErrorAlert message={`Could not load the dashboard: ${dashboard.error.message}`} /> : null}
      {data ? (
        <DashboardCards data={data} period={period} />
      ) : dashboard.isPending ? (
        <p className="mb-report__loading">Loading…</p>
      ) : null}
      <ClassicTaxDates today={today} />
    </div>
  );
}
