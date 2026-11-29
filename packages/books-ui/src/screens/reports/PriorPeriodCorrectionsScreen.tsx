import { usePriorPeriodCorrections, usePriorPeriodCorrectionsCsvUrl } from "../../api/hooks";
import type { PriorPeriodCorrection } from "../../api/types";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { useOpenEntry } from "./useOpenEntry";

const HEADERS = ["Date", "Correction", "Original", "Note", "Lines"] as const;
const ALL = {};

/** `Meals 40.00; Checking -40.00` (debit-positive, as the entry's lines are). */
const linesText = (c: PriorPeriodCorrection): string =>
  c.lines.map((l) => `${l.ledgerName} ${formatCents(l.amountCents)}`).join("; ");

/** The entry (or, for a held statement row, the row) this correction fixes. */
function Original({ c, open }: { c: PriorPeriodCorrection; open: (id: string) => void }) {
  const text = `${c.originalDate ? formatDate(c.originalDate, "long") : ""} ${c.originalDescription ?? ""}`.trim();
  if (c.originalEntryId) {
    const id = c.originalEntryId;
    return (
      <button type="button" className="mb-tax__name" onClick={() => open(id)} aria-label={`Open the original: ${text}`}>
        {text}
      </button>
    );
  }
  if (c.heldImportRow) return <span>{`Statement row (held): ${text}`}</span>;
  return <span>Not recorded</span>;
}

function CorrectionsTable({ list }: { list: PriorPeriodCorrection[] }) {
  const open = useOpenEntry();
  return (
    // Dense and wide: on a phone it scrolls sideways in its own container, never the page (spec §8.10).
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard-scrollable (WCAG 2.1.1)
    <section className="mb-report__scroll" aria-label="Prior-period corrections, scrollable" tabIndex={0}>
      <table className="mb-report-table mb-report-table--dense mb-tax__table" aria-label="Prior-period corrections">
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
          {list.map((c) => (
            <tr key={c.entryId} className="mb-report-table__row">
              <td className="mb-report-cell">{formatDate(c.date, "long")}</td>
              <td className="mb-report-cell">
                <button
                  type="button"
                  className="mb-tax__name"
                  onClick={() => open(c.entryId)}
                  aria-label={`Open correction of ${formatDate(c.date, "long")}`}
                >
                  Open correction
                </button>
              </td>
              <td className="mb-report-cell mb-tax__label">
                <Original c={c} open={open} />
              </td>
              <td className="mb-report-cell mb-tax__label">{c.note}</td>
              <td className="mb-report-cell mb-tax__rule">{linesText(c)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Every prior-period correction: entries posted in an open period to fix a closed one, each with the entry it
 * corrects (or the held statement row it booked), its note and its lines; both entries open in their panels. CSV
 * export from the server, as the tax summary's.
 */
export function PriorPeriodCorrectionsScreen() {
  const corrections = usePriorPeriodCorrections(ALL);
  const csvUrl = usePriorPeriodCorrectionsCsvUrl()(ALL);
  const data = corrections.isPlaceholderData ? undefined : corrections.data;
  return (
    <div className="mb-report mb-tax">
      <PageHeader
        title="Prior-period corrections"
        subtitle="Corrections to locked months, and the day each was added. For your accountant."
      />
      {csvUrl && data ? (
        <div className="mb-report__controls">
          <div className="mb-report__export">
            <a className="mb-button mb-button--secondary mb-button--sm" href={csvUrl} download>
              Export CSV
            </a>
          </div>
        </div>
      ) : null}
      <ErrorAlert message={corrections.error ? `Could not load the corrections: ${corrections.error.message}` : null} />
      {!data && !corrections.error ? <p className="mb-report__loading">Loading corrections…</p> : null}
      {data && data.length === 0 ? (
        <EmptyState
          title="No prior-period corrections"
          description="A correction appears here when an entry in a closed period is fixed in the open period."
        />
      ) : null}
      {data && data.length > 0 ? <CorrectionsTable list={data} /> : null}
    </div>
  );
}
