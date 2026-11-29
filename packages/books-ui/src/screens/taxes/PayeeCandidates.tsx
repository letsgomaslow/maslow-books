import { useRef } from "react";
import { usePayeeCandidates, useSavePayee } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { PayeeCandidate } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { SidePanel } from "../../components/SidePanel";
import { useToast } from "../../components/Toast";
import { formatCents } from "../../format/money";
import { titleCase } from "./payeeDraft";

/**
 * "Find contractors": the year's payees (by payee key) not yet marked, largest total first, from expense payments
 * only. "Mark as contractor" creates a 1099 payee named after the key, with that key; its row then leaves the list, so
 * focus moves to the list itself (still inside the panel: Tab and Esc keep working).
 */
export function PayeeCandidates({ year, onClose }: { year: number; onClose: () => void }) {
  const candidates = usePayeeCandidates(year);
  const save = useSavePayee();
  const toast = useToast();
  const { readOnly } = useCompany();
  const listRef = useRef<HTMLElement>(null);
  const mark = (c: PayeeCandidate) => {
    const name = titleCase(c.aliasKey);
    save.mutate(
      { input: { name, is1099: true, aliasKeys: [c.aliasKey] } },
      {
        onSuccess: () => {
          toast.show(`${name} marked as a contractor`, { tone: "success" });
          listRef.current?.focus();
        },
      },
    );
  };
  const rows = candidates.data ?? [];
  return (
    <SidePanel
      open
      onClose={onClose}
      title="Find contractors"
      subtitle={`Who you paid in ${year}, largest first`}
      width={720}
    >
      <section ref={listRef} tabIndex={-1} aria-label="Payees to review">
        {candidates.isPending ? <p className="mb-report__loading">Loading…</p> : null}
        <ErrorAlert message={candidates.error?.message ?? save.error?.message} />
        {candidates.data && rows.length === 0 ? (
          <p className="mb-report__note">{`No unmarked payees in ${year}.`}</p>
        ) : null}
        {rows.length > 0 ? (
          <table className="mb-report-table mb-tax__table mb-stack" aria-label="Payees">
            <thead>
              <tr>
                {["Payee", "Payments", "Total", ""].map((h) => (
                  <th key={h || "action"} scope="col" className="mb-report-cell mb-report-cell--head">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.aliasKey} className="mb-report-table__row">
                  <td className="mb-report-cell mb-tax__label mb-stack__lead">
                    {titleCase(c.aliasKey)}
                    <span className="mb-tax__line-note">{c.sampleDescription}</span>
                  </td>
                  <td className="mb-report-cell mb-num" data-label="Payments">
                    {c.payments}
                  </td>
                  <td className="mb-report-cell mb-num mb-stack__end">{formatCents(c.totalCents)}</td>
                  <td className="mb-report-cell">
                    <Button
                      size="sm"
                      disabled={readOnly || save.isPending}
                      aria-label={`Mark ${titleCase(c.aliasKey)} as contractor`}
                      onClick={() => mark(c)}
                    >
                      Mark as contractor
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </section>
    </SidePanel>
  );
}
