import { useId, useState } from "react";
import { useInvoices } from "../../api/hooks";
import type { InvoiceRow, IsoDate } from "../../api/types";
import { Badge, type BadgeTone } from "../../components/Badge";
import { EmptyState } from "../../components/EmptyState";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { formatDate, todayIso } from "../../format/date";
import { formatCents, sumCents, toBigCents } from "../../format/money";

type Status = "open" | "paid" | "overdue";
type TabId = "all" | Status;
const TABS: { id: TabId; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "paid", label: "Paid" },
  { id: "overdue", label: "Overdue" },
];
const STATUS: Record<Status, { label: string; tone: BadgeTone }> = {
  open: { label: "Open", tone: "info" },
  paid: { label: "Paid", tone: "positive" },
  overdue: { label: "Overdue", tone: "negative" },
};
const NO_INVOICES: InvoiceRow[] = [];

/** From the balance, not Mercury's status text: nothing owed is paid; owed past the due date (before today) is overdue. */
export function invoiceStatus(inv: InvoiceRow, today: IsoDate): Status {
  if (toBigCents(inv.balanceCents) === 0n) return "paid";
  return inv.dueDate !== null && inv.dueDate < today ? "overdue" : "open";
}

/** Open includes overdue: both still owe money. */
const inTab = (tab: TabId, status: Status): boolean =>
  tab === "all" || tab === status || (tab === "open" && status === "overdue");

/** Imported invoices (read-only; editing is Plan 3) by status tab, with a per-customer summary. */
export function InvoicesScreen({ today }: { today?: IsoDate }) {
  const now = today ?? todayIso();
  const invoices = useInvoices();
  const [tab, setTab] = useState<TabId>("all");
  const all = invoices.data ?? NO_INVOICES;
  const withStatus = all.map((inv) => ({ inv, status: invoiceStatus(inv, now) }));
  const content = () => {
    if (invoices.error) {
      return <p role="alert" className="mb-report__error">{`Could not load invoices: ${invoices.error.message}`}</p>;
    }
    if (invoices.isPending) return <p className="mb-report__loading">Loading invoices…</p>;
    const rows = withStatus.filter((r) => inTab(tab, r.status));
    if (rows.length === 0) return <EmptyState title="No invoices here" />;
    return <InvoiceTable rows={rows} />;
  };
  return (
    <div className="mb-report">
      <PageHeader title="Invoices" meta="Read-only: imported from Mercury" />
      <Tabs
        label="Invoice status"
        value={tab}
        onChange={(id) => setTab(id as TabId)}
        tabs={TABS.map((t) => ({
          ...t,
          count: invoices.data ? withStatus.filter((r) => inTab(t.id, r.status)).length : undefined,
          content: t.id === tab ? content() : null,
        }))}
      />
      {all.length > 0 ? <CustomerSummary invoices={all} /> : null}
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

function InvoiceTable({ rows }: { rows: { inv: InvoiceRow; status: Status }[] }) {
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
              <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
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

/** Per customer: invoice count and the balance still owed; most owed first. */
function customerTotals(invoices: InvoiceRow[]): CustomerTotal[] {
  const byKey = new Map<string, InvoiceRow[]>();
  for (const inv of invoices) {
    const key = inv.customerId ?? inv.customerName ?? "";
    byKey.set(key, [...(byKey.get(key) ?? []), inv]);
  }
  return [...byKey.entries()]
    .map(([key, list]) => ({
      key,
      name: list[0]?.customerName ?? "No customer",
      count: list.length,
      openCents: sumCents(list.map((i) => i.balanceCents)),
    }))
    .sort((a, b) => (a.openCents === b.openCents ? a.name.localeCompare(b.name) : a.openCents > b.openCents ? -1 : 1));
}

function CustomerSummary({ invoices }: { invoices: InvoiceRow[] }) {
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
          {customerTotals(invoices).map((c) => (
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
