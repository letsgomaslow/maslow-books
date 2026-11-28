import { useReconciliationDifferences } from "../../api/hooks";
import type { IsoDate, ReconcileDifferences, ReconcileSuspect, ReconciliationPeriod } from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { screenError } from "../../components/loadState";
import { SidePanel } from "../../components/SidePanel";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { useOpenEntry } from "../reports/useOpenEntry";
import { SUSPECT_TEXT } from "./reconcileText";

export interface DifferencesPanelProps {
  sourceAccountId: string;
  period: ReconciliationPeriod;
  onClose: () => void;
  /** Shows an earlier period (where the difference started). */
  onGoTo: (endDate: IsoDate) => void;
}

/**
 * Where the difference starts. An opening mismatch, or a run of differing periods that begins here, is "this
 * period"; a statement file's day is that day; an earlier period is named, with a way to go there.
 */
function Start({ d, period, onGoTo }: { d: ReconcileDifferences; period: ReconciliationPeriod } & GoTo) {
  const start = d.firstDivergence;
  if (!start) return null;
  const figures = `Books ${formatCents(start.booksCents)}, statement ${formatCents(start.statementCents)}.`;
  if (start.basis === "runningBalance") {
    return (
      <p>{`The books and the statement file first differ at the end of ${formatDate(start.date, "long")}. ${figures}`}</p>
    );
  }
  if (start.date === period.endDate) return <p>The difference starts in this period.</p>;
  return (
    <div className="mb-recon__start">
      <p>{`The difference starts in the period ending ${formatDate(start.date, "long")}. ${figures}`}</p>
      <Button size="sm" onClick={() => onGoTo(start.date)}>
        Go to that period
      </Button>
    </div>
  );
}

interface GoTo {
  onGoTo: (endDate: IsoDate) => void;
}

/** One row that could explain the difference, with a button per entry (a duplicate has two). */
function SuspectItem({ s }: { s: ReconcileSuspect }) {
  const openEntry = useOpenEntry();
  return (
    <li className="mb-recon__suspect">
      <p className="mb-recon__suspect-kind">{SUSPECT_TEXT[s.kind]}</p>
      <p>
        {`${formatDate(s.date, "long")} · ${s.description || "(no description)"} · `}
        <span className="mb-num">{formatCents(s.amountCents, { sign: "always" })}</span>
      </p>
      <div className="mb-recon__actions">
        {s.entryIds.map((id, i) => (
          <Button key={id} size="sm" variant="ghost" onClick={() => void openEntry(id)}>
            {s.entryIds.length > 1 ? `Open entry ${i + 1} of ${s.entryIds.length}` : "Open entry"}
          </Button>
        ))}
      </div>
    </li>
  );
}

/** What the diff finder found, as evidence: a reversed sign first, then where it starts, then the rows. */
function Findings({ d, period, onGoTo }: { d: ReconcileDifferences; period: ReconciliationPeriod } & GoTo) {
  return (
    <div className="mb-recon__findings">
      {d.signReversed ? (
        <p className="mb-recon__finding">
          The statement shows this balance with the opposite sign. A reversed sign accounts for the whole difference.
        </p>
      ) : null}
      <Start d={d} period={period} onGoTo={onGoTo} />
      {d.differenceCents === null ? (
        <p>This period has no statement yet, so only rows that look booked twice are listed.</p>
      ) : null}
      {d.suspects.length > 0 ? (
        <ul className="mb-recon__suspects" aria-label="Rows that could explain it">
          {d.suspects.map((s) => (
            <SuspectItem key={`${s.kind}-${s.entryIds.join("-")}`} s={s} />
          ))}
        </ul>
      ) : (
        <p>No single row in this period explains the difference.</p>
      )}
    </div>
  );
}

/** "Find the difference": the diff finder for one period, in a side panel (focus trapped, Esc closes). */
export function DifferencesPanel({ sourceAccountId, period, onClose, onGoTo }: DifferencesPanelProps) {
  const query = useReconciliationDifferences(sourceAccountId, period.endDate);
  const failed = screenError(query);
  return (
    <SidePanel open onClose={onClose} title="Find the difference" subtitle={formatDate(period.endDate, "long")}>
      {failed ? <ErrorAlert message={`Could not look for the difference: ${failed.message}`} /> : null}
      {query.data ? (
        <Findings d={query.data} period={period} onGoTo={onGoTo} />
      ) : failed ? null : (
        <p className="mb-report__loading">Looking…</p>
      )}
    </SidePanel>
  );
}
