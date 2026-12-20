import { useId, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  useMercuryConnection,
  useReconciliationAccounts,
  useReconciliationPeriods,
  useStartingBalanceFix,
  useUnmarkReconciled,
} from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate, ReconciliationAccount, ReconciliationPeriod } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { HelpTerm } from "../../components/HelpTerm";
import { LoadFailureAlert, useLoadFailure } from "../../components/LoadFailure";
import { screenError } from "../../components/loadState";
import { PageHeader } from "../../components/shell/PageHeader";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate, lastDay, monthOf, todayIso } from "../../format/date";
import { StartingBalanceFixOffer } from "../accounts/StartingBalanceFixOffer";
import { DifferencesPanel } from "./DifferencesPanel";
import { PeriodSummary } from "./PeriodSummary";
import { RegisterTable } from "./RegisterTable";
import { defaultPeriod, STATUS_TEXT } from "./reconcileText";
import { StatementBalanceForm } from "./StatementBalanceForm";

/** From the books start year through this year, oldest first. */
function yearsOf(booksStart: IsoDate | undefined, today: IsoDate): number[] {
  const last = Number(today.slice(0, 4));
  const first = Math.min(booksStart ? Number(booksStart.slice(0, 4)) : last, last);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/**
 * The account, year and period end in the URL (`?account=&year=&end=`), so a period is linkable. A link that knows only
 * the account's ledger (a cleanup task's fix) names it with `?ledger=`; `account` wins when both are given.
 */
function useSelection(accounts: ReconciliationAccount[], years: number[]) {
  const [params, setParams] = useSearchParams();
  const wanted = params.get("account");
  const ledger = params.get("ledger");
  const account =
    accounts.find((a) => a.sourceAccountId === wanted) ??
    accounts.find((a) => ledger !== null && a.ledgerId === ledger) ??
    accounts[0] ??
    null;
  const fromUrl = Number(params.get("year"));
  const year = years.includes(fromUrl) ? fromUrl : (years.at(-1) ?? null);
  const select = (patch: { account?: string; year?: number; end?: IsoDate | null }) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        if (patch.account !== undefined) out.set("account", patch.account);
        if (patch.year !== undefined) out.set("year", String(patch.year));
        if (patch.end === null) out.delete("end");
        else if (patch.end !== undefined) out.set("end", patch.end);
        return out;
      },
      { replace: true },
    );
  return { account, year, end: params.get("end"), select };
}

/**
 * The period to show: the one ending on `end`, else that month's (a cleared typed balance takes its period away),
 * else the first that needs the owner.
 */
function pickPeriod(periods: ReconciliationPeriod[], end: string | null): ReconciliationPeriod | undefined {
  if (end) {
    const exact = periods.find((p) => p.endDate === end) ?? periods.find((p) => p.month === end.slice(0, 7));
    if (exact) return exact;
  }
  return defaultPeriod(periods);
}

