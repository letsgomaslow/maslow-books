import { useReconciliationRegister } from "../../api/hooks";
import type { ReconcileRegister, ReconciliationPeriod } from "../../api/types";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { useOpenEntry } from "../reports/useOpenEntry";

export interface RegisterTableProps {
  sourceAccountId: string;
  period: ReconciliationPeriod;
}

const cell = "mb-report-cell";

/** The balance at the start, every line of the period with its running balance, and the balance at the end. */
function RegisterRows({ register }: { register: ReconcileRegister }) {
  const openEntry = useOpenEntry();
  return (
    <tbody>
      <tr className="mb-report-table__row">
        <td className={cell}>{formatDate(register.startDate, "short")}</td>
        <td className={`${cell} mb-stack__lead`}>Balance at the start</td>
        <td className={cell} />
        <td className={`${cell} mb-num`} data-label="Balance">
          {formatCents(register.openingCents)}
        </td>
      </tr>
      {register.lines.map((line) => (
        // An entry can hold two lines on one ledger; each line moves the running balance by its own amount.
        <tr key={`${line.entryId}:${line.amountCents}:${line.runningCents}`} className="mb-report-table__row">
          <td className={cell}>{formatDate(line.date, "short")}</td>
          <td className={`${cell} mb-stack__lead`}>
            <button type="button" className="mb-recon__link" onClick={() => void openEntry(line.entryId)}>
              {line.description || "(no description)"}
            </button>
          </td>
          <td className={`${cell} mb-num mb-stack__end`}>{formatCents(line.amountCents, { sign: "always" })}</td>
          <td className={`${cell} mb-num`} data-label="Balance">
            {formatCents(line.runningCents)}
          </td>
        </tr>
      ))}
      <tr className="mb-report-table__row">
        <td className={cell}>{formatDate(register.endDate, "short")}</td>
        <td className={`${cell} mb-stack__lead`}>Books balance at the end</td>
        <td className={cell} />
        <td className={`${cell} mb-num`} data-label="Balance">
          {formatCents(register.closingCents)}
        </td>
      </tr>
    </tbody>
  );
}

/**
 * The period's register: every line on the account, bank rows and lines with no bank row alike, running from the
 * balance at the start to the books balance the statement is compared with. A line opens its transaction.
 */
export function RegisterTable({ sourceAccountId, period }: RegisterTableProps) {
  const query = useReconciliationRegister(sourceAccountId, period.endDate);
  const register = query.data?.endDate === period.endDate ? query.data : undefined;
  // Another period's register isn't this one's: it counts as no data.
  const load = loadState({ data: register, error: query.error });
  if (load.kind === "failed") return <ErrorAlert message={`Could not load the register: ${load.error.message}`} />;
  if (!register) return <p className="mb-report__loading">Loading the register…</p>;
  return (
    <section className="mb-recon__register" aria-label="Register">
      <table
        className="mb-report-table mb-tax__table mb-stack"
        aria-label={`Register, ${formatDate(period.endDate, "long")}`}
      >
        <thead>
          <tr>
            {["Date", "Description", "Amount", "Balance"].map((h) => (
              <th key={h} scope="col" className={`${cell} mb-report-cell--head`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <RegisterRows register={register} />
      </table>
      {register.truncated ? (
        <p className="mb-report__note">
          This period has more lines than shown here. The closing balance includes them all.
        </p>
      ) : null}
    </section>
  );
}
