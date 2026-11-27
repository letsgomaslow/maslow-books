import { type ReactNode, type Ref, useId } from "react";
import type { ReconciliationPeriod } from "../../api/types";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { periodStatusText, SOURCE_TEXT, statusDetail } from "./reconcileText";

/** `Period ending Mar 31, 2026`: the summary region's name. */
export const periodTitle = (p: ReconciliationPeriod): string => `Period ending ${formatDate(p.endDate, "long")}`;

export interface PeriodSummaryProps {
  period: ReconciliationPeriod;
  /** The period's buttons (Unmark, Find the difference). */
  children?: ReactNode;
  /** The heading, focusable from code: where focus goes when the button that had it goes (after Unmark). */
  titleRef?: Ref<HTMLHeadingElement>;
}

/**
 * Statement · Books · Difference for one period, with its status in words and what the numbers show. The books
 * balance is read on the statement's end date (a card statement can end mid-month).
 */
export function PeriodSummary({ period, children, titleRef }: PeriodSummaryProps) {
  const titleId = useId();
  const { statement } = period;
  return (
    <section className="mb-recon__summary" aria-labelledby={titleId}>
      <h2 id={titleId} ref={titleRef} className="mb-section-title" tabIndex={-1}>
        {periodTitle(period)}
      </h2>
      <p className="mb-recon__status" data-status={period.status}>
        <span className="mb-recon__dot" aria-hidden="true" />
        <span className="mb-recon__status-text">{periodStatusText(period)}</span>
      </p>
      <p className="mb-recon__detail">{statusDetail(period)}</p>
      <dl className="mb-recon__figures">
        <div>
          <dt>Statement</dt>
          <dd className="mb-num">{statement ? formatCents(statement.endingCents) : "None yet"}</dd>
          {statement ? <dd className="mb-recon__source">{SOURCE_TEXT[statement.source]}</dd> : null}
        </div>
        <div>
          <dt>Books</dt>
          <dd className="mb-num">{formatCents(period.ledgerCents)}</dd>
          <dd className="mb-recon__source">{`On ${formatDate(period.endDate, "long")}`}</dd>
        </div>
        <div>
          <dt>Difference</dt>
          <dd className="mb-num">
            {period.differenceCents === null
              ? "Needs a statement"
              : formatCents(period.differenceCents, { sign: "always" })}
          </dd>
          <dd className="mb-recon__source">Books minus statement</dd>
        </div>
      </dl>
      {period.locked ? (
        <p className="mb-recon__detail">
          This month is locked. Checking it against the bank is still allowed and changes no transactions.
        </p>
      ) : null}
      {children ? <div className="mb-recon__actions">{children}</div> : null}
    </section>
  );
}
