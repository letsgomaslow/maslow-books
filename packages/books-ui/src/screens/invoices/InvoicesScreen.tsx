import { useId, useState } from "react";
import { useInvoices } from "../../api/hooks";
import type { InvoiceRow, IsoDate } from "../../api/types";
import { Badge } from "../../components/Badge";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { formatDate, todayIso } from "../../format/date";
import { formatCents, sumCents } from "../../format/money";
import { type InvoiceStatus, inTab, invoiceStatus } from "./invoiceStatus";

type TabId = "all" | "open" | "paid" | "overdue";
const TABS: { id: TabId; label: string }[] = [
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

/** Imported invoices (read-only; editing is Plan 3) by status tab, with a per-customer summary. */
export function InvoicesScreen({ today }: { today?: IsoDate }) {
  const now = today ?? todayIso();
  const invoices = useInvoices();
  const [tab, setTab] = useState<TabId>("all");
  const all = invoices.data ?? NO_INVOICES;
  const withStatus: Row[] = all.map((inv) => ({ inv, status: invoiceStatus(inv, now) }));
  const content = () => {
    if (invoices.error) {
      return <ErrorAlert message={`Could not load invoices: ${invoices.error.message}`} />;
    }
    if (invoices.isPending) return <p className="mb-report__loading">Loading invoices…</p>;
    const rows = withStatus.filter((r) => inTab(tab, r.status.kind));
    if (rows.length === 0) return <EmptyState title="No invoices here" />;
    return <InvoiceTable rows={rows} />;
  };
  if (invoices.data && all.length === 0) {
    return (
      <div className="mb-report">
        <PageHeader title="Invoices" meta="Read-only: imported from Mercury" />
        <EmptyState title="No invoices" description="Invoices imported from Mercury Books appear here." />
      </div>
    );
  }
  return (
    <div className="mb-report">
      <PageHeader title="Invoices" meta="Read-only: imported from Mercury" />
      <Tabs
        label="Invoice status"
        value={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={TABS.map((t) => ({
          ...t,
          count: invoices.data ? withStatus.filter((r) => inTab(t.id, r.status.kind)).length : undefined,
          content: t.id === tab ? content() : null,
        }))}
      />
      {all.length > 0 ? <CustomerSummary rows={withStatus} /> : null}
    </div>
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

function InvoiceTable({ rows }: { rows: Row[] }) {
  return (
    <table className="mb-journal" aria-label="Invoices">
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
        {rows.map(({ inv, status }) => (
          <tr key={inv.id}>
            <th scope="row">{inv.number ?? "—"}</th>
            <td>{inv.customerName ?? "—"}</td>
            <td className="mb-journal__date">{dateCell(inv.issueDate)}</td>
            <td className="mb-journal__date">{dateCell(inv.dueDate)}</td>
            <td className="mb-num">{formatCents(inv.amountCents)}</td>
            <td className="mb-num">{formatCents(inv.paidCents)}</td>
            <td className="mb-num">{formatCents(inv.balanceCents)}</td>
            <td>
              <Badge tone={status.tone}>{status.label}</Badge>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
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
      <table className="mb-journal" aria-label="Customers">
        <thead>
          <tr>
            <th scope="col">Customer</th>
            <th scope="col" className="mb-num">
              Invoices
            </th>
            <th scope="col" className="mb-num">
              Open balance
            </th>
          </tr>
        </thead>
        <tbody>
          {customerTotals(rows).map((c) => (
            <tr key={c.key}>
              <th scope="row">{c.name}</th>
              <td className="mb-num">{c.count}</td>
              <td className="mb-num">{formatCents(c.openCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
