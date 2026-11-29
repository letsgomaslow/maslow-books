import { useId } from "react";
import { useSearchParams } from "react-router";
import { useReport } from "../../api/hooks";
import type { IsoDate, TrialBalance } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { ExportXlsxButton } from "../../export/ExportXlsxButton";
import { exportFileName, trialBalanceSheet } from "../../export/sheet";
import { formatDate, isIsoDate, todayIso } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { csvFileName, downloadCsv, trialBalanceCsv } from "./csv";

export const TRIAL_BALANCE_NOTE = "P&L accounts show activity since books start (not closed into retained earnings).";

/** `asOf` in the URL; today when missing or invalid. */
function useAsOf(today: IsoDate) {
  const [params, setParams] = useSearchParams();
  const raw = params.get("asOf") ?? "";
  const asOf = isIsoDate(raw) ? raw : today;
  const setAsOf = (next: IsoDate) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.set("asOf", next);
        return out;
      },
      { replace: true },
    );
  return { asOf, setAsOf };
}

/** Every ledger's balance as of one date, debits and credits side by side; the totals must agree. */
export function TrialBalanceScreen({ today }: { today?: IsoDate }) {
  const { asOf, setAsOf } = useAsOf(today ?? todayIso());
  const report = useReport("trial-balance", { asOf });
  const tb = report.data;
  const inputId = useId();
  return (
    <div className="mb-report">
      <PageHeader
        title="Trial balance"
        subtitle="Every category's balance on one day. For your accountant."
        meta={`As of ${formatDate(asOf, "long")}`}
      />
      <div className="mb-report__controls">
        <div className="mb-field">
          <label htmlFor={inputId} className="mb-field__label">
            As of
          </label>
          <input
            id={inputId}
            className="mb-input"
            type="date"
            value={asOf}
            onChange={(e) => isIsoDate(e.target.value) && setAsOf(e.target.value)}
          />
        </div>
        <p className="mb-report__note">{TRIAL_BALANCE_NOTE}</p>
        <ExportActions tb={tb} asOf={asOf} />
      </div>
      {report.error ? (
        <ErrorAlert message={`Could not load the trial balance: ${report.error.message}`} />
      ) : tb ? (
        <TrialBalanceTable tb={tb} />
      ) : (
        <p className="mb-report__loading">Loading report…</p>
      )}
    </div>
  );
}

/** Export CSV and Export XLSX (end of the controls row), named `trial-balance_<asOf>`. */
function ExportActions({ tb, asOf }: { tb: TrialBalance | undefined; asOf: IsoDate }) {
  return (
    <div className="mb-report__export">
      <Button
        size="sm"
        disabled={!tb}
        onClick={() => tb && downloadCsv(csvFileName("trial-balance", asOf), trialBalanceCsv(tb))}
      >
        Export CSV
      </Button>
      <ExportXlsxButton
        label="Trial balance export"
        build={
          tb
            ? () => ({
                fileName: exportFileName("trial-balance", asOf, undefined, "xlsx"),
                sheets: [trialBalanceSheet(tb)],
              })
            : null
        }
      />
    </div>
  );
}

const TB_HEADERS = [
  ["Code", ""],
  ["Account", "mb-report-cell--name"],
  ["Debit", "mb-num"],
  ["Credit", "mb-num"],
] as const;

function TrialBalanceTable({ tb }: { tb: TrialBalance }) {
  const difference = toBigCents(tb.totalDebits) - toBigCents(tb.totalCredits);
  const off = difference < 0n ? -difference : difference;
  return (
    <>
      {off === 0n ? null : <p role="alert" className="mb-report__warning">{`Out of balance by ${formatCents(off)}`}</p>}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard-scrollable (WCAG 2.1.1) */}
      <section className="mb-report__scroll" aria-label="Trial balance, scrollable" tabIndex={0}>
        <table className="mb-report-table mb-report-table--tb mb-report-table--dense" aria-label="Trial balance">
          <thead>
            <tr>
              {TB_HEADERS.map(([label, modifier]) => (
                <th key={label} scope="col" className={`mb-report-cell mb-report-cell--head ${modifier}`}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tb.rows.map((r) => (
              <tr key={r.ledgerId} className="mb-report-table__row">
                <td className="mb-report-cell mb-report-cell--code">{r.sortCode}</td>
                <th scope="row" className="mb-report-cell mb-report-cell--name">
                  {r.name}
                </th>
                <td className="mb-report-cell mb-num">
                  {toBigCents(r.debitCents) === 0n ? "" : formatCents(r.debitCents)}
                </td>
                <td className="mb-report-cell mb-num">
                  {toBigCents(r.creditCents) === 0n ? "" : formatCents(r.creditCents)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="mb-report-table__row mb-report-table__row--summary mb-report-table__row--computed">
              <th scope="row" colSpan={2} className="mb-report-cell mb-report-cell--name">
                Total
              </th>
              <td className="mb-report-cell mb-num">{formatCents(tb.totalDebits)}</td>
              <td className="mb-report-cell mb-num">{formatCents(tb.totalCredits)}</td>
            </tr>
          </tfoot>
        </table>
      </section>
    </>
  );
}
