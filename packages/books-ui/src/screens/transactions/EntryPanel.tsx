import { type KeyboardEvent, type ReactNode, useCallback, useState } from "react";
import { Link } from "react-router";
import { useEntry, useLedgers, useSetReview } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { EntryDetail, LedgerNode, SplitInput } from "../../api/types";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { ClosedPeriodNote } from "../../components/ClosedPeriodNote";
import { Dialog } from "../../components/Dialog";
import { ErrorAlert } from "../../components/ErrorAlert";
import { Icon } from "../../components/icons";
import { SidePanel } from "../../components/SidePanel";
import { Tabs } from "../../components/Tabs";
import { useFailureToast } from "../../components/Toast";
import { formatDate, todayIso } from "../../format/date";
import { formatCents, sumCents, toBigCents } from "../../format/money";
import { monthName } from "../home/needsYouText";
import { EntryReceipts } from "../receipts/EntryReceipts";
import { MercuryReceipts } from "./MercuryReceipts";
import { ledgerNameOf, type RuleOffer, ruleOfferLabel } from "./ruleOffer";
import { SplitEditor } from "./SplitEditor";
import { TagPicker } from "./TagPicker";

export interface EntryPanelProps {
  /** The open entry (`?entry=`); null keeps the panel closed. */
  entryId: string | null;
  onClose: () => void;
  /** Move to the previous / next entry in grid order; omitted at either end (the button disables). */
  onPrev?: () => void;
  onNext?: () => void;
  /** "Fix in a later month" on a locked entry (opens the CorrectionDialog). */
  onPostCorrection: (entryId: string) => void;
  /** Whether the split editor holds unsaved edits (for the screen's leave and unload guards). */
  onSplitDirtyChange?: (dirty: boolean) => void;
  /** The split editor saved this entry's categories (a grid edit staged for it is now stale). */
  onSplitSaved?: (entryId: string) => void;
  /** A one-category save in the panel: the screen offers a rule for it (a toast, and `ruleOffer` here). */
  onRuleOffer?: (offer: RuleOffer) => void;
  /** The offer shown in the panel (keyboard users can't reach the toast past the panel's focus trap). */
  ruleOffer?: RuleOffer | null;
  /** "Create a rule …": opens the rule form prefilled from the entry. */
  onCreateRule?: (entryId: string) => void;
}

// Where j/k are typed text, not shortcuts (checkboxes and switches are not text fields).
const TEXT_FIELD = "input:not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable='true']";
const isTextField = (target: EventTarget): boolean =>
  target instanceof HTMLElement && target.closest(TEXT_FIELD) !== null;

/**
 * The entry side panel (the bank's transaction detail): tabs Transaction / Why. The debit and credit table sits in a
 * closed "Accounting view" on the Transaction tab. Prev/Next buttons and `j`/`k` step through the grid's order. Locked entries show no edits but their tags; the read-only mirror
 * shows none at all.
 */
