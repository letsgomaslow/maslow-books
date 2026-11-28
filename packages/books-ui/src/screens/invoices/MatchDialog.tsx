import { useEffect, useId, useState } from "react";
import { useInvoice, useInvoices, useLedgers, useMatchInvoicePayment, useMatchPreview } from "../../api/hooks";
import type { DepositCandidate, InvoiceMatchPreview, LedgerNode } from "../../api/types";
import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { LedgerPicker } from "../../components/LedgerPicker";
import { loadState } from "../../components/loadState";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { formatCents, toBigCents } from "../../format/money";

export interface MatchDialogProps {
  /** The deposit to match; null keeps the dialog closed. */
  deposit: DepositCandidate | null;
  /** The invoice it pays (the open panel's, or the deposit's best invoice). */
  invoiceId: string;
  /** Offer a choice among open invoices (the Unmatched deposits tab); the panel's invoice is fixed. */
  pickInvoice?: boolean;
  onClose: () => void;
  /** After a match (the dialog has closed): where focus goes, since the Match button may be gone. */
  onMatched?: () => void;
}

/** Only revenue ledgers (and their children) can take an invoice line that has none. */
const revenueOnly = (nodes: LedgerNode[]): LedgerNode[] => nodes.filter((n) => n.type === "revenue");

const who = (d: DepositCandidate): string => d.counterparty ?? d.description;

/** `value`, once it has stayed the same for `ms` (the first value at once), so a quick change of invoice asks once. */
function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (Object.is(settled, value)) return;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, settled, ms]);
  return settled;
}

/**
 * Matching a deposit to an invoice payment: shows the lines the match will book, as the server works them out (a
 * partial payment pro rata, zero shares left out), asks for a revenue ledger only when a booked line has none, and
 * posts the match.
 */
export function MatchDialog(props: MatchDialogProps) {
  const { deposit, invoiceId, pickInvoice = false, onClose } = props;
  const [chosen, setChosen] = useState(invoiceId);
  const [ledgerId, setLedgerId] = useState<string | null>(null);
  const previewFor = useDebounced(chosen, 250);
  const invoice = useInvoice(deposit ? chosen : null);
  const preview = useMatchPreview(deposit ? previewFor : null, deposit?.bankTransactionId ?? null);
  const match = useMatchInvoicePayment();
  const toast = useToast();
  const number = invoice.data?.invoice.id === chosen ? (invoice.data.invoice.number ?? "the invoice") : "the invoice";
  const plan = previewFor === chosen ? preview.data : undefined;
  const submit = () => {
    if (!deposit || !plan) return;
    const vars = { invoiceId: chosen, bankTransactionId: deposit.bankTransactionId };
    match.mutate(plan.needsLedger && ledgerId ? { ...vars, ledgerForUnmapped: ledgerId } : vars, {
      onSuccess: () => {
        toast.show(`Payment matched to ${number}.`, { tone: "success" });
        onClose();
        props.onMatched?.();
      },
    });
  };
  const ready = plan !== undefined && (!plan.needsLedger || ledgerId !== null) && !match.isPending;
  return (
    <Dialog
      open={deposit !== null}
      onClose={onClose}
      size="lg"
      title={pickInvoice ? "Match deposit to an invoice" : `Match deposit to ${number}`}
      description={deposit ? depositLine(deposit) : undefined}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={submit}>
            {match.isPending ? "Matching…" : "Match payment"}
          </Button>
        </>
      }
    >
      {pickInvoice && deposit ? (
        <InvoiceChoice value={chosen} depositCents={toBigCents(deposit.amountCents)} onChange={setChosen} />
      ) : null}
      <ErrorAlert message={invoice.error ? `Could not load the invoice: ${invoice.error.message}` : null} />
      <PreviewState preview={preview} current={previewFor === chosen} settled={plan !== undefined} />
      {plan ? <SplitPreview plan={plan} ledger={{ ledgerId, setLedgerId }} /> : null}
      <ErrorAlert message={match.error?.message} />
    </Dialog>
  );
}

