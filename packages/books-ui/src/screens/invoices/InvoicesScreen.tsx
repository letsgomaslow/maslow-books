import { useId, useState } from "react";
import { useInvoices, useSyncInvoices } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { InvoiceRow, IsoDate } from "../../api/types";
import { Badge } from "../../components/Badge";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { useSidePanelParam } from "../../components/SidePanel";
import { StackBody, StackCell, StackHead, StackRow, StackTable, StackTh } from "../../components/StackTable";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate, todayIso } from "../../format/date";
import { formatCents, sumCents } from "../../format/money";
import { InvoicePanel } from "./InvoicePanel";
import { type InvoiceStatus, inTab, invoiceStatus } from "./invoiceStatus";
import { SyncInvoicesButton, SyncInvoicesResult, useInvoiceSyncAccess } from "./SyncInvoices";
import { UnmatchedDeposits } from "./UnmatchedDeposits";

type StatusTab = "all" | "open" | "paid" | "overdue";
type TabId = StatusTab | "unmatched";
const TABS: { id: StatusTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "paid", label: "Paid" },
  { id: "overdue", label: "Overdue" },
];
const NO_INVOICES: InvoiceRow[] = [];

interface Row {
  inv: InvoiceRow;
  status: InvoiceStatus;
}

/**
 * Invoices from the bank and the earlier export, by status tab, with a per-customer summary. A row
 * opens its panel (`?invoice=`), where deposits are matched to it. Working books also get "Unmatched deposits" and,
 * with a Mercury connection, "Sync invoices from Mercury".
 */
export function InvoicesScreen({ today }: { today?: IsoDate }) {
  const now = today ?? todayIso();
  const invoices = useInvoices();
  const { readOnly } = useCompany();
  const panel = useSidePanelParam("invoice");
  const sync = useSyncInvoices();
  const access = useInvoiceSyncAccess();
  const all = invoices.data ?? NO_INVOICES;
  const rows: Row[] = all.map((inv) => ({ inv, status: invoiceStatus(inv, now) }));
  const header = (
    <>
      <PageHeader
        title="Invoices"
        subtitle="Invoices you've sent, and whether they've been paid."
        meta={readOnly ? "Read-only: imported from Mercury" : undefined}
        actions={access.canSync ? <SyncInvoicesButton sync={sync} /> : undefined}
      />
      <SyncInvoicesResult sync={sync} access={access} />
    </>
  );
  if (invoices.data && all.length === 0) {
    return (
      <div className="mb-report">
        {header}
        <EmptyState
          message={`No invoices yet. Invoices you send from ${BANK_CONNECTION_NAME} appear here after a sync.`}
        />
      </div>
    );
  }
  return (
    <div className="mb-report">
      {header}
      <InvoiceTabs invoices={invoices} rows={rows} onOpen={panel.open} />
      {all.length > 0 ? <CustomerSummary rows={rows} /> : null}
      <InvoicePanel key={panel.value ?? "closed"} invoiceId={panel.value} onClose={panel.close} today={now} />
    </div>
  );
}

interface InvoiceTabsProps {
  invoices: ReturnType<typeof useInvoices>;
  rows: Row[];
  onOpen: (invoiceId: string) => void;
}

/** The status tabs over the invoice table, then (working books only) "Unmatched deposits". */
function InvoiceTabs({ invoices, rows, onOpen }: InvoiceTabsProps) {
  const { readOnly } = useCompany();
  const [tab, setTab] = useState<TabId>("all");
  const content = (id: StatusTab) => {
    const load = loadState(invoices);
    if (load.kind === "failed") {
      return <ErrorAlert message={`Could not load invoices: ${load.error.message}`} />;
    }
    if (load.kind === "loading") return <p className="mb-report__loading">Loading invoices…</p>;
    const shown = rows.filter((r) => inTab(id, r.status.kind));
    if (shown.length === 0) {
      // Invoices exist (the screen shows its own empty state otherwise), so a status tab that is empty is a filter.
      const clear = { label: "Clear filters", onClick: () => setTab("all") };
      return <EmptyState message="No invoices match these filters." action={clear} />;
    }
    return <InvoiceTable rows={shown} onOpen={onOpen} />;
  };
  const statusTabs = TABS.map((t) => ({
    ...t,
    count: invoices.data ? rows.filter((r) => inTab(t.id, r.status.kind)).length : undefined,
    content: t.id === tab ? content(t.id) : null,
  }));
  const unmatched = {
    id: "unmatched",
    label: "Unmatched deposits",
    content: tab === "unmatched" ? <UnmatchedDeposits /> : null,
  };
  return (
    <Tabs
      label="Invoices by status, and unmatched deposits"
      value={tab}
      onChange={(id) => setTab(id as TabId)}
      tabs={readOnly ? statusTabs : [...statusTabs, unmatched]}
    />
  );
}

