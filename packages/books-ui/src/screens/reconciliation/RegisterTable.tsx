import { useReconciliationRegister } from "../../api/hooks";
import type { ReconcileRegister, ReconciliationPeriod } from "../../api/types";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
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
    <StackBody>
      <StackRow className="mb-report-table__row">
        <StackCell className={cell}>{formatDate(register.startDate, "short")}</StackCell>
        <StackCell className={`${cell} mb-stack__lead`}>Balance at the start</StackCell>
        <StackCell className={cell} />
        <StackCell className={`${cell} mb-num`} data-label="Balance">
          {formatCents(register.openingCents)}
        </StackCell>
      </StackRow>
      {register.lines.map((line) => (
        // An entry can hold two lines on one ledger; each line moves the running balance by its own amount.
        <StackRow key={`${line.entryId}:${line.amountCents}:${line.runningCents}`} className="mb-report-table__row">
          <StackCell className={cell}>{formatDate(line.date, "short")}</StackCell>
          <StackCell className={`${cell} mb-stack__lead`}>
            <button type="button" className="mb-recon__link" onClick={() => void openEntry(line.entryId)}>
              {line.description || "(no description)"}
            </button>
          </StackCell>
          <StackCell className={`${cell} mb-num mb-stack__end`}>
            {formatCents(line.amountCents, { sign: "always" })}
          </StackCell>
          <StackCell className={`${cell} mb-num`} data-label="Balance">
            {formatCents(line.runningCents)}
          </StackCell>
        </StackRow>
      ))}
      <StackRow className="mb-report-table__row">
        <StackCell className={cell}>{formatDate(register.endDate, "short")}</StackCell>
        <StackCell className={`${cell} mb-stack__lead`}>Books balance at the end</StackCell>
        <StackCell className={cell} />
        <StackCell className={`${cell} mb-num`} data-label="Balance">
          {formatCents(register.closingCents)}
        </StackCell>
      </StackRow>
    </StackBody>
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
      <StackTable
        className="mb-report-table mb-tax__table mb-stack"
        aria-label={`Register, ${formatDate(period.endDate, "long")}`}
      >
        <StackHead>
          <StackRow>
            {["Date", "Description", "Amount", "Balance"].map((h) => (
              <StackTh key={h} scope="col" className={`${cell} mb-report-cell--head`}>
                {h}
              </StackTh>
            ))}
          </StackRow>
        </StackHead>
        <RegisterRows register={register} />
      </StackTable>
      {register.truncated ? (
        <p className="mb-report__note">
          This period has more lines than shown here. The closing balance includes them all.
        </p>
      ) : null}
    </section>
  );
}
