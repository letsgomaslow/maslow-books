import { useId } from "react";
import { Link } from "react-router";
import { useYearEnd } from "../../api/hooks";
import type { IsoDate, OwnerPayFacts, YearEndChecklist, YearEndItem } from "../../api/types";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatCents } from "../../format/money";
import { PackageButton } from "./PackageDialog";
import { TaxYearPicker, useTaxYear } from "./TaxYearPicker";

/** "Done" / "To do", with the glyph for sighted readers only: the status is the word. */
function Status({ ok }: { ok: boolean }) {
  return (
    <span className={`mb-year-end__status mb-year-end__status--${ok ? "ok" : "todo"}`}>
      <span aria-hidden="true">{ok ? "✓" : "✗"}</span> {ok ? "Done" : "To do"}
    </span>
  );
}

/** One check: its status, its label (a link to where it is fixed), what it found, and an amount when there is one. */
function ItemRow({ item }: { item: YearEndItem }) {
  const amount = item.amountCents !== null && item.amountCents !== "0" ? `$${formatCents(item.amountCents)}` : null;
  return (
    <li className="mb-year-end__item">
      <Status ok={item.ok} />
      <div className="mb-year-end__text">
        <Link to={item.link}>{item.label}</Link>
        <span className="mb-tax__line-note">{item.detail}</span>
      </div>
      {amount ? <span className="mb-year-end__amount">{amount}</span> : null}
    </li>
  );
}

/** The summary line: ready, or how many checks are left. */
function readyText(c: YearEndChecklist): string {
  if (c.ready) return `The books for ${c.taxYear} are ready for your tax professional.`;
  const left = c.items.filter((i) => !i.ok).length;
  return `${left} of ${c.items.length} checks still to do for ${c.taxYear}.`;
}

/** The checklist body, once loaded. */
function YearEndChecklistView({ checklist }: { checklist: YearEndChecklist }) {
  return (
    <section className="mb-tax__section" aria-label={`Year-end checklist for ${checklist.taxYear}`}>
      <p className="mb-year-end__summary">{readyText(checklist)}</p>
      <ul className="mb-year-end__list">
        {checklist.items.map((i) => (
          <ItemRow key={i.key} item={i} />
        ))}
      </ul>
    </section>
  );
}

/** S corporations: officer salary and distributions from the books, as facts and questions (never a check). */
function OwnerPay({ facts }: { facts: OwnerPayFacts }) {
  const kind = { salary: "Salary", distribution: "Distributions" } as const;
  const titleId = useId();
  return (
    <section className="mb-tax__section" aria-labelledby={titleId}>
      <h2 id={titleId} className="mb-section-title">
        {facts.title}
      </h2>
      {facts.lines.map((line) => (
        <p key={line} className="mb-year-end__fact">
          {line}
        </p>
      ))}
      {facts.ledgers.length > 0 ? (
        <table className="mb-report-table mb-tax__table" aria-label="Salary and distributions by account">
          <thead>
            <tr>
              <th scope="col" className="mb-report-cell mb-report-cell--head">
                Ledger
              </th>
              <th scope="col" className="mb-report-cell mb-report-cell--head">
                Amount
              </th>
            </tr>
          </thead>
          <tbody>
            {facts.ledgers.map((l) => (
              <tr key={l.ledgerId} className="mb-report-table__row">
                <td className="mb-report-cell">{`${l.name} (${kind[l.kind]})`}</td>
                <td className="mb-report-cell">{`$${formatCents(l.amountCents)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <ul aria-label="Questions for your tax professional" className="mb-year-end__questions">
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
  const { year, setYear, years } = useTaxYear(today);
  const checklist = useYearEnd(year);
  const data = checklist.isPlaceholderData ? undefined : checklist.data;
  return (
    <div className="mb-report mb-tax">
      <PageHeader
        title={`Year end ${year}`}
        subtitle="Everything your tax professional needs for the year, in one file."
        actions={
          data ? (
            <PackageButton taxYear={data.taxYear} ready={data.ready} toDo={data.items.filter((i) => !i.ok).length} />
          ) : null
        }
      />
      <div className="mb-report__controls">
        <TaxYearPicker years={years} value={year} onChange={setYear} />
      </div>
      <ErrorAlert message={checklist.error ? `Could not load the checklist: ${checklist.error.message}` : null} />
      {!data && !checklist.error ? <p className="mb-report__loading">Loading the checklist…</p> : null}
      {data ? <YearEndChecklistView checklist={data} /> : null}
      {data?.ownerPay ? <OwnerPay facts={data.ownerPay} /> : null}
    </div>
  );
}
