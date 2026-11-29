import { useId } from "react";
import type { Company } from "../../api/types";
import { Button } from "../../components/Button";
import { formatDate } from "../../format/date";

export type LockDialog = "close" | "reopen";

/** What the page says first: nothing locked yet, or the date the books are locked through. */
const lockedText = (company: Company): string =>
  company.closeDate
    ? `Locked through ${formatDate(company.closeDate, "long")}. Transactions on or before this date can't change. To correct one, use Fix in a later month.`
    : "No month is locked yet. Lock a month once it matches the bank and nothing is left to fix.";

interface MonthCloseProps {
  company: Company;
  readOnly: boolean;
  /** The month the page offers to lock (`October`), or null when there is no single month. */
  month: string | null;
  onOpen: (dialog: LockDialog) => void;
}

/** The lock status and its buttons: the checklist and the lock dialog, and Unlock once a month is locked. */
export function MonthCloseSection({ company, readOnly, month, onOpen }: MonthCloseProps) {
  const headingId = useId();
  return (
    <section className="mb-settings__section" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        What's locked
      </h2>
      <p className="mb-settings__text">{lockedText(company)}</p>
      <div className="mb-settings__actions">
        {readOnly ? (
          <Button onClick={() => onOpen("close")}>See what's left before locking</Button>
        ) : (
          <>
            <Button variant="primary" onClick={() => onOpen("close")}>
              {month ? `Lock ${month}` : "Lock through…"}
            </Button>
            {company.closeDate ? <Button onClick={() => onOpen("reopen")}>Unlock</Button> : null}
          </>
        )}
      </div>
    </section>
  );
}
