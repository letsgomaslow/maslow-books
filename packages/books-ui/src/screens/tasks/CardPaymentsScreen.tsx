import { useCallback, useId, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useCardPayments, useCardPaymentsCsvUrl } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import type { CardAccount, CardPaymentRow } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useFocusHeadingOnClose } from "../../components/focus";
import { loadState } from "../../components/loadState";
import { useSidePanelParam } from "../../components/SidePanel";
import { PageHeader } from "../../components/shell/PageHeader";
import { Tabs } from "../../components/Tabs";
import { formatDate } from "../../format/date";
import { formatCents } from "../../format/money";
import { useOpenEntry } from "../reports/useOpenEntry";
import { CardPaidDialog } from "./CardPaidDialog";
import { CorrectionDialog } from "./CorrectionDialog";
import {
  cardLabel,
  groupRows,
  mercuryFields,
  type PayeeGroup,
  paidCents,
  pairingText,
  rowName,
  statusText,
  totalPaid,
} from "./cardPaymentCopy";

type StatusFilter = "open" | "all";
const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "open", label: "Open" },
  { id: "all", label: "All" },
];

/** The filter in the URL (`?status=all`), Open by default. */
function useStatusFilter() {
  const [params, setParams] = useSearchParams();
  const status: StatusFilter = params.get("status") === "all" ? "all" : "open";
  const setStatus = useCallback(
    (next: string) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          if (next === "all") out.set("status", "all");
          else out.delete("status");
          return out;
        },
        { replace: true },
      ),
    [setParams],
  );
  return { status, setStatus };
}

/** What the picker records: one row (with "Something else…") or a group's open rows. */
interface Picking {
  rows: CardPaymentRow[];
  single: boolean;
}

/** Focus the screen's heading once the recorded row's button has left the page. */
const focusHeading = () => requestAnimationFrame(() => document.querySelector<HTMLElement>("h1")?.focus());

/**
 * `/cleanup-tasks/card-payments`: the payments from a bank account that were booked to a card liability without
 * saying which card they paid, grouped by payee, worked through over several sittings (Open by default, All for the
 * done ones too). A row, or a payee's open rows at once, is marked paid to a card; "Something else…" fixes a
 * locked row in a later month (`?correct=`) or opens an open row's entry. The mirror only lists.
 */
export function CardPaymentsScreen() {
  const { readOnly } = useCompany();
  const filter = useStatusFilter();
  const sheet = useCardPayments(filter.status);
  const csvUrl = useCardPaymentsCsvUrl()(filter.status);
  const correction = useSidePanelParam("correct");
  useFocusHeadingOnClose(correction.value);
  const [picking, setPicking] = useState<Picking | null>(null);
  const openEntry = useOpenEntry();
  const data = sheet.isPlaceholderData ? undefined : sheet.data;
  const somethingElse = (r: CardPaymentRow) => {
    setPicking(null);
    if (r.locked) correction.open(r.entryId);
    else void openEntry(r.entryId);
  };
  const content = (id: StatusFilter) =>
    id === filter.status ? (
      <WorksheetBody sheet={sheet} data={data} status={id} onPick={readOnly ? null : setPicking} />
    ) : null;
  // The counts beside the filters: open rows are in either answer; every row only in All's.
  const open = data?.rows.filter((r) => r.status === "open").length;
  const all = filter.status === "all" ? data?.rows.length : undefined;
  const only = picking?.single ? picking.rows[0] : undefined;
  return (
    <div className="mb-report mb-card-payments">
      <PageHeader title="Card payment worksheet" />
      <Intro csvUrl={data ? csvUrl : null} />
      <Tabs
        label="Card payments by status"
        value={filter.status}
        onChange={filter.setStatus}
        tabs={FILTERS.map((f) => ({ ...f, count: f.id === "open" ? open : all, content: content(f.id) }))}
      />
      {picking && data ? (
        <CardPaidDialog
          rows={picking.rows}
          cards={data.cards}
          onClose={() => setPicking(null)}
          onRecorded={focusHeading}
          onSomethingElse={only ? () => somethingElse(only) : undefined}
        />
      ) : null}
      {correction.value && !readOnly ? (
        <CorrectionDialog key={correction.value} entryId={correction.value} onClose={correction.close} />
      ) : null}
    </div>
  );
}

/**
 * What the worksheet is for, the way back, and the CSV of the rows shown (here, not in the shell header, where the
 * business switcher covers header actions in a narrow window).
 */
function Intro({ csvUrl }: { csvUrl: string | null }) {
  return (
    <div className="mb-card-payments__intro">
      <p>
        Each payment left a bank account and was booked against what you owe on a card without saying which card it
        paid. Choose the card: a payment in a locked month gets a fix in a later month, dated after the lock date; one
        in an open month is moved in place. You see exactly what will be added before anything is recorded.
      </p>
      <div className="mb-card-payments__links">
        <Link to="/cleanup-tasks">Back to To fix</Link>
        {csvUrl ? (
          <a className="mb-button mb-button--secondary mb-button--sm" href={csvUrl} download>
            Export CSV
          </a>
        ) : null}
      </div>
    </div>
  );
}