const HEADERS = [
  ["Number", ""],
  ["Customer", ""],
  ["Issue date", "mb-journal__date"],
  ["Due date", "mb-journal__date"],
  ["Amount", "mb-num"],
  ["Paid", "mb-num"],
  ["Balance", "mb-num"],
  ["Status", ""],
] as const;

const dateCell = (iso: string | null): string => (iso ? formatDate(iso, "grid") : "—");

/** Mercury Invoicing's status beside the books' badge, unless it says the same. */
function mercuryBeside(inv: InvoiceRow, label: string): string | null {
  return inv.mercuryStatus && inv.mercuryStatus !== label ? `Mercury: ${inv.mercuryStatus}` : null;
}

function InvoiceTable({ rows, onOpen }: { rows: Row[]; onOpen: (invoiceId: string) => void }) {
  return (
    <StackTable className="mb-journal mb-stack" aria-label="Invoices">
      <StackHead>
        <StackRow>
          {HEADERS.map(([label, className]) => (
            <StackTh key={label} scope="col" className={className}>
              {label}
            </StackTh>
          ))}
        </StackRow>
      </StackHead>
      <StackBody>
        {rows.map(({ inv, status }) => (
          <StackRow key={inv.id}>
            <StackTh scope="row" className="mb-stack__lead">
              <button type="button" className="mb-invoices__open" onClick={() => onOpen(inv.id)}>
                {inv.number ?? "No number"}
              </button>
            </StackTh>
            <StackCell>{inv.customerName ?? "—"}</StackCell>
            <StackCell className="mb-journal__date" data-label="Issue date">
              {dateCell(inv.issueDate)}
            </StackCell>
            <StackCell className="mb-journal__date" data-label="Due date">
              {dateCell(inv.dueDate)}
            </StackCell>
            <StackCell className="mb-num" data-label="Amount">
              {formatCents(inv.amountCents)}
            </StackCell>
            <StackCell className="mb-num" data-label="Paid">
              {formatCents(inv.paidCents)}
            </StackCell>
            <StackCell className="mb-num mb-stack__end" data-label="Balance">
              {formatCents(inv.balanceCents)}
            </StackCell>
            <StackCell>
              <Badge tone={status.tone}>{status.label}</Badge>
              {mercuryBeside(inv, status.label) ? (
                <span className="mb-invoices__mercury">{mercuryBeside(inv, status.label)}</span>
              ) : null}
            </StackCell>
          </StackRow>
        ))}
      </StackBody>
    </StackTable>
  );
}

interface CustomerTotal {
  key: string;
  name: string;
  count: number;
  openCents: bigint;
}

/** Per customer: invoice count and the balance still owed on live invoices (not draft or cancelled); most owed first. */
function customerTotals(rows: Row[]): CustomerTotal[] {
  const byKey = new Map<string, Row[]>();
  for (const row of rows) {
    const key = row.inv.customerId ?? row.inv.customerName ?? "";
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }
  return [...byKey.entries()]
    .map(([key, list]) => ({
      key,
      name: list[0]?.inv.customerName ?? "No customer",
      count: list.length,
      openCents: sumCents(list.filter((r) => r.status.kind !== "inactive").map((r) => r.inv.balanceCents)),
    }))
    .sort((a, b) => (a.openCents === b.openCents ? a.name.localeCompare(b.name) : a.openCents > b.openCents ? -1 : 1));
}

function CustomerSummary({ rows }: { rows: Row[] }) {
  const headingId = useId();
  return (
    <section className="mb-invoices__customers" aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-section-title">
        Customers
      </h2>
      <StackTable className="mb-journal mb-stack" aria-label="Customers">
        <StackHead>
          <StackRow>
            <StackTh scope="col">Customer</StackTh>
            <StackTh scope="col" className="mb-num">
              Invoices
            </StackTh>
            <StackTh scope="col" className="mb-num">
              Open balance
            </StackTh>
          </StackRow>
        </StackHead>
        <StackBody>
          {customerTotals(rows).map((c) => (
            <StackRow key={c.key}>
              <StackTh scope="row" className="mb-stack__lead">
                {c.name}
              </StackTh>
              <StackCell className="mb-num" data-label="Invoices">
                {c.count}
              </StackCell>
              <StackCell className="mb-num mb-stack__end" data-label="Open balance">
                {formatCents(c.openCents)}
              </StackCell>
            </StackRow>
          ))}
        </StackBody>
      </StackTable>
    </section>
  );
}
