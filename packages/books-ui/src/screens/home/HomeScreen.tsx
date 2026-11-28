import { Link } from "react-router";
import { useDashboard } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Dashboard, LedgerShare } from "../../api/types";
import { ErrorAlert } from "../../components/ErrorAlert";
import { screenError } from "../../components/loadState";
import { PageHeader } from "../../components/shell/PageHeader";
import { type Period, useUrlPeriod } from "../../components/shell/period";
import { todayIso } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { GettingStartedCard } from "../onboarding/GettingStartedCard";
import { LineChart } from "./charts";
import { EstimatedTaxCard } from "./EstimatedTaxCard";
import { Card } from "./HomeCard";
import { NeedsYouList } from "./NeedsYouList";
import { comparedWith, isWholeMonth, rangeText } from "./periodText";

/** Categories listed per card (the API sends up to 15). */
const TOP_CATEGORIES = 5;

/**
 * `+12% vs September`: always a sign and a word, never colour alone. Nothing against something is "None this period",
 * never −100%.
 */
export function formatChange(pct: number | null, against: string): string {
  if (pct === null) return `Nothing in ${against} to compare`;
  if (pct <= -100) return `None this period, vs ${against}`;
  const sign = pct > 0 ? "+" : pct < 0 ? "-" : "";
  return `${sign}${Math.abs(pct)}% vs ${against}`;
}

const formatPct = (pct: number | null): string => (pct === null ? "No revenue" : `${pct}%`);

function formatCoverage(months: number | null): string {
  if (months === null) return "Cash is growing";
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/** `path?…extra&from=…&to=…`: links keep the Home period. */
function withPeriod(path: string, extra: Record<string, string>, period: Period): string {
  const params = new URLSearchParams(extra);
  params.set("from", period.from);
  params.set("to", period.to);
  return `${path}?${params.toString()}`;
}

/**
 * Home: what needs you, then cash, expenses and revenue for the shared period (default last month),
 * each compared with the month before (the same days of it, for the month in progress) or, for any other range,
 * the equal-length period before it.
 */
export function HomeScreen({ today }: { today?: string }) {
  const { readOnly } = useCompany();
  const period = useUrlPeriod("lastMonth", today);
  const sameDays = isWholeMonth(period);
  const dashboard = useDashboard(sameDays ? { ...period, compare: "sameDays" } : period);
  const data = dashboard.data;
  const failed = screenError(dashboard);
  // The month in progress is cut at today: say which days are being compared.
  const meta =
    data && sameDays && data.period.to !== period.to
      ? `${rangeText(data.period)} vs ${rangeText(data.prior)}`
      : undefined;
  return (
    <div className="mb-home">
      <PageHeader title="Home" subtitle="What needs you, and how the business is doing." meta={meta} />
      <GettingStartedCard />
      {/* The read-only mirror is never synced or approved: nothing in it needs the owner. */}
      {readOnly ? null : <NeedsYouList today={today ?? todayIso()} />}
      {failed ? <ErrorAlert message={`Could not load the dashboard: ${failed.message}`} /> : null}
      {data ? (
        <div className="mb-home__grid">
          <CashCard data={data} />
          <ExpensesCard data={data} period={period} />
          <RevenueCard data={data} period={period} />
          <EstimatedTaxCard />
        </div>
      ) : !failed ? (
        <p className="mb-report__loading">Loading…</p>
      ) : null}
    </div>
  );
}

/** The card's main figure, with its change against the prior period. */
function Headline(props: { label: string; value: string; change: number | null; against: string }) {
  const { label, value, change, against } = props;
  return (
    <dl className="mb-home-headline">
      <div>
        <dt>{label}</dt>
        <dd className="mb-home__figure mb-num">{value}</dd>
        <dd className="mb-home__change">{formatChange(change, against)}</dd>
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

function CashCard({ data }: { data: Dashboard }) {
  const { cash } = data;
  const against = comparedWith(data.prior, data.period);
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
          { label: "Months of cash left", value: formatCoverage(cash.coverageMonths) },
          { label: "Cash added per month", value: formatCents(cash.monthlyBuildCents, { sign: "always" }) },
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

function ExpensesCard({ data, period }: { data: Dashboard; period: Period }) {
  const { expenses } = data;
  return (
    <Card title="Expenses">
      <Headline
        label="Total expenses"
        value={formatCents(expenses.totalCents)}
        change={expenses.changePct}
        against={comparedWith(data.prior, data.period)}
      />
      <Facts
        rows={[
          { label: "Net margin", value: formatPct(expenses.netMarginPct) },
          { label: "Expense ratio", value: formatPct(expenses.expenseRatioPct) },
        ]}
      />
      <TopCategories shares={expenses.byLedger} period={period} empty="No expenses in this period" />
    </Card>
  );
}

function RevenueCard({ data, period }: { data: Dashboard; period: Period }) {
  const { revenue } = data;
  return (
    <Card title="Revenue">
      <Headline
        label="Total revenue"
        value={formatCents(revenue.totalCents)}
        change={revenue.changePct}
        against={comparedWith(data.prior, data.period)}
      />
      <LineChart
        title="Weekly revenue"
        points={revenue.weekly.map((w) => ({ weekStart: w.weekStart, cents: toBigCents(w.cents) }))}
      />
      <TopCategories shares={revenue.byLedger} period={period} empty="No revenue in this period" />
    </Card>
  );
}

/** Top ledgers with share bars; each opens the general ledger for that ledger and period (its drill-down). */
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
              <ShareLink share={s} to={withPeriod("/reports/general-ledger", { ledger: s.ledgerId }, props.period)} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ShareLink({ share, to }: { share: LedgerShare; to: string }) {
  const width = `${Math.min(100, Math.max(0, share.sharePct))}%`;
  return (
    <Link className="mb-home-share" to={to}>
      <span className="mb-home-share__name">{share.name}</span>
      <span className="mb-num">{formatCents(share.cents)}</span>
      <span className="mb-home-share__pct mb-num">{`${share.sharePct}%`}</span>
      <span className="mb-home-share__bar" aria-hidden="true">
        <span style={{ width }} />
      </span>
    </Link>
  );
}
