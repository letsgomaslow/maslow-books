import { useState } from "react";
import { useJournalEntries } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { IsoDate, JournalFilter, JournalRow, LedgerType } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { EmptyState, emptyCase } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useFocusHeadingOnClose } from "../../components/focus";
import { loadState } from "../../components/loadState";
import { SidePanel, useSidePanelParam } from "../../components/SidePanel";
import { PageHeader } from "../../components/shell/PageHeader";
import { useUrlPeriod } from "../../components/shell/period";
import { Tabs } from "../../components/Tabs";
import { formatDate, todayIso } from "../../format/date";
import { formatCents } from "../../format/money";
import { LEDGER_TYPES } from "../chart/ledgerOptions";
import { isCorrection } from "./correction";
import { EntryDetailPanel } from "./EntryDetailPanel";
import { JournalEntryForm } from "./JournalEntryForm";

type TabId = "all" | LedgerType;
const TABS: { id: TabId; label: string }[] = [
  { id: "all", label: "All" },
  ...LEDGER_TYPES.map((t) => ({ id: t.type, label: t.plural })),
];
/** Manual entries and prior-period corrections; imported and bank entries live on Transactions. */
const SOURCES = ["manual", "correction"];
const PAGE_SIZE = 500;
const NO_ROWS: JournalRow[] = [];

/**
 * Journal entries: manual entries and corrections in the period, by ledger-type tab. `?entry=<id>` opens any
 * entry's panel (reports and tasks link here); New journal entry opens `JournalEntryForm`.
 */
export function JournalEntriesScreen({ today }: { today?: IsoDate }) {
  const now = today ?? todayIso();
  const { readOnly } = useCompany();
  const period = useUrlPeriod("thisYear", now);
  const [tab, setTab] = useState<TabId>("all");
  const filter: JournalFilter = {
    creationSources: SOURCES,
    ledgerType: tab === "all" ? undefined : tab,
    from: period.from,
    to: period.to,
    limit: PAGE_SIZE,
  };
  const journal = useJournalEntries(filter);
  const panel = useSidePanelParam("entry");
  const [creating, setCreating] = useState(false);
  useFocusHeadingOnClose(panel.value);
  const total = journal.data?.total;
  return (
    <div className="mb-report">
      <PageHeader
        title="Journal entries"
        subtitle="Every transaction as debits and credits. For your accountant."
        meta={total === undefined ? undefined : `${total} ${total === 1 ? "entry" : "entries"}`}
        actions={
          readOnly ? null : (
            <Button variant="primary" size="lg" onClick={() => setCreating(true)}>
              New journal entry
            </Button>
          )
        }
      />
      <Tabs
        label="Ledger type"
        value={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={TABS.map((t) => ({
          ...t,
          content:
            t.id === tab ? (
              <JournalList
                journal={journal}
                onOpen={panel.open}
                period={{ from: period.from, to: period.to }}
                onClearFilters={t.id === "all" ? null : () => setTab("all")}
              />
            ) : null,
        }))}
      />
      <EntryDetailPanel key={panel.value ?? ""} entryId={panel.value} onClose={panel.close} />
      <SidePanel open={creating && !readOnly} onClose={() => setCreating(false)} title="New journal entry" width={820}>
        <JournalEntryForm defaultDate={now} onSaved={() => setCreating(false)} onCancel={() => setCreating(false)} />
      </SidePanel>
    </div>
  );
}

function JournalList({
  journal,
  onOpen,
  period,
  onClearFilters,
}: {
  journal: ReturnType<typeof useJournalEntries>;
  onOpen: (id: string) => void;
  period: { from: IsoDate; to: IsoDate };
  /** The ledger-type tab is the one filter: Clear filters goes back to All. */
  onClearFilters: (() => void) | null;
}) {
  const load = loadState(journal);
  if (load.kind === "failed") {
    return <ErrorAlert message={`Could not load journal entries: ${load.error.message}`} />;
  }
  if (load.kind === "loading") return <p className="mb-report__loading">Loading journal entries…</p>;
  const rows = journal.data?.rows ?? NO_ROWS;
  if (rows.length === 0) return <EmptyJournal period={period} onClearFilters={onClearFilters} />;
  const total = journal.data?.total ?? rows.length;
  return (
    <>
      {total > rows.length ? (
        <p className="mb-report__note">{`Showing the newest ${rows.length} of ${total} entries; narrow the period to see the rest.`}</p>
      ) : null}
      <JournalTable rows={rows} onOpen={onOpen} />
    </>
  );
}

/** Nothing listed: the business has no entries at all, the tab hid what the period has, or the period is empty. */
function EmptyJournal({
  period,
  onClearFilters,
}: {
  period: { from: IsoDate; to: IsoDate };
  onClearFilters: (() => void) | null;
}) {
  const inPeriod = useJournalEntries({ creationSources: SOURCES, ...period, limit: 1 }, onClearFilters !== null);
  const needAll = onClearFilters === null || inPeriod.data?.total === 0;
  const anywhere = useJournalEntries({ creationSources: SOURCES, limit: 1 }, needAll);
  const count = (q: typeof inPeriod) => ({
    data: q.data?.total,
    error: q.error,
    isPlaceholderData: q.isPlaceholderData,
  });
  const which = emptyCase(onClearFilters !== null, count(inPeriod), count(anywhere));
  if (which === "loading") return <p className="mb-report__loading">Loading journal entries…</p>;
  if (which === "failed") {
    const error = inPeriod.error ?? anywhere.error;
    return (
      <ErrorAlert
        message={error ? `Could not load journal entries: ${error.message}` : "Could not load journal entries."}
      />
    );
  }
  if (which === "filters" && onClearFilters) {
    return (
      <EmptyState
        message="No entries match these filters."
        action={{ label: "Clear filters", onClick: onClearFilters }}
      />
    );
  }
  if (which === "period") return <EmptyState message="No entries in this period." />;
  return <EmptyState message="No entries yet. They appear as transactions are added." />;
}

const HEADERS = [
  ["Date", "mb-journal__date"],
  ["Description", ""],
  ["Debit accounts", ""],
  ["Credit accounts", ""],
  ["Amount", "mb-num"],
] as const;

function JournalTable({ rows, onOpen }: { rows: JournalRow[]; onOpen: (id: string) => void }) {
  return (
    // Dense and wide: on a phone it scrolls sideways in its own container, never the page (spec §8.10).
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard-scrollable (WCAG 2.1.1)
    <section className="mb-journal__scroll" aria-label="Journal entries, scrollable" tabIndex={0}>
      <table className="mb-journal" aria-label="Journal entries">
        <thead>
          <tr>
            {HEADERS.map(([label, className]) => (
              <th key={label} scope="col" className={className}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.entryId}>
              <td className="mb-journal__date">{formatDate(r.date, "grid")}</td>
              <th scope="row" className="mb-journal__description">
                <button type="button" className="mb-coa__open" onClick={() => onOpen(r.entryId)}>
                  {r.description || "(no description)"}
                </button>
                {isCorrection(r) ? <Badge tone="warning">Correction</Badge> : null}
              </th>
              <td>{r.debitLedgerNames.join(", ")}</td>
              <td>{r.creditLedgerNames.join(", ")}</td>
              <td className="mb-num">{formatCents(r.amountCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
