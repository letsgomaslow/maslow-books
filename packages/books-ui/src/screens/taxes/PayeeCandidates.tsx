import { useRef } from "react";
import { usePayeeCandidates, useSavePayee } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { PayeeCandidate } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { SidePanel } from "../../components/SidePanel";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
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
          <StackTable className="mb-report-table mb-tax__table mb-stack" aria-label="Payees">
            <StackHead>
              <StackRow>
                {["Payee", "Payments", "Total", ""].map((h) => (
                  <StackTh key={h || "action"} scope="col" className="mb-report-cell mb-report-cell--head">
                    {h}
                  </StackTh>
                ))}
              </StackRow>
            </StackHead>
            <StackBody>
              {rows.map((c) => (
                <StackRow key={c.aliasKey} className="mb-report-table__row">
                  <StackCell className="mb-report-cell mb-tax__label mb-stack__lead">
                    {titleCase(c.aliasKey)}
                    <span className="mb-tax__line-note">{c.sampleDescription}</span>
                  </StackCell>
                  <StackCell className="mb-report-cell mb-num" data-label="Payments">
                    {c.payments}
                  </StackCell>
                  <StackCell className="mb-report-cell mb-num mb-stack__end">{formatCents(c.totalCents)}</StackCell>
                  <StackCell className="mb-report-cell">
                    <Button
                      size="sm"
                      disabled={readOnly || save.isPending}
                      aria-label={`Mark ${titleCase(c.aliasKey)} as contractor`}
                      onClick={() => mark(c)}
                    >
                      Mark as contractor
                    </Button>
                  </StackCell>
                </StackRow>
              ))}
            </StackBody>
          </StackTable>
        ) : null}
      </section>
    </SidePanel>
  );
}
