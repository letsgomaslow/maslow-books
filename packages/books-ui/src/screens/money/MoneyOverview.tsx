import { type ReactNode, useId } from "react";
import { Link, useLocation } from "react-router";
import { useDashboard, useSourceAccounts } from "../../api/hooks";
import type { Dashboard, SourceAccount } from "../../api/types";
import { CountUp } from "../../components/CountUp";
import { Panel } from "../../components/coach/Panel";
import { Term } from "../../components/coach/Term";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { usePeriodSearch, useUrlPeriod } from "../../components/shell/period";
import { formatDate, todayIso } from "../../format/date";
import { dollars, sumCents, toBigCents } from "../../format/money";
import { accountType } from "../accounts/AccountsScreen";
import { LineChart } from "../home/charts";
import { isWholeMonth } from "../home/periodText";
import { REPORTS } from "../reports/names";
import { PeriodFigures } from "./PeriodFigures";

const LATER_TITLE = "Coming later: next 6 weeks, and Check a purchase";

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
  const { pathname } = useLocation();
  const cash = accounts.filter(isCash);
  const cards = accounts.filter(isCard);
  return (
    <>
      {cash.some(hasBalance) ? (
        <>
          <p className="mb-money__total">
            <CountUp cents={centsOf(cash)} format={dollars} runKey={pathname} id="cash-today" />
          </p>
          <p className="mb-money__note">In checking and savings</p>
        </>
      ) : (
        <p className="mb-money__note">No balances yet. Add a statement or connect your bank to see cash here.</p>
      )}
      {cards.length > 0 && cards.some(hasBalance) ? (
        <p className="mb-money__owed">{cardsLine(centsOf(cards))}</p>
      ) : null}
      <div className="mb-money__table-wrap">
        <StackTable className="mb-money__table mb-stack">
          <StackHead>
            <StackRow>
              <StackTh scope="col">Account</StackTh>
              <StackTh scope="col">Kind</StackTh>
              <StackTh scope="col" className="mb-money__amount">
                Balance
              </StackTh>
            </StackRow>
          </StackHead>
          <StackBody>
            {accounts.map((a) => (
              <StackRow key={a.id}>
                <StackTh scope="row" className="mb-stack__lead">
                  {a.name}
                  <span className="mb-money__sub">{statementNote(a)}</span>
                </StackTh>
                <StackCell>{accountType(a)}</StackCell>
                <StackCell className="mb-money__amount mb-num mb-stack__end">{dollars(a.balanceCents)}</StackCell>
              </StackRow>
            ))}
          </StackBody>
        </StackTable>
      </div>
    </>
  );
}

/** The three reports, each keeping the page's period (R16). */
function Reports() {
  const search = usePeriodSearch();
  return (
    <Section title="Reports">
      <ul className="mb-money__reports">
        {REPORTS.map((r) => (
          <li key={r.to}>
            <Link to={{ pathname: r.to, search }} className="mb-money__report mb-lift">
              <span className="mb-money__report-name">{r.name}</span>
              <Term>{r.term}</Term>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** The weekly charts Home used to show, for the page's period. */
function Charts({ data, failed }: { data: Dashboard | undefined; failed: boolean }) {
  if (!data) return failed ? <p className="mb-money__note">Could not load the charts.</p> : null;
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

/**
 * Money › Overview (spec §6.4; ruling R23): cash today, then for the period the picker shows (default last month) how
 * the business did and how money moved, then the three reports and what's coming later. Whole months compare the same
 * days of the month before, so the month in progress is fair. Read-only.
 */
export function MoneyOverview({ today }: { today?: string }) {
  const period = useUrlPeriod("lastMonth", today ?? todayIso());
  const dashboard = useDashboard(isWholeMonth(period) ? { ...period, compare: "sameDays" } : period);
  return (
    <div className="mb-money">
      <PageHeader title="Money" subtitle="Where your cash stands, and how it moved." />
      <CashToday />
      <PeriodFigures data={dashboard.data} failed={dashboard.isError} period={period} />
      <Charts data={dashboard.data} failed={dashboard.isError} />
      <Reports />
      <Panel tone="later" label={LATER_TITLE}>
        <h2 className="mb-money__heading">{LATER_TITLE}</h2>
        <p className="mb-money__note">
          These need a forecast of your cash. They'll arrive once forecasts are accurate enough to trust.
        </p>
      </Panel>
    </div>
  );
}
