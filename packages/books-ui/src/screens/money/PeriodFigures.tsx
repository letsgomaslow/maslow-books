import { useId } from "react";
import { Link } from "react-router";
import type { Dashboard, LedgerShare } from "../../api/types";
import { Counted } from "../../components/CountUp";
import { FigureTile } from "../../components/coach/FigureTile";
import type { Period } from "../../components/shell/period";
import { dollars, signedDollars } from "../../format/money";
import { comparedWith, formatChange, rangeText } from "../home/periodText";

/** Categories listed per side (the API sends up to 15). */
const TOP_CATEGORIES = 5;

const percent = (pct: number | null): string => (pct === null ? "No money in" : `${pct}%`);

function monthsLeft(months: number | null): string {
  if (months === null) return "Cash is growing";
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/** `path?…extra&from=…&to=…`: a drill-down keeps the page's period. */
export function withPeriod(path: string, extra: Record<string, string>, period: Period): string {
  const params = new URLSearchParams(extra);
  params.set("from", period.from);
  params.set("to", period.to);
  return `${path}?${params.toString()}`;
}

/**
 * The days the figures cover: `Jan 1–31`, or for the month in progress (cut at today) the days and the same days
 * of the month before, `Nov 1–27 vs Oct 1–27`.
 */
export function periodLine(data: Dashboard, period: Period): string {
  const cut = data.period.to !== period.to;
  return cut ? `${rangeText(data.period)} vs ${rangeText(data.prior)}` : rangeText(data.period);
}

function EarnedAndSpent({ data, against }: { data: Dashboard; against: string }) {
  const { revenue, expenses } = data;
  return (
    <div className="mb-money__figures">
      <FigureTile
        label="Money in"
        value={<Counted id="money-in" cents={revenue.totalCents} />}
        term="Revenue"
        note={formatChange(revenue.changePct, against)}
      />
      <FigureTile
        label="Money out"
        value={<Counted id="money-out" cents={expenses.totalCents} />}
        term="Expenses"
        note={formatChange(expenses.changePct, against)}
      />
      <FigureTile label="Kept, of money in" value={percent(expenses.netMarginPct)} term="Net margin" />
      <FigureTile label="Spent, of money in" value={percent(expenses.expenseRatioPct)} term="Expense ratio" />
    </div>
  );
}

/** Cash for the period. Months of cash left is worked from the cash at the period's end, at the period's pace. */
function Cash({ data, against }: { data: Dashboard; against: string }) {
  const { cash } = data;
  return (
    <div className="mb-money__figures">
      <FigureTile
        label="Cash added"
        value={<Counted id="cash-added" cents={cash.netCents} format={signedDollars} />}
        term="Net cash flow"
        note={formatChange(cash.netChangePct, against)}
      />
      <FigureTile label="Cash in" value={<Counted id="cash-in" cents={cash.inCents} />} />
      <FigureTile label="Cash out" value={<Counted id="cash-out" cents={cash.outCents} />} />
      <FigureTile
        label="Months of cash left"
        value={monthsLeft(cash.coverageMonths)}
        note={cash.coverageMonths === null ? undefined : "If cash keeps going out as it did in this period"}
      />
      <FigureTile
        label="Cash added per month"
        value={<Counted id="cash-added-per-month" cents={cash.monthlyBuildCents} format={signedDollars} />}
      />
    </div>
  );
}

/** The top categories with share bars; each opens the general ledger for that category and period (its drill-down). */
function TopCategories(props: { title: string; shares: LedgerShare[]; period: Period; empty: string }) {
  const shares = props.shares.slice(0, TOP_CATEGORIES);
  return (
    <div className="mb-money__group">
      <h3 className="mb-money__subheading">{props.title}</h3>
      {shares.length === 0 ? (
        <p className="mb-money__note">{props.empty}</p>
      ) : (
        <ul className="mb-money__shares">
          {shares.map((s) => (
            <li key={s.ledgerId}>
              <Link
                className="mb-money__share"
                to={withPeriod("/reports/general-ledger", { ledger: s.ledgerId }, props.period)}
              >
                <span className="mb-money__share-name">{s.name}</span>
                <span className="mb-money__share-amount mb-num">{dollars(s.cents)}</span>
                <span className="mb-money__share-pct mb-num">{`${s.sharePct}%`}</span>
                <span className="mb-money__share-bar" aria-hidden="true">
                  <span style={{ width: `${Math.min(100, Math.max(0, s.sharePct))}%` }} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * "How the business did" (ruling R23): the old Home dashboard's figures for the page's period, each change against
 * the month before (the same days of it, for the month in progress) or the equal-length period before, then the top
 * categories with their drill-downs. Cash per account is Cash today's alone: the period's own per-account list would
 * put a second cash total on the page.
 */
export function PeriodFigures(props: { data: Dashboard | undefined; failed: boolean; period: Period }) {
  const { data, failed, period } = props;
  const id = useId();
  const against = data ? comparedWith(data.prior, data.period) : "";
  return (
    <section className="mb-money__section" aria-labelledby={id}>
      <div className="mb-money__section-head">
        <h2 id={id} className="mb-money__heading">
          How the business did
        </h2>
        {data ? <span className="mb-money__meta">{periodLine(data, period)}</span> : null}
      </div>
      {data ? (
        <>
          <h3 className="mb-money__subheading">Earned and spent</h3>
          <EarnedAndSpent data={data} against={against} />
          <h3 className="mb-money__subheading">Cash</h3>
          <Cash data={data} against={against} />
          <div className="mb-money__tops">
            <TopCategories
              title="Where money came from"
              shares={data.revenue.byLedger}
              period={period}
              empty="No money in this period."
            />
            <TopCategories
              title="Where money went"
              shares={data.expenses.byLedger}
              period={period}
              empty="No money out this period."
            />
          </div>
        </>
      ) : failed ? (
        <p className="mb-money__note">Could not load these figures.</p>
      ) : (
        <p className="mb-money__note">Loading…</p>
      )}
    </section>
  );
}
