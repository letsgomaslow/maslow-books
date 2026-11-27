import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import {
  useCloseBooks,
  useMercuryAccounts,
  useNeedsYou,
  useSetMercuryMapping,
  useSetReview,
  useSyncMercury,
  useUnmatchedDeposits,
} from "../../api/hooks";
import type {
  ApproveGroup,
  IsoDate,
  MercuryAccount,
  MercuryMappingChoice,
  NeedsYouItem,
  SyncFix,
} from "../../api/types";
import { Button } from "../../components/Button";
import { ErrorAlert } from "../../components/ErrorAlert";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { MatchDialog } from "../invoices/MatchDialog";
import { taskFix } from "../tasks/taskFix";
import { ApproveGroupRow, CategoryGroupRow } from "./GroupRow";
import { Card } from "./HomeCard";
import {
  aiNoteText,
  approveHeading,
  booksNotBankText,
  caughtUpText,
  continueText,
  cpaText,
  dollars,
  monthName,
  needsCategoryHeading,
} from "./needsYouText";

type Item<K extends NeedsYouItem["kind"]> = Extract<NeedsYouItem, { kind: K }>;

const LINK_BUTTON = "mb-button mb-button--secondary mb-button--sm";

/** One line of the list: what needs the owner, then what to press. */
function Line({ text, children }: { text: ReactNode; children?: ReactNode }) {
  return (
    <li className="mb-needs__item">
      <span className="mb-needs__text">{text}</span>
      {children ? <span className="mb-needs__actions">{children}</span> : null}
    </li>
  );
}

/**
 * Home's "Needs you": everything that needs the owner, in the engine's order, each with what to press; "All caught
 * up" when nothing does. It replaces the old "Needs attention" counter card.
 */
export function NeedsYouList({ today }: { today: IsoDate }) {
  const needs = useNeedsYou();
  const data = needs.data;
  let body: ReactNode;
  if (needs.error) body = <ErrorAlert message={`Could not load what needs you: ${needs.error.message}`} />;
  else if (!data) body = <p className="mb-report__loading">Loading…</p>;
  else if (data.items.length === 0) body = <p className="mb-needs__empty">{caughtUpText(data.syncedAt, new Date())}</p>;
  else body = <Items items={data.items} today={today} />;
  return (
    <Card title="Needs you" wide>
      {body}
    </Card>
  );
}

function Items({ items, today }: { items: NeedsYouItem[]; today: IsoDate }) {
  // The Mercury account list, only when an item needs it (an account to add, or one to archive).
  const mercury = useMercuryAccounts(
    items.some((i) => i.kind === "newMercuryAccount" || (i.kind === "syncProblem" && i.fix === "archiveAccount")),
  );
  return (
    <ul className="mb-needs">
      {items.map((item, i) => (
        // The engine's order is the identity: an item has no id of its own.
        // biome-ignore lint/suspicious/noArrayIndexKey: items are re-rendered in place, in order
        <ItemLine key={`${item.kind}-${i}`} item={item} today={today} mercury={mercury.data ?? []} />
      ))}
    </ul>
  );
}

function ItemLine(props: { item: NeedsYouItem; today: IsoDate; mercury: MercuryAccount[] }) {
  const { item, today } = props;
  switch (item.kind) {
    case "syncProblem":
      return <SyncProblem item={item} mercury={props.mercury} />;
    case "aiNote":
      return <Line text={aiNoteText(item.code)} />;
    case "continueImport":
      return (
        <Line
          text={<Link to={`/import/${encodeURIComponent(item.batchId)}`}>{continueText(item.name, item.rows)}</Link>}
        />
      );
    case "newMercuryAccount":
      return <NewMercuryAccount item={item} mercury={props.mercury} />;
    case "booksNotBank":
      return <BooksNotBank item={item} today={today} />;
    case "toFix":
      return <ToFix item={item} />;
    case "matchPayment":
      return <MatchPayment item={item} />;
    case "checkAndApprove":
      return <CheckAndApprove item={item} />;
    case "needsCategory":
      return <NeedsCategory item={item} />;
    case "readyToLock":
      return <ReadyToLock item={item} today={today} />;
    case "cpaReady":
      return <Line text={<Link to={`/taxes/year-end?year=${item.taxYear}`}>{cpaText(item.stepsLeft)}</Link>} />;
  }
}

