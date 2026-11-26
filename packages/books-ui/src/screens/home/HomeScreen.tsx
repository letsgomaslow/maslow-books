import { Link } from "react-router";
import { useDashboard, useMercuryConnection, useMercurySyncStatus } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { Dashboard, LedgerShare } from "../../api/types";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { type Period, useUrlPeriod } from "../../components/shell/period";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { GettingStartedCard } from "../onboarding/GettingStartedCard";
import { plural } from "../reconciliation/reconcileText";
import { attentionText } from "../settings/mercury/syncText";
import { LineChart } from "./charts";
import { EstimatedTaxCard } from "./EstimatedTaxCard";
import { Card } from "./HomeCard";

/** Categories listed per card (the API sends up to 15). */
const TOP_CATEGORIES = 5;

/** `+12% vs prior`: always a sign and a word, never colour alone. */
export function formatChange(pct: number | null): string {
  if (pct === null) return "No prior-period activity to compare";
  const sign = pct > 0 ? "+" : pct < 0 ? "-" : "";
  return `${sign}${Math.abs(pct)}% vs prior`;
}

const formatPct = (pct: number | null): string => (pct === null ? "No revenue" : `${pct}%`);

function formatCoverage(months: number | null): string {
  if (months === null) return "Not burning";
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
 * Home: what needs attention, then cash, expenses and revenue for the shared period (default last month),
 * each compared with the equal-length period before it.
 */
export function HomeScreen({ today }: { today?: string }) {
  const period = useUrlPeriod("lastMonth", today);
  const dashboard = useDashboard({ from: period.from, to: period.to });
  const data = dashboard.data;
  const meta = data
    ? `${formatDate(data.period.from, "long")} – ${formatDate(data.period.to, "long")}, compared with ${formatDate(data.prior.from, "long")} – ${formatDate(data.prior.to, "long")}`
    : undefined;
  return (
    <div className="mb-home">
      <PageHeader title="Home" meta={meta} />
      <GettingStartedCard />
      {dashboard.error ? <ErrorAlert message={`Could not load the dashboard: ${dashboard.error.message}`} /> : null}
      {data ? (
        <div className="mb-home__grid">
          <AttentionCard data={data} period={period} />
          <CashCard data={data} />
          <ExpensesCard data={data} period={period} />
          <RevenueCard data={data} period={period} />
          <EstimatedTaxCard />
        </div>
      ) : dashboard.isPending ? (
        <p className="mb-report__loading">Loading…</p>
      ) : null}
    </div>
  );
}

/** The card's main figure, with its change against the prior period. */
function Headline({ label, value, change }: { label: string; value: string; change: number | null }) {
  return (
    <dl className="mb-home-headline">
      <div>
        <dt>{label}</dt>
        <dd className="mb-home__figure mb-num">{value}</dd>
        <dd className="mb-home__change">{formatChange(change)}</dd>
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

interface AttentionItem {
  label: string;
  value: string;
  to: string;
}

/** "Mercury sync" lines for a connected working business: its state, and synced batches waiting for review. */
function useMercuryAttention(): AttentionItem[] {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working);
  const connected = working && connection.data?.connected === true;
  const status = useMercurySyncStatus(connected).data;
  if (!connected || !status) return [];
  const items = [{ label: "Mercury sync", value: attentionText(status, new Date()), to: "/settings" }];
  const { reviewBatches } = status;
  const [only] = reviewBatches;
  if (only) {
    // One batch: straight to its review. Several: the Settings list that names each.
    const to = reviewBatches.length === 1 ? `/import/${encodeURIComponent(only.batchId)}` : "/settings#mercury-review";
    const rows = reviewBatches.reduce((sum, b) => sum + b.rows, 0);
    items.push({ label: "Mercury transactions to review", value: String(rows), to });
  }
  return items;
}

/** `1 unreconciled month`, `53 unreconciled months`. */
export const unreconciledText = (n: number): string => `${n} unreconciled ${n === 1 ? "month" : "months"}`;

function AttentionCard({ data, period }: { data: Dashboard; period: Period }) {
  const mercury = useMercuryAttention();
  const { company } = useCompany();
  const booksStart = company?.booksStartDate ?? period.from;
  // The read-only mirror has no close date and can't be reconciled from here: its whole-history count isn't actionable.
  const reconciliation =
    company?.kind === "working"
      ? [{ label: "Doesn't match your bank", value: String(data.attention.bankMismatch), to: "/reconciliation" }]
      : [];
  const { unreviewed, openTasks, uncategorizedCents } = data.attention;
  const items = [
    {
      label: "Transactions to review",
      value: String(unreviewed),
      to: withPeriod("/transactions", { review: "unreviewed" }, period),
    },
    { label: "Open cleanup tasks", value: String(openTasks), to: withPeriod("/cleanup-tasks", {}, period) },
    {
      label: "Uncategorized balance",
      value: formatCents(uncategorizedCents),
      // A balance to date: every uncategorized transaction from the start of the books.
      to: withPeriod("/transactions", { method: "uncategorized" }, { from: booksStart, to: period.to }),
    },
    // After the close date through the end of last month, whatever period Home shows.
    ...reconciliation,
    ...mercury,
  ];
  return (
    <Card title="Needs attention" wide>
      <ul className="mb-home-attention">
        {items.map((item) => (
          <li key={item.label}>
            <Link className="mb-home-attention__link" to={item.to}>
              <span>{item.label}</span>
              <span className="mb-home-attention__value mb-num">{item.value}</span>
            </Link>
          </li>
        ))}
      </ul>
      {company?.kind === "working" && data.attention.noStatement > 0 ? (
        <p className="mb-muted">
          No statement yet for {plural(data.attention.noStatement, "month")} ·{" "}
          <Link to="/reconciliation">Add statements</Link>
        </p>
      ) : null}
    </Card>
  );
}

function CashCard({ data }: { data: Dashboard }) {
  const { cash } = data;
  return (
    <Card title="Cash">
      <Headline
        label="Net cash flow"
        value={formatCents(cash.netCents, { sign: "always" })}
        change={cash.netChangePct}
      />
      <Facts
        rows={[
          { label: "Money in", value: formatCents(cash.inCents) },
          { label: "Money out", value: formatCents(cash.outCents) },
          { label: "Cash coverage", value: formatCoverage(cash.coverageMonths) },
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

function ExpensesCard({ data, period }: { data: Dashboard; period: Period }) {
  const { expenses } = data;
  return (
    <Card title="Expenses">
      <Headline label="Total expenses" value={formatCents(expenses.totalCents)} change={expenses.changePct} />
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
      <Headline label="Total revenue" value={formatCents(revenue.totalCents)} change={revenue.changePct} />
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