function AccountPicker(props: { accounts: ReconciliationAccount[]; value: string; onChange: (id: string) => void }) {
  const id = useId();
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        Account
      </label>
      <select id={id} className="mb-select" value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {props.accounts.map((a) => (
          <option key={a.sourceAccountId} value={a.sourceAccountId}>
            {a.archived ? `${a.name} (archived)` : a.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function YearPills({ years, value, onChange }: { years: number[]; value: number; onChange: (y: number) => void }) {
  return (
    <fieldset className="mb-recon__pills">
      <legend className="mb-sr-only">Year</legend>
      {years.map((y) => (
        <button key={y} type="button" className="mb-chip" aria-pressed={y === value} onClick={() => onChange(y)}>
          {y}
        </button>
      ))}
    </fieldset>
  );
}

/** `Mar`, or `Mar 14` for a period that doesn't end on the month's last day (a card's billing day). */
const pillLabel = (p: ReconciliationPeriod): string =>
  p.endDate === lastDay(monthOf(p.endDate))
    ? (formatDate(p.endDate, "short").split(" ")[0] ?? "")
    : formatDate(p.endDate, "short");

function MonthPills(props: {
  periods: ReconciliationPeriod[];
  value: string | undefined;
  onChange: (end: IsoDate) => void;
  /** Another year is loading: the pills stay (no blank) but can't be chosen. */
  disabled: boolean;
}) {
  return (
    <fieldset className="mb-recon__pills mb-recon__months">
      <legend className="mb-sr-only">Statement period</legend>
      {props.periods.map((p) => (
        <button
          key={p.endDate}
          type="button"
          className="mb-chip mb-recon__month"
          aria-pressed={p.endDate === props.value}
          data-status={p.status}
          disabled={props.disabled}
          onClick={() => props.onChange(p.endDate)}
        >
          <span className="mb-recon__month-label">{pillLabel(p)}</span>
          <span className="mb-recon__dot" aria-hidden="true" />
          <span className="mb-recon__month-status">{STATUS_TEXT[p.status]}</span>
        </button>
      ))}
    </fieldset>
  );
}

/** What the status line announces after an unmark. */
const UNMARKED_TEXT = "Unmarked: this period is no longer marked as matching your bank.";

interface UnmarkProps {
  accountId: string;
  period: ReconciliationPeriod;
  /** Where focus goes once Unmark is gone (the period's heading). */
  onUnmarked: () => void;
}

/**
 * Unmark, for a marked period (Sync marks a period that matches the bank); none on the mirror. Busy is
 * `aria-disabled` and a press then does nothing. The button goes once unmarked, so focus moves to the period's heading
 * and the new status is announced in a status line that stays.
 */
function UnmarkControl({ accountId, period, onUnmarked }: UnmarkProps) {
  const unmark = useUnmarkReconciled();
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const marked = period.status === "reconciled" || period.status === "stale";
  const run = () => {
    if (unmark.isPending) return;
    setError(null);
    unmark.mutate(
      { sourceAccountId: accountId, endDate: period.endDate },
      {
        onError: (e) => setError(e.message),
        onSuccess: () => {
          setSaid(UNMARKED_TEXT);
          onUnmarked();
        },
      },
    );
  };
  return (
    <>
      {marked ? (
        <Button aria-disabled={unmark.isPending || undefined} onClick={run}>
          Unmark
        </Button>
      ) : null}
      <p role="status" className="mb-sr-only">
        {said}
      </p>
      <ErrorAlert message={error} />
    </>
  );
}

/** The year's month pills, kept (disabled) while another year loads, with a loading line rather than a blank. */
function PeriodPills(props: {
  periods: ReturnType<typeof useReconciliationPeriods>;
  value: string | undefined;
  onChange: (end: IsoDate) => void;
}) {
  const { data, isPlaceholderData } = props.periods;
  const loading = isPlaceholderData || (props.periods.isPending && props.periods.fetchStatus === "fetching");
  return (
    <>
      {loading ? <p className="mb-report__loading">Loading periods…</p> : null}
      {data ? (
        <MonthPills periods={data} value={props.value} onChange={props.onChange} disabled={isPlaceholderData} />
      ) : null}
      {!loading && data?.length === 0 ? <p className="mb-report__note">No periods in this year.</p> : null}
    </>
  );
}

interface PeriodViewProps {
  account: ReconciliationAccount;
  period: ReconciliationPeriod;
  readOnly: boolean;
  onSelect: (end: IsoDate) => void;
}

/** One period: its summary and buttons, a typed balance where no statement source covers it, and its register. */
function PeriodView({ account, period, readOnly, onSelect }: PeriodViewProps) {
  const [finding, setFinding] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const typeable = !readOnly && (period.statement === null || period.statement.source === "typed");
  const differs = period.differenceCents !== "0" && period.status !== "nothingToReconcile";
  return (
    <>
      <PeriodSummary period={period} titleRef={title}>
        {readOnly ? null : (
          <UnmarkControl
            key={period.endDate}
            accountId={account.sourceAccountId}
            period={period}
            onUnmarked={() => title.current?.focus()}
          />
        )}
        {differs ? <Button onClick={() => setFinding(true)}>Find the difference</Button> : null}
      </PeriodSummary>
      {typeable ? (
        <StatementBalanceForm key={period.endDate} account={account} period={period} onSaved={onSelect} />
      ) : null}
      <RegisterTable sourceAccountId={account.sourceAccountId} period={period} />
      {finding ? (
        <DifferencesPanel
          sourceAccountId={account.sourceAccountId}
          period={period}
          onClose={() => setFinding(false)}
          onGoTo={(end) => {
            setFinding(false);
            onSelect(end);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Why most months show "No statement yet" before any statement is in: expected, not a fault. Working books only: the
 * mirror can't take a typed balance or a statement file.
 */
function NoStatementsNote({ connected }: { connected: boolean }) {
  return (
    <div className="mb-tax-note">
      <p>
        A month with no statement isn't counted as a problem; it just can't be checked yet. Until statements are in,
        most months show "No statement yet". That's expected; nothing is wrong with the books.
      </p>
      <p>
        {connected
          ? `Sync brings in each synced account's ${BANK_CONNECTION_NAME} statements, back to your books start. For an account ${BANK_CONNECTION_NAME} doesn't cover, type a statement balance.`
          : "Type a statement balance from a statement, or import a statement file, to compare a month."}
      </p>
    </div>
  );
}

/** The engine's starting-balance offer for the shown account, when it has one (working books only). */
function AccountFix({ accountId }: { accountId: string }) {
  const fix = useStartingBalanceFix(accountId).data;
  return fix ? <StartingBalanceFixOffer fix={fix} explain /> : null;
}

/**
 * Check against the bank (`/reconciliation`): pick an account, a year and a statement period; compare the statement
 * with the books on the statement's end date; find the difference when they differ. Sync brings in the bank's
 * statements and marks a period that matches the bank; the owner can Unmark it. The mirror is read-only: no write
 * controls.
 */
export function ReconciliationScreen({ today }: { today?: IsoDate }) {
  const { company, readOnly } = useCompany();
  const now = today ?? todayIso();
  const years = yearsOf(company?.booksStartDate, now);
  const accounts = useReconciliationAccounts();
  const list = accounts.data ?? [];
  const { account, year, end, select } = useSelection(list, years);
  const periods = useReconciliationPeriods(account?.sourceAccountId ?? null, year);
  const accountsFailed = screenError(accounts);
  const periodsFailed = screenError(periods);
  const shown = periods.isPlaceholderData ? undefined : periods.data;
  const period = shown ? pickPeriod(shown, end) : undefined;
  const working = company?.kind === "working" && !company.isDemo;
  const mercury = working && !readOnly;
  const connection = useMercuryConnection(mercury);
  // A failed check is an error with "Try again"; "not connected" is a state, and simply shows no Mercury section.
  const connectionFailure = useLoadFailure([connection]);
  const connected = mercury && connection.data?.connected === true;
  const noStatements = accounts.data !== undefined && !list.some((a) => a.hasMercuryStatements);
  return (
    <div className="mb-report mb-recon">
      <PageHeader
        title="Check against the bank"
        classicTitle="Bank reconciliation"
        meta={<HelpTerm id="matches-the-bank" />}
        subtitle="Each month your books should match your bank statement. That's how your CPA knows the numbers are right."
      />
      <ErrorAlert message={accountsFailed ? `Could not load the accounts: ${accountsFailed.message}` : null} />
      {accounts.data === undefined && !accountsFailed ? <p className="mb-report__loading">Loading accounts…</p> : null}
      {noStatements && !readOnly ? <NoStatementsNote connected={connected} /> : null}
      {mercury ? (
        <LoadFailureAlert what={`Could not check the ${BANK_CONNECTION_NAME} connection`} failure={connectionFailure} />
      ) : null}
      {accounts.data && list.length === 0 ? <p className="mb-report__note">No bank or card accounts yet.</p> : null}
      {account && year !== null ? (
        <div className="mb-report__controls">
          <AccountPicker
            accounts={list}
            value={account.sourceAccountId}
            onChange={(id) => select({ account: id, end: null })}
          />
          <YearPills years={years} value={year} onChange={(y) => select({ year: y, end: null })} />
        </div>
      ) : null}
      {account && working ? <AccountFix accountId={account.sourceAccountId} /> : null}
      <ErrorAlert message={periodsFailed ? `Could not load the periods: ${periodsFailed.message}` : null} />
      <PeriodPills periods={periods} value={period?.endDate} onChange={(e) => select({ end: e })} />
      {account && period ? (
        <PeriodView
          account={account}
          period={period}
          readOnly={readOnly}
          onSelect={(e) => select({ year: Number(e.slice(0, 4)), end: e })}
        />
      ) : null}
    </div>
  );
}
