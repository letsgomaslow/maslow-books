import { Link } from "react-router";
import { Fold } from "../../components/coach/Fold";
import { PageHeader } from "../../components/shell/PageHeader";
import { usePeriodSearch } from "../../components/shell/period";
import { glossaryEntry } from "../../help/glossary";
import { QuickBooksFiles } from "./QuickBooksFiles";

const plainMeaning = (id: string): string => {
  const { meaning } = glossaryEntry(id);
  return typeof meaning === "string" ? meaning : "";
};

/** What each page is for, in plain words: the glossary's wording where it has an entry. */
const FOLDS = [
  {
    name: "Journal entries",
    term: "Journal entries",
    to: "/journal-entries",
    text: "Every transaction as it is recorded behind the scenes, one entry at a time.",
  },
  {
    name: "General ledger",
    term: "General ledger",
    to: "/reports/general-ledger",
    text: "Every transaction, grouped by category, with a running balance.",
  },
  {
    name: "Trial balance",
    term: "Trial balance",
    to: "/reports/trial-balance",
    text: "A check that your books add up: every category's total in one list.",
  },
  {
    name: "Fixes in a later month",
    term: "Prior-period corrections",
    to: "/reports/prior-period-corrections",
    text: plainMeaning("fix-in-a-later-month"),
  },
] as const;

/**
 * For your accountant: the accounting pages, each behind a fold with a plain line and a link that keeps the period.
 * Read-only. The last fold downloads the year's files for QuickBooks.
 */
export function ForYourAccountant() {
  const search = usePeriodSearch();
  return (
    <div className="mb-accountant">
      <PageHeader title="For your accountant" subtitle="The detailed records your accountant may ask for." />
      <div className="mb-accountant__folds">
        {FOLDS.map((f) => (
          <Fold key={f.to} title={f.name} term={f.term}>
            <p className="mb-accountant__text">{f.text}</p>
            <Link to={{ pathname: f.to, search }}>{`Open ${f.name}`}</Link>
          </Fold>
        ))}
        <Fold title="Files for QuickBooks" term="IIF and journal-entry CSV">
          <QuickBooksFiles />
        </Fold>
      </div>
    </div>
  );
}