interface BodyProps {
  sheet: ReturnType<typeof useCardPayments>;
  data: ReturnType<typeof useCardPayments>["data"];
  status: StatusFilter;
  onPick: ((p: Picking) => void) | null;
}

function WorksheetBody({ sheet, data, status, onPick }: BodyProps) {
  const load = loadState({ data, error: sheet.error });
  if (load.kind === "failed") {
    return <ErrorAlert message={`Could not load the card payments: ${load.error.message}`} />;
  }
  if (!data) return <p className="mb-report__loading">Loading card payments…</p>;
  if (data.rows.length === 0) {
    return <EmptyState title={status === "open" ? "No open card payments" : "No card payments"} />;
  }
  return (
    <div className="mb-card-payments__groups">
      {groupRows(data.rows).map((g) => (
        <PayeeSection key={g.key} group={g} cards={data.cards} onPick={onPick} />
      ))}
    </div>
  );
}

function PayeeSection(props: { group: PayeeGroup; cards: CardAccount[]; onPick: BodyProps["onPick"] }) {
  const { group, onPick } = props;
  const id = useId();
  const open = group.rows.filter((r) => r.status === "open");
  const facts = `${group.rows.length} ${group.rows.length === 1 ? "payment" : "payments"} · ${formatCents(totalPaid(group.rows))}`;
  return (
    <section className="mb-card-payments__group" aria-labelledby={id}>
      <div className="mb-card-payments__group-head">
        <h2 id={id} className="mb-tasks-group__title">
          {group.name}
        </h2>
        <span className="mb-muted">{facts}</span>
        {onPick && open.length > 1 ? (
          <Button size="sm" onClick={() => onPick({ rows: open, single: false })}>
            {`Mark all ${open.length} as paid to…`}
          </Button>
        ) : null}
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be keyboard-scrollable (WCAG 2.1.1) */}
      <section className="mb-card-payments__scroll" aria-label={`Payments to ${group.name}, scrollable`} tabIndex={0}>
        <PaymentTable rows={group.rows} cards={props.cards} onPick={onPick} />
      </section>
    </section>
  );
}

const COLUMNS: [string, string][] = [
  ["Date", "mb-card-payments__date"],
  ["Paid", "mb-num"],
  ["Description", ""],
  ["From account", ""],
  ["Mercury", ""],
  ["Booked to", ""],
  ["Card's own payment row", ""],
  ["Status", ""],
];

function PaymentTable(props: { rows: CardPaymentRow[]; cards: CardAccount[]; onPick: BodyProps["onPick"] }) {
  return (
    <table className="mb-tasks-table mb-card-payments__table">
      <thead>
        <tr>
          {COLUMNS.map(([label, className]) => (
            <th key={label} scope="col" className={className || undefined}>
              {label}
            </th>
          ))}
          <th scope="col">
            <span className="mb-sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {props.rows.map((r) => (
          <PaymentRow key={r.taskId} row={r} cards={props.cards} onPick={props.onPick} />
        ))}
      </tbody>
    </table>
  );
}

function PaymentRow({
  row: r,
  cards,
  onPick,
}: {
  row: CardPaymentRow;
  cards: CardAccount[];
  onPick: BodyProps["onPick"];
}) {
  const who = r.counterparty && r.counterparty !== r.description ? r.counterparty : null;
  return (
    <tr>
      <td className="mb-card-payments__date">{formatDate(r.date, "grid")}</td>
      <td className="mb-num">{formatCents(paidCents(r))}</td>
      <td>
        <span className="mb-card-payments__text">{r.description}</span>
        {who ? <span className="mb-card-payments__text mb-muted">{who}</span> : null}
      </td>
      <td>{r.sourceAccountName}</td>
      <td>{mercuryFields(r) ?? <span className="mb-muted">None</span>}</td>
      <td>{r.liabilityLedgerName}</td>
      <td>
        <CounterpartCell row={r} cards={cards} />
      </td>
      <td>{statusText(r)}</td>
      <td className="mb-card-payments__action">
        {onPick && r.status === "open" ? (
          <Button size="sm" aria-label={`Paid card… ${rowName(r)}`} onClick={() => onPick({ rows: [r], single: true })}>
            Paid card…
          </Button>
        ) : null}
      </td>
    </tr>
  );
}

/**
 * The card's own "payment received" row for this payment: when it was found, on which card, and where it is booked
 * (so what recording to that card does, a refusal included), or Not found.
 */
function CounterpartCell({ row, cards }: { row: CardPaymentRow; cards: CardAccount[] }) {
  const [first, ...more] = row.counterparts;
  if (!first) return <span className="mb-muted">Not found</span>;
  const card = cards.find((c) => c.sourceAccountId === first.sourceAccountId);
  return (
    <>
      <span className="mb-card-payments__text">{`Found ${formatDate(first.date, "long")}`}</span>
      {card ? <span className="mb-card-payments__text mb-muted">{cardLabel(card)}</span> : null}
      <span className="mb-card-payments__text">{pairingText(first)}</span>
      {more.length > 0 ? <span className="mb-card-payments__text mb-muted">{`and ${more.length} more`}</span> : null}
    </>
  );
}