export function EntryPanel(props: EntryPanelProps) {
  const { entryId, onPostCorrection } = props;
  const entry = useEntry(entryId);
  const [tab, setTab] = useState("transaction");
  const guard = useSplitGuard(props.onSplitDirtyChange);
  const detail = entry.data?.entry.id === entryId ? entry.data : undefined;
  // Everything that would unmount a dirty split editor asks first.
  const onClose = () => guard.run(props.onClose);
  const { onPrev: prev, onNext: next } = props;
  const onPrev = prev ? () => guard.run(prev) : undefined;
  const onNext = next ? () => guard.run(next) : undefined;
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey || isTextField(e.target)) return;
    // Keys from a dialog opened over the panel (a portal) bubble here through React; they aren't the panel's.
    if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return;
    const move = { j: onNext, k: onPrev }[e.key];
    if (move) {
      e.preventDefault();
      move();
    }
  };
  const title = detail?.entry.description || (entry.isError ? "Entry not found" : "Loading entry");
  return (
    <>
      <SidePanel
        open={entryId !== null}
        onClose={onClose}
        title={title}
        subtitle={detail ? panelSubtitle(detail) : undefined}
        onKeyDown={onKeyDown}
        actions={<PrevNext onPrev={onPrev} onNext={onNext} />}
      >
        <ErrorAlert message={entry.error?.message} />
        {detail ? (
          <Tabs
            label="Entry details"
            value={tab}
            onChange={(id) => guard.run(() => setTab(id))}
            tabs={[
              {
                id: "transaction",
                label: "Transaction",
                content: (
                  <TransactionTab
                    detail={detail}
                    onPostCorrection={onPostCorrection}
                    onSplitDirty={guard.report}
                    onSplitSaved={props.onSplitSaved}
                    rules={{ offer: props.ruleOffer ?? null, onOffer: props.onRuleOffer, onCreate: props.onCreateRule }}
                  />
                ),
              },
              { id: "why", label: "Why", content: <WhyTab detail={detail} /> },
            ]}
          />
        ) : null}
      </SidePanel>
      {/* Outside the panel's tree, so its keys never reach the panel's j/k handler. */}
      {guard.prompt}
    </>
  );
}

/** Tracks the split editor's unsaved edits; `run(action)` asks "Discard unsaved split changes?" first. */
function useSplitGuard(onDirtyChange: ((dirty: boolean) => void) | undefined) {
  const [dirty, setDirty] = useState(false);
  const [waiting, setWaiting] = useState<{ action: () => void } | null>(null);
  const report = useCallback(
    (d: boolean) => {
      setDirty(d);
      onDirtyChange?.(d);
    },
    [onDirtyChange],
  );
  const run = (action: () => void) => (dirty ? setWaiting({ action }) : action());
  const discard = () => {
    const action = waiting?.action;
    setWaiting(null);
    report(false);
    action?.();
  };
  const prompt = (
    <Dialog
      open={waiting !== null}
      onClose={() => setWaiting(null)}
      size="sm"
      title="Discard unsaved split changes?"
      footer={
        <>
          <Button onClick={() => setWaiting(null)}>Cancel</Button>
          <Button variant="primary" onClick={discard}>
            Discard changes
          </Button>
        </>
      }
    />
  );
  return { run, report, prompt };
}

function PrevNext({ onPrev, onNext }: { onPrev?: () => void; onNext?: () => void }) {
  return (
    <>
      <button
        type="button"
        className="mb-icon-button"
        aria-label="Previous transaction"
        aria-keyshortcuts="k"
        disabled={!onPrev}
        onClick={onPrev}
      >
        <Icon name="chevronUp" />
      </button>
      <button
        type="button"
        className="mb-icon-button"
        aria-label="Next transaction"
        aria-keyshortcuts="j"
        disabled={!onNext}
        onClick={onNext}
      >
        <Icon name="chevronDown" />
      </button>
    </>
  );
}

function panelSubtitle(detail: EntryDetail): string {
  const account = detail.bankTransactions[0]?.sourceAccountName;
  return [formatDate(detail.entry.date, "long"), account].filter(Boolean).join(" · ");
}

const bankTotal = (detail: EntryDetail): bigint =>
  sumCents(detail.lines.filter((l) => l.bankTransactionId !== null).map((l) => l.amountCents));

const KIND_WORDS = new Map<string, string>([
  ["debitCardTransaction", "Debit card"],
  ["creditCardTransaction", "Credit card"],
  ["creditCardPayment", "Credit card payment"],
  ["creditCardCredit", "Credit card refund"],
  ["ach", "ACH"],
]);

/**
 * The bank's method kind in plain words: `debitCardTransaction` → `Debit card`. A kind not listed is spaced out
 * (`incomingDomesticWire` → `Incoming domestic wire`), and one that would say a bare debit or credit says which way
 * the money went instead ("debit card" and "credit card" are fine; the other two are retired words).
 */