const SYNC_FIX_LABEL: Record<SyncFix, string> = {
  replaceToken: "Replace token",
  tryAgain: "Try again",
  archiveAccount: "Archive it",
  chooseSign: "Choose",
};

/** Where a sync fix that is a place to go leads (`tryAgain` runs the sync instead). */
function syncFixTo(item: Item<"syncProblem">, mercury: MercuryAccount[]): string {
  const id = item.mercuryAccountId;
  if (item.fix === "chooseSign" && id) return `/settings#mercury-account-${encodeURIComponent(id)}`;
  if (item.fix === "archiveAccount") {
    const source = mercury.find((a) => a.mercuryAccountId === id)?.sourceAccountId;
    return source ? `/accounts?edit=${encodeURIComponent(source)}` : "/accounts";
  }
  return "/settings#mercury";
}

/** A sync failure, in the engine's own words, with its fix. */
function SyncProblem({ item, mercury }: { item: Item<"syncProblem">; mercury: MercuryAccount[] }) {
  const sync = useSyncMercury();
  const toast = useToast();
  const label = SYNC_FIX_LABEL[item.fix];
  const tryAgain = () =>
    sync.mutate(undefined, {
      onError: (e) => toast.show(`Could not sync: ${e.message}`, { tone: "error" }),
    });
  return (
    <Line text={item.message}>
      {item.fix === "tryAgain" ? (
        <Button size="sm" aria-disabled={sync.isPending || undefined} onClick={sync.isPending ? undefined : tryAgain}>
          {sync.isPending ? "Syncing…" : label}
        </Button>
      ) : (
        <Link
          className={LINK_BUTTON}
          to={syncFixTo(item, mercury)}
          // Account fixes repeat per account: the message names which.
          aria-label={item.mercuryAccountId ? `${label}: ${item.message}` : undefined}
        >
          {label}
        </Link>
      )}
    </Line>
  );
}

/** "Add" maps the account as Mercury's listing proposes, else as a new account of its class. */
function addChoice(name: string, account: MercuryAccount | undefined): MercuryMappingChoice {
  const proposal = account?.proposal;
  if (proposal && "sourceAccountId" in proposal) return { sourceAccountId: proposal.sourceAccountId };
  const kind = proposal?.create.kind ?? (account?.source === "credit" ? "creditCard" : "checking");
  return { create: { name: proposal?.create.name ?? name, kind } };
}

function NewMercuryAccount({ item, mercury }: { item: Item<"newMercuryAccount">; mercury: MercuryAccount[] }) {
  const setMapping = useSetMercuryMapping();
  const toast = useToast();
  const account = mercury.find((a) => a.mercuryAccountId === item.mercuryAccountId);
  const busy = setMapping.isPending;
  const map = (choice: MercuryMappingChoice) =>
    setMapping.mutate(
      { mercuryAccountId: item.mercuryAccountId, choice },
      { onError: (e) => toast.show(`Could not set up ${item.name}: ${e.message}`, { tone: "error" }) },
    );
  return (
    <Line text={`New in Mercury: ${item.name}`}>
      <Button
        size="sm"
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : () => map(addChoice(item.name, account))}
      >{`Add ${item.name}`}</Button>
      <Button
        size="sm"
        variant="ghost"
        aria-label={`Don't sync ${item.name}`}
        aria-disabled={busy || undefined}
        onClick={busy ? undefined : () => map({ ignore: true })}
      >
        Don't sync
      </Button>
    </Line>
  );
}

function BooksNotBank({ item, today }: { item: Item<"booksNotBank">; today: IsoDate }) {
  const params = new URLSearchParams({
    account: item.sourceAccountId,
    year: item.endDate.slice(0, 4),
    end: item.endDate,
  });
  return (
    <Line text={booksNotBankText(item, today)}>
      <Link
        className={LINK_BUTTON}
        to={`/reconciliation?${params.toString()}`}
        aria-label={`Fix ${item.accountName}, ${monthName(item.endDate, today)}`}
      >
        Fix
      </Link>
    </Line>
  );
}

function ToFix({ item }: { item: Item<"toFix"> }) {
  const fix = taskFix({ ...item, kind: item.taskKind });
  return (
    <Line text={item.title}>
      <Link className={LINK_BUTTON} to={fix.to} aria-label={`${fix.label}: ${item.title}`}>
        {fix.label}
      </Link>
    </Line>
  );
}