const depositLine = (d: DepositCandidate): string =>
  `${formatCents(d.amountCents)} from ${who(d)} on ${formatDate(d.date, "long")}, into ${d.accountName}.`;

/** While the split is worked out, or why it can't be (the server's refusal, e.g. a credit line on a partial payment). */
function PreviewState(props: { preview: ReturnType<typeof useMatchPreview>; current: boolean; settled: boolean }) {
  const { preview, current, settled } = props;
  // Until a new choice settles, the answer on hand is the previous invoice's: never show its refusal beside the new one.
  if (current && preview.error)
    return <ErrorAlert message={`This deposit can't be matched here: ${preview.error.message}`} />;
  if (!settled) return <p className="mb-report__loading">Working out how the deposit is booked…</p>;
  return null;
}

/** Open invoices that still owe at least the deposit (a match can't take more than is owed). */
function InvoiceChoice(props: { value: string; depositCents: bigint; onChange: (id: string) => void }) {
  const id = useId();
  const open = useInvoices({ open: true });
  const fits = (open.data ?? []).filter((i) => toBigCents(i.balanceCents) >= props.depositCents);
  const load = loadState(open);
  if (load.kind === "failed") return <ErrorAlert message={`Could not load the open invoices: ${load.error.message}`} />;
  return (
    <div className="mb-field">
      <label htmlFor={id} className="mb-field__label">
        Invoice
      </label>
      <select id={id} className="mb-select" value={props.value} onChange={(e) => props.onChange(e.target.value)}>
        {fits.map((i) => (
          <option key={i.id} value={i.id}>
            {`${i.number ?? "No number"} · ${i.customerName ?? "No customer"} · ${formatCents(i.balanceCents)} outstanding`}
          </option>
        ))}
      </select>
    </div>
  );
}

interface LedgerChoice {
  ledgerId: string | null;
  setLedgerId: (id: string) => void;
}

function SplitPreview({ plan, ledger }: { plan: InvoiceMatchPreview; ledger: LedgerChoice }) {
  const ledgerList = useLedgers();
  const ledgers = ledgerList.data ?? [];
  const owed = toBigCents(plan.remainingCents);
  const pickedName = ledger.ledgerId ? nameOf(ledgers, ledger.ledgerId) : null;
  return (
    <>
      <dl className="mb-facts">
        <div className="mb-facts__row">
          <dt>Outstanding now</dt>
          <dd>{formatCents(owed)}</dd>
        </div>
        <div className="mb-facts__row">
          <dt>Outstanding after this payment</dt>
          <dd>{formatCents(owed - toBigCents(plan.depositCents))}</dd>
        </div>
      </dl>
      <SplitTable lines={plan.lines} pickedName={pickedName} />
      {plan.needsLedger && ledgerList.error ? (
        <ErrorAlert message={`Could not load the categories: ${ledgerList.error.message}`} />
      ) : null}
      {plan.needsLedger && !ledgerList.error ? (
        <LedgerPicker
          label="Income category for lines without one"
          ledgers={revenueOnly(ledgers)}
          value={ledger.ledgerId}
          onChange={ledger.setLedgerId}
        />
      ) : null}
    </>
  );
}

function nameOf(nodes: LedgerNode[], id: string): string | null {
  for (const n of nodes) {
    if (n.id === id) return n.name;
    const inner = nameOf(n.children, id);
    if (inner) return inner;
  }
  return null;
}

function SplitTable(props: { lines: InvoiceMatchPreview["lines"]; pickedName: string | null }) {
  return (
    <table className="mb-mini-table">
      <caption className="mb-mini-table__caption">How the deposit is booked</caption>
      <thead>
        <tr>
          <th scope="col">Invoice line</th>
          <th scope="col">Category</th>
          <th scope="col" className="mb-num">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {props.lines.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: invoice lines have no id; the list is read-only.
          <tr key={`${i}-${l.description ?? ""}`}>
            <td>{l.description ?? "Invoice amount"}</td>
            <td>{l.ledgerName ?? props.pickedName ?? "Pick a revenue ledger below"}</td>
            <td className="mb-num">{formatCents(l.amountCents)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
