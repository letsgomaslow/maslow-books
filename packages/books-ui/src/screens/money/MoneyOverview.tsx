import { type ReactNode, useId } from "react";
import { Link } from "react-router";
import { useDashboard, useSourceAccounts } from "../../api/hooks";
import type { SourceAccount } from "../../api/types";
import { Panel } from "../../components/coach/Panel";
import { Term } from "../../components/coach/Term";
import { PageHeader } from "../../components/shell/PageHeader";
import { useUrlPeriod } from "../../components/shell/period";
import { formatDate, todayIso } from "../../format/date";
import { dollars, sumCents, toBigCents } from "../../format/money";
import { accountType } from "../accounts/AccountsScreen";
import { LineChart } from "../home/charts";
import { isWholeMonth } from "../home/periodText";

const LATER_TITLE = "Coming later: next 6 weeks, and Check a purchase";

const REPORTS = [
  { to: "/reports/profit-and-loss", name: "What you earned and spent", term: "Profit & loss" },
  { to: "/reports/balance-sheet", name: "What you own and owe", term: "Balance sheet" },
  { to: "/reports/cash-flow", name: "Where cash came from and went", term: "Cash flow" },
] as const;

/** A titled block of the page: an h2 naming a region. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="mb-money__section" aria-labelledby={id}>
      <h2 id={id} className="mb-money__heading">
        {title}
      </h2>
      {children}
    </section>
  );
}

const centsOf = (accounts: SourceAccount[]): bigint => sumCents(accounts.map((a) => a.balanceCents));

/** Imported Mercury accounts have no kind of their own; their ledger's class says what they are. */
const isCash = (a: SourceAccount): boolean =>
  a.kind === "checking" || a.kind === "savings" || (a.kind === null && a.accountClass === "bank");
const isCard = (a: SourceAccount): boolean => a.kind === "creditCard" || (a.kind === null && a.accountClass === "card");

/** An account says something about cash once it has a statement or a balance; a brand-new one says nothing. */
const hasBalance = (a: SourceAccount): boolean => a.lastImport !== null || BigInt(a.balanceCents) !== 0n;

/** "Statement through Nov 3, 2026": only what the data says; nothing when the account has no statement yet. */
function statementNote(a: SourceAccount): string {
  return a.lastImport?.periodEnd
    ? `Statement through ${formatDate(a.lastImport.periodEnd, "long")}`
    : "No statement yet";
}

function cardsLine(owed: bigint): string {
  if (owed > 0n) return `You owe ${dollars(owed)} on cards`;
  return owed < 0n ? `Your cards are in credit by ${dollars(-owed)}` : "You owe nothing on cards";
}

function CashToday() {
  const accounts = useSourceAccounts();
  const live = (accounts.data ?? []).filter((a) => !a.archived);
  return (
    <Section title="Cash today">
      {accounts.isError ? (
        <p className="mb-money__note">Could not load your accounts.</p>
      ) : !accounts.data ? (
        <p className="mb-money__note">Loading…</p>
      ) : live.length === 0 ? (
        <p className="mb-money__note">No accounts yet. Add a bank account and your cash shows here.</p>
      ) : (
        <CashTable accounts={live} />
      )}
    </Section>
  );
}

function CashTable({ accounts }: { accounts: SourceAccount[] }) {
  const cash = accounts.filter(isCash);
  const cards = accounts.filter(isCard);
  return (
    <>
      {cash.some(hasBalance) ? (
        <>
          <p className="mb-money__total mb-num">{dollars(centsOf(cash))}</p>
          <p className="mb-money__note">In checking and savings</p>
        </>
      ) : (
        <p className="mb-money__note">No balances yet. Add a statement or connect your bank to see cash here.</p>
      )}
      {cards.length > 0 && cards.some(hasBalance) ? (
        <p className="mb-money__owed mb-num">{cardsLine(centsOf(cards))}</p>
      ) : null}
      <div className="mb-money__table-wrap">
        <table className="mb-money__table">
          <thead>
            <tr>
              <th scope="col">Account</th>
              <th scope="col">Kind</th>
              <th scope="col" className="mb-money__amount">
                Balance
              </th>
            </tr>
          </thead>
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <th scope="row">
                  {a.name}
                  <span className="mb-money__sub">{statementNote(a)}</span>
                </th>
                <td>{accountType(a)}</td>
                <td className="mb-money__amount mb-num">{dollars(a.balanceCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Reports() {
  return (
    <Section title="Reports">
      <ul className="mb-money__reports">
        {REPORTS.map((r) => (
          <li key={r.to}>
            <Link to={r.to} className="mb-money__report">
              <span className="mb-money__report-name">{r.name}</span>
              <Term>{r.term}</Term>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The weekly charts Home shows, for the same period Home opens on (the URL's, else last month). */
function Charts({ today }: { today?: string }) {
  const period = useUrlPeriod("lastMonth", today);
  const dashboard = useDashboard(isWholeMonth(period) ? { ...period, compare: "sameDays" } : period);
  const data = dashboard.data;
  if (!data) return dashboard.isError ? <p className="mb-money__note">Could not load the charts.</p> : null;
  return (
    <Section title="How money moved">
      <LineChart
        title="Weekly net cash flow"
        points={data.cash.weekly.map((w) => ({ weekStart: w.weekStart, cents: toBigCents(w.netCents) }))}
      />
      <LineChart
        title="Weekly revenue"
        points={data.revenue.weekly.map((w) => ({ weekStart: w.weekStart, cents: toBigCents(w.cents) }))}
      />
    </Section>
  );
}

/** Money › Overview (spec §6.4): cash today, the three reports, the weekly charts, and what's coming later. Read-only. */
export function MoneyOverview({ today }: { today?: string }) {
  return (
    <div className="mb-money">
      <PageHeader title="Money" subtitle="Where your cash stands, and how it moved." />
      <CashToday />
      <Reports />
      <Charts today={today ?? todayIso()} />
      <Panel tone="later" label={LATER_TITLE}>
        <h2 className="mb-money__heading">{LATER_TITLE}</h2>
        <p className="mb-money__note">
          These need a forecast of your cash. They'll arrive once forecasts are accurate enough to trust.
        </p>
      </Panel>
    </div>
  );
}