/** "Match a payment to an invoice": opens the invoice matching for that deposit and invoice. */
function MatchPayment({ item }: { item: Item<"matchPayment"> }) {
  const [open, setOpen] = useState(false);
  const invoice = item.invoiceNumber ?? "an invoice";
  return (
    <Line text={`Match a payment to an invoice (${dollars(item.amountCents)} for ${invoice})`}>
      <Button size="sm" aria-label={`Match ${dollars(item.amountCents)} for ${invoice}`} onClick={() => setOpen(true)}>
        Match
      </Button>
      {open ? <MatchPaymentDialog item={item} onClose={() => setOpen(false)} /> : null}
    </Line>
  );
}

/** The Invoices match dialog, once the deposit is found among the unmatched ones (read only when asked for). */
function MatchPaymentDialog({ item, onClose }: { item: Item<"matchPayment">; onClose: () => void }) {
  const deposits = useUnmatchedDeposits();
  const deposit = deposits.data?.find((d) => d.bankTransactionId === item.bankTransactionId);
  if (deposits.error || (deposits.data && !deposit)) {
    return (
      <Link className={LINK_BUTTON} to={`/invoices?invoice=${encodeURIComponent(item.invoiceId)}`}>
        Open the invoice
      </Link>
    );
  }
  if (!deposit) return null;
  return <MatchDialog deposit={deposit} invoiceId={item.invoiceId} pickInvoice onClose={onClose} onMatched={onClose} />;
}

function CheckAndApprove({ item }: { item: Item<"checkAndApprove"> }) {
  const review = useSetReview();
  const toast = useToast();
  const open = item.groups.filter((g) => !g.locked);
  const all = open.flatMap((g) => g.entryIds);
  const busy = review.isPending;
  const approve = (entryIds: string[]) =>
    review.mutate(
      { entryIds, status: "reviewed" },
      { onError: (e) => toast.show(`Could not approve: ${e.message}`, { tone: "error" }) },
    );
  return (
    <li className="mb-needs__item mb-needs__item--groups">
      <span className="mb-needs__text">{approveHeading(item.total)}</span>
      {all.length > 0 ? (
        <span className="mb-needs__actions">
          <Button
            size="sm"
            variant="primary"
            aria-disabled={busy || undefined}
            onClick={busy ? undefined : () => approve(all)}
          >{`Approve all ${all.length}`}</Button>
        </span>
      ) : null}
      <ul className="mb-needs-groups">
        {item.groups.map((g) => (
          <ApproveGroupRow
            key={groupKey(g)}
            group={g}
            busy={busy}
            onApprove={(group: ApproveGroup) => approve(group.entryIds)}
          />
        ))}
      </ul>
    </li>
  );
}

/** Groups split by source, category and lock as well as payee: the first entry id is unique to a group. */
const groupKey = (g: { key: string; entryIds: string[] }): string => `${g.key}:${g.entryIds[0] ?? ""}`;

function NeedsCategory({ item }: { item: Item<"needsCategory"> }) {
  return (
    <li className="mb-needs__item mb-needs__item--groups">
      <span className="mb-needs__text">{needsCategoryHeading(item.total)}</span>
      <ul className="mb-needs-groups">
        {item.groups.map((g) => (
          <CategoryGroupRow key={groupKey(g)} group={g} />
        ))}
      </ul>
    </li>
  );
}

function ReadyToLock({ item, today }: { item: Item<"readyToLock">; today: IsoDate }) {
  const close = useCloseBooks();
  const toast = useToast();
  const month = monthName(item.month, today);
  const busy = close.isPending;
  const lock = () =>
    close.mutate(
      { date: item.through },
      {
        onSuccess: () => toast.show(`Books closed through ${formatDate(item.through, "long")}`, { tone: "success" }),
        onError: (e) => toast.show(`Could not lock ${month}: ${e.message}`, { tone: "error" }),
      },
    );
  return (
    <Line text={`${month} is ready to lock`}>
      <Button size="sm" aria-disabled={busy || undefined} onClick={busy ? undefined : lock}>
        {`Lock ${month}`}
      </Button>
    </Line>
  );
}
