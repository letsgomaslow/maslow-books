import { useState } from "react";
import { useContractors, usePayees } from "../../api/hooks";
import type { ContractorRow, ContractorSummary, ExclusionReason, IsoDate, MissingItem, Payee } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useFocusHeadingOnClose } from "../../components/focus";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { PayeeCandidates } from "./PayeeCandidates";
import { PayeePanel } from "./PayeePanel";
import { ENTITY_TYPE_LABELS } from "./payeeDraft";
import { TaxYearPicker, useTaxYear } from "./TaxYearPicker";

const MISSING_LABELS: Record<MissingItem, string> = {
  tin: "TIN",
  w9: "W-9",
  address: "address",
  entityType: "entity type",
};

const REASON_LABELS: Record<ExclusionReason, string> = {
  cardPayment: "Card payment",
  paymentApp: "Payment app",
  transfer: "Transfer",
  refund: "Refund netted",
  reversed: "Reversed",
};

/** A row's status as text, in the ruled order (F20): exempt, below threshold, missing items, needs a 1099. */
export function contractorStatus(row: ContractorRow): string {
  if (row.exemptReason === "corporation") return "Exempt: corporation";
  if (!row.needs1099) return "Below threshold";
  if (row.missing.length > 0) return `Missing: ${row.missing.map((m) => MISSING_LABELS[m]).join(", ")}`;
  return "Needs a 1099";
}

/** `200000` → `$2,000`, or with cents when there are any. */
function dollars(cents: string): string {
  const text = formatCents(cents);
  return `$${toBigCents(cents) % 100n === 0n ? text.slice(0, -3) : text}`;
}

/** "File Form 1099-NEC and send copies by Jan 31, 2027 for payments of $2,000 or more in 2026". */
export const dueSentence = (s: ContractorSummary): string =>
  `File Form 1099-NEC and send copies by ${formatDate(s.dueDate, "long")} for payments of ${dollars(s.thresholdCents)} or more in ${s.taxYear}`;

/**
 * Who needs a Form 1099-NEC for a tax year, and what each still needs: the due date and threshold (with the IRS
 * source), each contractor's reportable and excluded payments (reasons as text), and a status. A name opens the
 * payee's details; "Find contractors" lists the year's payees to mark.
 */
export function ContractorsScreen({ today }: { today?: IsoDate }) {
  const { year, setYear, years } = useTaxYear(today);
  const summary = useContractors(year);
  const payees = usePayees();
  const [editing, setEditing] = useState<string | null>(null);
  // A payee re-marked from "Not 1099 contractors" moves to the table, so its trigger is gone: focus the heading.
  useFocusHeadingOnClose(editing);
  const [finding, setFinding] = useState(false);
  const data = summary.isPlaceholderData ? undefined : summary.data;
  const payee = payees.data?.find((p) => p.id === editing);
  return (
    <div className="mb-report mb-tax">
      <PageHeader
        title="1099 contractors"
        actions={
          <Button size="sm" onClick={() => setFinding(true)}>
            Find contractors
          </Button>
        }
      />
      <div className="mb-report__controls">
        <TaxYearPicker years={years} value={year} onChange={setYear} />
      </div>
      <ErrorAlert message={summary.error ? `Could not load the contractors: ${summary.error.message}` : null} />
      <ErrorAlert message={payees.error ? `Could not load the payees: ${payees.error.message}` : null} />
      {!data && !summary.error ? <p className="mb-report__loading">Loading contractors…</p> : null}
      {data ? <SummaryBody summary={data} onEdit={setEditing} /> : null}
      <NotContractors payees={payees.data ?? []} onEdit={setEditing} />
      {payee ? <PayeePanel payee={payee} onClose={() => setEditing(null)} /> : null}
      {finding ? <PayeeCandidates year={year} onClose={() => setFinding(false)} /> : null}
    </div>
  );
}

function SummaryBody({ summary, onEdit }: { summary: ContractorSummary; onEdit: (payeeId: string) => void }) {
  return (
    <>
      <div className="mb-tax-note" role="note">
        <p>
          {dueSentence(summary)}{" "}
          <a href={summary.thresholdSource} target="_blank" rel="noreferrer">
            IRS source (opens in a new tab)
          </a>
        </p>
        {summary.dueNote ? <p>{summary.dueNote}</p> : null}
        {summary.thresholdNote ? <p className="mb-tax-note__caveat">{summary.thresholdNote}</p> : null}
      </div>
      {summary.rows.length === 0 ? (
        <p className="mb-report__note">No 1099 contractors yet. Use Find contractors to mark the people you paid.</p>
      ) : (
        <ContractorTable rows={summary.rows} onEdit={onEdit} />
      )}
    </>
  );
}

const HEADERS = ["Name", "Entity type", "TIN", "W-9", "Reportable", "Excluded", "Status"] as const;

function ContractorTable({ rows, onEdit }: { rows: ContractorRow[]; onEdit: (payeeId: string) => void }) {
  return (
    <table className="mb-report-table mb-tax__table" aria-label="1099 contractors">
      <thead>
        <tr>
          {HEADERS.map((h) => (
            <th key={h} scope="col" className="mb-report-cell mb-report-cell--head">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.payeeId} className="mb-report-table__row">
            <td className="mb-report-cell">
              <button type="button" className="mb-tax__name" onClick={() => onEdit(r.payeeId)}>
                {r.name}
              </button>
            </td>
            <td className="mb-report-cell">{r.entityType ? ENTITY_TYPE_LABELS[r.entityType] : "Not set"}</td>
            <td className="mb-report-cell">{r.tinMasked ?? "Not on file"}</td>
            <td className="mb-report-cell">{r.w9ReceivedOn ? formatDate(r.w9ReceivedOn, "long") : "Not received"}</td>
            <td className="mb-report-cell mb-num">{formatCents(r.reportableCents)}</td>
            <td className="mb-report-cell mb-num">
              <span>{formatCents(r.excludedCents)}</span>
              {r.exclusions.length > 0 ? (
                <span className="mb-tax__line-note">
                  {r.exclusions.map((e) => `${REASON_LABELS[e.reason]} ${formatCents(e.amountCents)}`).join("; ")}
                </span>
              ) : null}
            </td>
            <td className="mb-report-cell">{contractorStatus(r)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Payees the owner marked as not 1099 contractors: their payee keys stay theirs (so they don't come back as
 * candidates), and here they can be opened and marked again. Collapsed by default.
 */
function NotContractors({ payees, onEdit }: { payees: Payee[]; onEdit: (payeeId: string) => void }) {
  const others = payees.filter((p) => !p.is1099 && !p.archived);
  if (others.length === 0) return null;
  return (
    <details className="mb-tax__others">
      <summary>{`Not 1099 contractors (${others.length})`}</summary>
      <ul className="mb-payee-keys" aria-label="Not 1099 contractors">
        {others.map((p) => (
          <li key={p.id}>
            <button type="button" className="mb-tax__name" onClick={() => onEdit(p.id)}>
              {p.name}
            </button>
            <span className="mb-tax__line-note">{p.aliasKeys.join(", ")}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