export const plainKind = (key: string): string => {
  const known = KIND_WORDS.get(key);
  if (known) return known;
  const words = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  const spaced = words.charAt(0).toUpperCase() + words.slice(1);
  if (!/\b(debit|credit)\b(?! card)/i.test(spaced)) return spaced;
  return /debit|outgoing/i.test(spaced) ? "Money out" : "Money in";
};

interface RuleHooks {
  offer: RuleOffer | null;
  onOffer?: (offer: RuleOffer) => void;
  onCreate?: (entryId: string) => void;
}

interface TransactionTabProps {
  detail: EntryDetail;
  onPostCorrection: (id: string) => void;
  onSplitDirty: (dirty: boolean) => void;
  onSplitSaved?: (entryId: string) => void;
  rules: RuleHooks;
}

/** After a save to one category: tells the screen (which offers a rule for the payee). */
function useSplitSaved(detail: EntryDetail, ledgers: LedgerNode[], props: TransactionTabProps) {
  const { onSplitSaved, rules } = props;
  return (entryId: string, splits: SplitInput[]) => {
    onSplitSaved?.(entryId);
    const [only] = splits;
    const ledgerName = only && splits.length === 1 ? ledgerNameOf(ledgers, only.ledgerId) : null;
    const payee = detail.bankTransactions[0]?.description || detail.entry.description;
    if (ledgerName && rules.onOffer) rules.onOffer({ entryId, payee, ledgerName });
  };
}

function RuleOfferButton({ detail, rules }: { detail: EntryDetail; rules: RuleHooks }) {
  const { offer, onCreate } = rules;
  if (!offer || offer.entryId !== detail.entry.id || !onCreate) return null;
  return (
    <Button size="sm" onClick={() => onCreate(offer.entryId)}>
      {ruleOfferLabel(offer)}
    </Button>
  );
}

function TransactionTab(props: TransactionTabProps) {
  const { detail, onPostCorrection, onSplitDirty } = props;
  const { readOnly } = useCompany();
  const ledgers = useLedgers().data ?? [];
  const onSplitSaved = useSplitSaved(detail, ledgers, props);
  const total = bankTotal(detail);
  const { locked } = detail.entry;
  // A deposit that pays an invoice can't be recategorized until it is unmatched (the server refuses: 409).
  const paysInvoice = detail.invoicePayments.length > 0;
  const editable = !locked && !readOnly && !paysInvoice && detail.bankTransactions.length > 0;
  return (
    <div className="mb-entry">
      <div className="mb-entry__amount">
        <span className="mb-entry__figure mb-num">{formatCents(total < 0n ? -total : total)}</span>
        <Badge tone={total > 0n ? "positive" : "neutral"}>{total > 0n ? "Money in" : "Money out"}</Badge>
      </div>
      {locked ? (
        <div className="mb-entry__locked">
          <ClosedPeriodNote />
          {readOnly ? null : (
            <Button variant="primary" onClick={() => onPostCorrection(detail.entry.id)}>
              Fix in a later month
            </Button>
          )}
        </div>
      ) : null}
      <TransactionFacts detail={detail} />
      {paysInvoice ? <PaidInvoices detail={detail} /> : null}
      {editable ? (
        <SplitEditor
          key={detail.entry.id}
          detail={detail}
          ledgers={ledgers}
          onDirtyChange={onSplitDirty}
          onSaved={onSplitSaved}
        />
      ) : (
        <CategoryLines detail={detail} />
      )}
      {/* Tags are labels: they change on a closed-period entry too (only on the mirror they don't). */}
      <TagPicker entryId={detail.entry.id} tags={detail.tags} readOnly={readOnly} locked={locked} />
      {readOnly ? null : <RuleOfferButton detail={detail} rules={props.rules} />}
      {!locked && !readOnly ? <ReviewToggle detail={detail} /> : null}
      <AccountingView>
        <JournalTab detail={detail} />
      </AccountingView>
      <EntryReceipts detail={detail} />
      {/* Keyed by entry: stepping to the next one closes it (no Mercury read per step). */}
      <MercuryReceipts key={`mercury-${detail.entry.id}`} detail={detail} />
    </div>
  );
}

