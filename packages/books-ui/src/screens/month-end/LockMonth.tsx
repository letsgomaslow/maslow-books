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
  onOpen: (dialog: LockDialog) => void;
}

/** The lock status and its buttons: the close checklist and close dialog, and Reopen once a month is locked. */
export function MonthCloseSection({ company, readOnly, onOpen }: MonthCloseProps) {
  return (
    <section className="mb-settings__section" aria-label="Lock a month">
      <p className="mb-settings__text">{lockedText(company)}</p>
      <div className="mb-settings__actions">
        {readOnly ? (
          <Button onClick={() => onOpen("close")}>View close checklist</Button>
        ) : (
          <>
            <Button variant="primary" onClick={() => onOpen("close")}>
              Close books through…
            </Button>
            {company.closeDate ? <Button onClick={() => onOpen("reopen")}>Reopen period</Button> : null}
          </>
        )}
      </div>
    </section>
  );
}
