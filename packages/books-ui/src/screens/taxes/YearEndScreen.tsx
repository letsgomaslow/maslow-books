import { useId } from "react";
import { Link } from "react-router";
import { useAccountantWords, useYearEnd } from "../../api/hooks";
import type { IsoDate, OwnerPayFacts, YearEndChecklist, YearEndItem } from "../../api/types";
import { CategorizeLink } from "../../components/CategorizeLink";
import { ErrorAlert } from "../../components/ErrorAlert";
import { screenError } from "../../components/loadState";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatCents } from "../../format/money";
import { PackageButton } from "./PackageDialog";
import { TaxYearPicker, useTaxYear } from "./TaxYearPicker";

/**
 * "Done" / "To do" / "Needs a look" (passing, but payees nobody has checked yet), with the glyph for sighted readers
 * only: the status is the word.
 */
function Status({ item }: { item: YearEndItem }) {
  const look = item.ok && item.look;
  const tone = look ? "look" : item.ok ? "ok" : "todo";
  const glyph = look ? "!" : item.ok ? "✓" : "✗";
  const word = look ? "Needs a look" : item.ok ? "Done" : "To do";
  return (
    <span className={`mb-year-end__status mb-year-end__status--${tone}`}>
      <span aria-hidden="true">{glyph}</span> {word}
    </span>
  );
}

/** What a failing row offers beyond its label link: lock the year (D6), or categorize what is uncategorized (A10). */
function RowAction({ item, taxYear }: { item: YearEndItem; taxYear: number }) {
  if (item.ok) return null;
  const to = `${taxYear}-12-31`;
  if (item.key === "closed") {
    return (
      <Link className="mb-button mb-button--secondary mb-button--sm" to={`/month-end/lock?date=${to}`}>
        {`Lock through Dec 31, ${taxYear}`}
      </Link>
    );
  }
  if (item.key === "uncategorized") return <CategorizeLink from={`${taxYear}-01-01`} to={to} />;
  return null;
}

/** One check: its status, its label (a link to where it is fixed), what it found, and an amount when there is one. */
function ItemRow({ item, taxYear }: { item: YearEndItem; taxYear: number }) {
  const amount = item.amountCents !== null && item.amountCents !== "0" ? `$${formatCents(item.amountCents)}` : null;
  return (
    <li className="mb-year-end__item">
      <Status item={item} />
      <div className="mb-year-end__text">
        <Link to={item.link}>{item.label}</Link>
        <span className="mb-tax__line-note">{item.detail}</span>
        <RowAction item={item} taxYear={taxYear} />
      </div>
      {amount ? <span className="mb-year-end__amount">{amount}</span> : null}
    </li>
  );
}

/** The summary line: ready, or how many checks are left. */
function readyText(c: YearEndChecklist, who: string): string {
  if (c.ready) return `The books for ${c.taxYear} are ready for ${who}.`;
  const left = c.items.filter((i) => !i.ok).length;
  return `${left} of ${c.items.length} checks still to do for ${c.taxYear}.`;
}

/** The checklist body, once loaded. */
function YearEndChecklistView({ checklist }: { checklist: YearEndChecklist }) {
  const { who } = useAccountantWords();
  return (
    <section className="mb-tax__section" aria-label={`Year-end checklist for ${checklist.taxYear}`}>
      <p className="mb-year-end__summary">{readyText(checklist, who)}</p>
      <ul className="mb-year-end__list">
        {checklist.items.map((i) => (
          <ItemRow key={i.key} item={i} taxYear={checklist.taxYear} />
        ))}
      </ul>
    </section>
  );
}

/** S corporations: officer salary and distributions from the books, as facts and questions (never a check). */
function OwnerPay({ facts }: { facts: OwnerPayFacts }) {
  const { who } = useAccountantWords();
  const kind = { salary: "Salary", distribution: "Distributions" } as const;
  const titleId = useId();
  return (
    <section className="mb-tax__section" aria-labelledby={titleId}>
      {/* The core's title stays generic for the package's README (ruling T25); on screen it names the accountant. */}
      <h2 id={titleId} className="mb-section-title">
        {`Year-end questions for ${who}`}
      </h2>
      {facts.lines.map((line) => (
        <p key={line} className="mb-year-end__fact">
          {line}
        </p>
      ))}
      {facts.ledgers.length > 0 ? (
        <StackTable
          className="mb-report-table mb-tax__table mb-stack"
          aria-label="Salary and distributions by category"
        >
          <StackHead>
            <StackRow>
              <StackTh scope="col" className="mb-report-cell mb-report-cell--head">
                Category
              </StackTh>
              <StackTh scope="col" className="mb-report-cell mb-report-cell--head">
                Amount
              </StackTh>
            </StackRow>
          </StackHead>
          <StackBody>
            {facts.ledgers.map((l) => (
              <StackRow key={l.ledgerId} className="mb-report-table__row">
                <StackCell className="mb-report-cell mb-stack__lead">{`${l.name} (${kind[l.kind]})`}</StackCell>
                <StackCell className="mb-report-cell mb-stack__end">{`$${formatCents(l.amountCents)}`}</StackCell>
              </StackRow>
            ))}
          </StackBody>
        </StackTable>
      ) : null}
      <ul aria-label={`Questions for ${who}`} className="mb-year-end__questions">
        {facts.questions.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ul>
    </section>
  );
}

/**
 * What's left before a tax year's books are tax-ready: each check with its status as text, what it found, and a link
 * to where it is fixed; for an S corporation, the owner-pay facts below it. The CPA package downloads from here
 * whether or not the year is ready (labelled so when it isn't). The year comes from the picker (`?year=`).
 */
export function YearEndScreen({ today }: { today?: IsoDate }) {
  const { who } = useAccountantWords();
  const { year, setYear, years } = useTaxYear(today);
  const checklist = useYearEnd(year);
  const data = checklist.isPlaceholderData ? undefined : checklist.data;
  const failed = screenError({ data, error: checklist.error });
  return (
    <div className="mb-report mb-tax">
      <PageHeader
        title="Send to your accountant"
        classicTitle="Year end"
        subtitle={`Everything ${who} needs for the year, in one file.`}
        actions={
          data ? (
            <PackageButton taxYear={data.taxYear} ready={data.ready} toDo={data.items.filter((i) => !i.ok).length} />
          ) : null
        }
      />
      <div className="mb-report__controls">
        <TaxYearPicker years={years} value={year} onChange={setYear} />
      </div>
      <ErrorAlert message={failed ? `Could not load the checklist: ${failed.message}` : null} />
      {!data && !failed ? <p className="mb-report__loading">Loading the checklist…</p> : null}
      {data ? <YearEndChecklistView checklist={data} /> : null}
      {data?.ownerPay ? <OwnerPay facts={data.ownerPay} /> : null}
    </div>
  );
}
