import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router";
import { useInvoice, useInvoiceSuggestions, useUnmatchInvoicePayment } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { DepositCandidate, InvoiceDetail, IsoDate } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { loadState } from "../../components/loadState";
import { SidePanel } from "../../components/SidePanel";
import { Tabs } from "../../components/Tabs";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";
import { invoiceStatus } from "./invoiceStatus";
import { mercuryPaymentText, reasonsText, UNMATCH_BLOCK_TEXT } from "./invoiceText";
import { MatchDialog } from "./MatchDialog";

type Payment = InvoiceDetail["payments"][number];

export interface InvoicePanelProps {
  /** The open invoice (`?invoice=`); null keeps the panel closed. */
  invoiceId: string | null;
  onClose: () => void;
  today: IsoDate;
}

/**
 * One invoice (Mercury-style detail panel): Details · Payments · Suggested deposits. Matching and unmatching open
 * their dialogs outside the panel, so Esc closes the dialog only. The mirror shows no suggestions and no writes.
 */
export function InvoicePanel({ invoiceId, onClose, today }: InvoicePanelProps) {
  const { readOnly } = useCompany();
  const invoice = useInvoice(invoiceId);
  const detail = invoice.data?.invoice.id === invoiceId ? invoice.data : undefined;
  const [tab, setTab] = useState("details");
  const [matching, setMatching] = useState<DepositCandidate | null>(null);
  const [unmatching, setUnmatching] = useState<Payment | null>(null);
  // After a match or unmatch its button may be gone: focus moves to the Payments tab's content, inside the panel.
  const [focusPayments, setFocusPayments] = useState(0);
  const showPayments = () => {
    setTab("payments");
    setFocusPayments((n) => n + 1);
  };
  const tabs = detail
    ? [
        { id: "details", label: "Details", content: <DetailsTab detail={detail} today={today} /> },
        {
          id: "payments",
          label: "Payments",
          content: <PaymentsTab detail={detail} onUnmatch={setUnmatching} focusSignal={focusPayments} />,
        },
        ...(readOnly
          ? []
          : [
              {
                id: "suggested",
                label: "Suggested deposits",
                content: <SuggestionsTab detail={detail} today={today} onMatch={setMatching} />,
              },
            ]),
      ]
    : [];
  const title = detail
    ? `Invoice ${detail.invoice.number ?? "without a number"}`
    : invoice.isError
      ? "Invoice not found"
      : "Loading invoice";
  return (
    <>
      <SidePanel open={invoiceId !== null} onClose={onClose} title={title} subtitle={detail?.invoice.customerName}>
        <ErrorAlert message={invoice.error?.message} />
        {detail ? <Tabs label="Invoice details" value={tab} onChange={setTab} tabs={tabs} /> : null}
      </SidePanel>
      {/* Outside the panel's tree: a dialog's Esc and focus belong to the dialog. */}
      {detail ? (
        <MatchDialog
          key={matching?.bankTransactionId ?? "closed"}
          deposit={matching}
          invoiceId={detail.invoice.id}
          onClose={() => setMatching(null)}
          onMatched={showPayments}
        />
      ) : null}
      {detail ? (
        <UnmatchConfirm
          detail={detail}
          payment={unmatching}
          onClose={() => setUnmatching(null)}
          onUnmatched={showPayments}
        />
      ) : null}
    </>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="mb-facts__row">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const dateText = (iso: string | null): string => (iso ? formatDate(iso, "long") : "—");

/** What Mercury Invoicing says, where it differs from the books in a way the owner must see. */
function mercuryNote(detail: InvoiceDetail): string | null {
  const status = detail.mercury?.status;
  if (status === "Cancelled")
    return "Mercury Invoicing shows this invoice as cancelled, so it isn't offered for matching.";
  if (status === "Paid" && toBigCents(detail.invoice.balanceCents) > 0n) {
    return "Mercury says this invoice is paid. The books still show it owed until a deposit is matched to it.";
  }
  return null;
}

function DetailsTab({ detail, today }: { detail: InvoiceDetail; today: IsoDate }) {
  const inv = detail.invoice;
  const status = invoiceStatus(inv, today);
  const note = mercuryNote(detail);
  return (
    <div className="mb-invoice">
      <p className="mb-muted">
        {detail.mercury ? `From ${BANK_CONNECTION_NAME} Invoicing` : `From ${BANK_CONNECTION_NAME}`}
      </p>
      {note ? <p className="mb-report__note">{note}</p> : null}
      <dl className="mb-facts">
        <Fact term="Customer">{inv.customerName ?? "—"}</Fact>
        <Fact term="Issue date">{dateText(inv.issueDate)}</Fact>
        <Fact term="Due date">{dateText(inv.dueDate)}</Fact>
        <Fact term="Amount">{formatCents(inv.amountCents)}</Fact>
        <Fact term="Paid">{formatCents(inv.paidCents)}</Fact>
        <Fact term="Outstanding">{formatCents(inv.balanceCents)}</Fact>
        <Fact term="Status">
          <Badge tone={status.tone}>{status.label}</Badge>
        </Fact>
        {detail.mercury ? <Fact term="Status in Mercury Invoicing">{detail.mercury.status ?? "—"}</Fact> : null}
      </dl>
      <LineItems lines={detail.lines} />
      {detail.mercury ? <MercuryPayments payments={detail.mercury.payments} /> : null}
    </div>
  );
}

function LineItems({ lines }: { lines: InvoiceDetail["lines"] }) {
  return (
    <table className="mb-mini-table">
      <caption className="mb-mini-table__caption">Line items</caption>
      <thead>
        <tr>
          <th scope="col">Description</th>
          <th scope="col">Category</th>
          <th scope="col" className="mb-num">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: invoice lines and Mercury payments have no id; the list is read-only.
          <tr key={`${i}-${l.description ?? ""}`}>
            <td>{l.description ?? "—"}</td>
            <td>{l.ledgerName ?? "No category yet"}</td>
            <td className="mb-num">{formatCents(l.amountCents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Mercury Invoicing's own payment records: shown only, they never book anything here. */
function MercuryPayments({ payments }: { payments: NonNullable<InvoiceDetail["mercury"]>["payments"] }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="mb-section-title">
        Mercury's payments
      </h3>
      {payments.length === 0 ? (
        <p className="mb-muted">Mercury lists no payments for this invoice.</p>
      ) : (
        <ul className="mb-invoice__list">
          {payments.map((p, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: invoice lines and Mercury payments have no id; the list is read-only.
            <li key={`${i}-${p.appliedDate}`}>{mercuryPaymentText(p)}</li>
          ))}
        </ul>
      )}
      <p className="mb-muted">Shown as Mercury reports them. Only a matched deposit is booked to the invoice.</p>
    </section>
  );
}

interface PaymentsTabProps {
  detail: InvoiceDetail;
  onUnmatch: (p: Payment) => void;
  /** Bumped after a match or unmatch: the tab's content takes focus. */
  focusSignal: number;
}

function PaymentsTab({ detail, onUnmatch, focusSignal }: PaymentsTabProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusSignal > 0) ref.current?.focus();
  }, [focusSignal]);
  return (
    <div ref={ref} tabIndex={-1} className="mb-invoice">
      {detail.payments.length === 0 ? (
        <p className="mb-muted">No payments are booked to this invoice.</p>
      ) : (
        <PaymentsTable detail={detail} onUnmatch={onUnmatch} />
      )}
    </div>
  );
}

function PaymentsTable({ detail, onUnmatch }: { detail: InvoiceDetail; onUnmatch: (p: Payment) => void }) {
  return (
    <table className="mb-mini-table">
      <caption className="mb-mini-table__caption">Payments booked to this invoice</caption>
      <thead>
        <tr>
          <th scope="col">Deposit date</th>
          <th scope="col" className="mb-num">
            Amount
          </th>
          <th scope="col">Booked</th>
          <th scope="col">Unmatch</th>
        </tr>
      </thead>
      <tbody>
        {detail.payments.map((p) => (
          <tr key={p.applicationId}>
            <td>
              <Link to={`/transactions?entry=${encodeURIComponent(p.entryId)}`}>{formatDate(p.date, "long")}</Link>
            </td>
            <td className="mb-num">{formatCents(p.amountCents)}</td>
            <td>{PAYMENT_SOURCE[p.method]}</td>
            <td>
              <UnmatchCell payment={p} onUnmatch={onUnmatch} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Unmatch, or why it isn't offered (status as text). The mirror shows the reason and no button. */
function UnmatchCell({ payment, onUnmatch }: { payment: Payment; onUnmatch: (p: Payment) => void }) {
  const { readOnly } = useCompany();
  const block = payment.unmatchable?.reason;
  if (block) {
    return (
      <span className="mb-invoice__block">
        {block === "closedPeriod" ? <Badge>Locked month</Badge> : null}
        <span>{UNMATCH_BLOCK_TEXT[block]}</span>
      </span>
    );
  }
  if (readOnly) return null;
  const what = `${formatCents(payment.amountCents)} on ${formatDate(payment.date, "long")}`;
  return (
    <Button size="sm" aria-label={`Unmatch the payment of ${what}`} onClick={() => onUnmatch(payment)}>
      Unmatch
    </Button>
  );
}

interface UnmatchConfirmProps {
  detail: InvoiceDetail;
  payment: Payment | null;
  onClose: () => void;
  onUnmatched: () => void;
}

/** Where a payment came from: matched here, matched by Sync (its certain match), or the bank's own records. */
const PAYMENT_SOURCE: Record<Payment["method"], string> = {
  user: "Matched here",
  auto: "Matched by Sync",
  import: `From ${BANK_CONNECTION_NAME}`,
};

function UnmatchConfirm({ detail, payment, onClose, onUnmatched }: UnmatchConfirmProps) {
  const unmatch = useUnmatchInvoicePayment();
  const number = detail.invoice.number ?? "The invoice";
  const owed = toBigCents(detail.invoice.balanceCents) + (payment ? toBigCents(payment.amountCents) : 0n);
  // A match made here or by Sync restores the deposit's earlier category; an imported one goes to Uncategorized.
  const where =
    payment && payment.method !== "import" ? "the category it had before the match" : "Uncategorized Cash Inflow";
  const confirm = () => {
    if (!payment) return;
    const vars = { invoiceId: detail.invoice.id, applicationId: payment.applicationId };
    unmatch.mutate(vars, {
      onSuccess: () => {
        onClose();
        onUnmatched();
      },
    });
  };
  return (
    <Dialog
      open={payment !== null}
      onClose={onClose}
      size="sm"
      title="Unmatch this payment?"
      description={`The deposit goes back to ${where}, and ${number} shows ${formatCents(owed)} outstanding again.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={unmatch.isPending} onClick={confirm}>
            {unmatch.isPending ? "Unmatching…" : "Unmatch payment"}
          </Button>
        </>
      }
    >
      <ErrorAlert message={unmatch.error?.message} />
    </Dialog>
  );
}

interface SuggestionsProps {
  detail: InvoiceDetail;
  today: IsoDate;
  onMatch: (d: DepositCandidate) => void;
}

function SuggestionsTab({ detail, today, onMatch }: SuggestionsProps) {
  const kind = invoiceStatus(detail.invoice, today).kind;
  if (kind === "inactive")
    return <p className="mb-muted">This invoice is cancelled or a draft, so it isn't offered for matching.</p>;
  if (kind === "paid") return <p className="mb-muted">Nothing is outstanding on this invoice.</p>;
  return <Suggestions invoiceId={detail.invoice.id} onMatch={onMatch} />;
}

const who = (d: DepositCandidate): string => d.counterparty ?? d.description;

function Suggestions({ invoiceId, onMatch }: { invoiceId: string; onMatch: (d: DepositCandidate) => void }) {
  const suggestions = useInvoiceSuggestions(invoiceId);
  const load = loadState(suggestions);
  if (load.kind === "failed") {
    return <ErrorAlert message={`Could not load the suggested deposits: ${load.error.message}`} />;
  }
  if (!suggestions.data) return <p className="mb-report__loading">Loading deposits…</p>;
  if (suggestions.data.length === 0) {
    return <p className="mb-muted">No deposit in an unlocked month fits this invoice.</p>;
  }
  return (
    <table className="mb-mini-table">
      <caption className="mb-mini-table__caption">Deposits that could pay this invoice</caption>
      <thead>
        <tr>
          <th scope="col">Date</th>
          <th scope="col">Account</th>
          <th scope="col">From</th>
          <th scope="col" className="mb-num">
            Amount
          </th>
          <th scope="col">Why</th>
          <th scope="col">Match</th>
        </tr>
      </thead>
      <tbody>
        {suggestions.data.map((d) => (
          <tr key={d.bankTransactionId}>
            <td>{formatDate(d.date, "long")}</td>
            <td>{d.accountName}</td>
            <td>{who(d)}</td>
            <td className="mb-num">{formatCents(d.amountCents)}</td>
            <td>{reasonsText(d.reasons)}</td>
            <td>
              <Button
                size="sm"
                aria-label={`Match ${formatCents(d.amountCents)} from ${who(d)} on ${formatDate(d.date, "long")}`}
                onClick={() => onMatch(d)}
              >
                Match
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