/** "Paid invoice INV-…": the invoices this deposit pays, each a link to its panel on Invoices. */
function PaidInvoices({ detail }: { detail: EntryDetail }) {
  const { readOnly } = useCompany();
  return (
    <div className="mb-entry__invoices">
      {detail.invoicePayments.map((p) => (
        <Link key={p.invoiceId} to={`/invoices?invoice=${encodeURIComponent(p.invoiceId)}`}>
          {`Paid invoice ${p.number ?? "without a number"}`}
        </Link>
      ))}
      {readOnly || detail.entry.locked ? null : (
        <p className="mb-muted">To change its category, unmatch it from the invoice first.</p>
      )}
    </div>
  );
}

function TransactionFacts({ detail }: { detail: EntryDetail }) {
  const bt = detail.bankTransactions[0];
  const facts: [string, string | null | undefined][] = [
    ["Account", bt?.sourceAccountName],
    ["Date", formatDate(detail.entry.date, "long")],
    ["Description", detail.entry.description],
    ["Counterparty", bt?.counterparty],
    ["Type", bt?.methodKind ? plainKind(bt.methodKind) : null],
    ["Card", bt?.cardLast4 ? `••${bt.cardLast4}` : null],
    ["Team member", bt?.teamMember],
    ["Mercury category", bt?.mercuryCategory],
    ["Note", bt?.note],
  ];
  return (
    <dl className="mb-facts">
      {facts
        .filter((f): f is [string, string] => Boolean(f[1]))
        .map(([term, value]) => (
          <div key={term} className="mb-facts__row">
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Read-only category lines (locked entries, the mirror, entries without a bank line). */
function CategoryLines({ detail }: { detail: EntryDetail }) {
  const sign = bankTotal(detail) < 0n ? 1n : -1n;
  const lines = detail.lines.filter((l) => l.bankTransactionId === null);
  return (
    <table className="mb-mini-table">
      <caption className="mb-mini-table__caption">Line items</caption>
      <thead>
        <tr>
          <th scope="col">Category</th>
          <th scope="col" className="mb-num">
            Amount
          </th>
          <th scope="col">Memo</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={l.id}>
            <td>{l.ledgerName}</td>
            <td className="mb-num">{formatCents(toBigCents(l.amountCents) * sign)}</td>
            <td>{l.memo ?? ""}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ReviewToggle({ detail }: { detail: EntryDetail }) {
  const setReview = useSetReview();
  const failed = useFailureToast();
  const reviewed = detail.entry.reviewStatus === "reviewed";
  const month = monthName(detail.entry.date, todayIso());
  const toggle = () =>
    setReview.mutate(
      { entryIds: [detail.entry.id], status: reviewed ? "unreviewed" : "reviewed" },
      { onError: (e) => failed("update review", e, { month }) },
    );
  return (
    <label className="mb-switch">
      <input
        type="checkbox"
        role="switch"
        aria-checked={reviewed}
        checked={reviewed}
        disabled={setReview.isPending}
        onChange={toggle}
      />
      <span>Reviewed</span>
    </label>
  );
}

/**
 * A closed "Accounting view" disclosure (spec §5.3): how a transaction is recorded behind the scenes, for the owner's
 * CPA. Marked `data-cpa-word`, so debit, credit and the rest of the accountant's words stay inside it. Reused by the
 * "Fix in a later month" form for its own editor.
 */
export function AccountingView(props: { children: ReactNode; onToggle?: (open: boolean) => void }) {
  const { children, onToggle } = props;
  return (
    <details
      className="mb-accounting-view"
      data-cpa-word
      onToggle={onToggle ? (e) => onToggle(e.currentTarget.open) : undefined}
    >
      <summary>Accounting view</summary>
      {children}
    </details>
  );
}

/** The entry's lines as a debit / credit table with totals. */
export function JournalTab({ detail }: { detail: EntryDetail }) {
  const debit = (c: string) => (toBigCents(c) > 0n ? formatCents(c) : "");
  const credit = (c: string) => (toBigCents(c) < 0n ? formatCents(-toBigCents(c)) : "");
  const debits = sumCents(detail.lines.map((l) => l.amountCents).filter((c) => toBigCents(c) > 0n));
  const credits = -sumCents(detail.lines.map((l) => l.amountCents).filter((c) => toBigCents(c) < 0n));
  return (
    <table className="mb-mini-table">
      <caption className="mb-mini-table__caption">{`Journal entry · ${formatDate(detail.entry.date, "long")}`}</caption>
      <thead>
        <tr>
          <th scope="col">Ledger account</th>
          <th scope="col" className="mb-num">
            Debit
          </th>
          <th scope="col" className="mb-num">
            Credit
          </th>
          <th scope="col">Memo</th>
        </tr>
      </thead>
      <tbody>
        {detail.lines.map((l) => (
          <tr key={l.id}>
            <td>{`${l.ledgerCode} ${l.ledgerName}`}</td>
            <td className="mb-num">{debit(l.amountCents)}</td>
            <td className="mb-num">{credit(l.amountCents)}</td>
            <td>{l.memo ?? ""}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td className="mb-num">{formatCents(debits)}</td>
          <td className="mb-num">{formatCents(credits)}</td>
          <td />
        </tr>
      </tfoot>
    </table>
  );
}

const ACTIONS: Record<string, string> = {
  "entry.recategorize": "Category changed",
  "entry.review": "Review status changed",
  "entry.post": "Entry added",
  "entry.update": "Entry edited",
  "entry.delete": "Entry deleted",
  "entry.tags": "Tags changed",
};

/** `Mercury · llmClassifier · 97%`, or who categorized it. */
export function categorizationSource(detail: EntryDetail): string {
  if (detail.entry.badge === "manual") return "Categorized by you";
  if (detail.entry.badge === "uncategorized") return "Not categorized yet";
  const a = detail.autocat;
  if (!a) return "No categorization record";
  if (a.rule) return a.rule.matched ? `Rule: ${a.rule.name} (matched '${a.rule.matched}')` : `Rule: ${a.rule.name}`;
  const source = a.source.charAt(0).toUpperCase() + a.source.slice(1);
  const parts = [source, a.method, a.confidence === null ? null : `${Math.round(a.confidence * 100)}%`];
  return parts.filter(Boolean).join(" · ");
}

function WhyTab({ detail }: { detail: EntryDetail }) {
  return (
    <div className="mb-why">
      <section aria-labelledby="mb-why-source">
        <h3 id="mb-why-source" className="mb-section-title">
          Categorization
        </h3>
        <p>{categorizationSource(detail)}</p>
        {detail.autocat?.ledgerName && detail.entry.badge !== "manual" ? (
          <p className="mb-muted">{`Suggested: ${detail.autocat.ledgerName}`}</p>
        ) : null}
      </section>
      <section aria-labelledby="mb-why-history">
        <h3 id="mb-why-history" className="mb-section-title">
          History
        </h3>
        {detail.history.length === 0 ? (
          <p className="mb-muted">No changes since import.</p>
        ) : (
          <ol className="mb-history">
            {detail.history.map((h) => (
              <li key={`${h.at}-${h.action}`}>
                <span>{ACTIONS[h.action] ?? h.action}</span>
                <span className="mb-muted">{`${formatDate(h.at.slice(0, 10), "long")} ${h.at.slice(11, 16)} UTC · ${h.actor || "system"}`}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
