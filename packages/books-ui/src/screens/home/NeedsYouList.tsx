import { type ReactNode, useCallback, useRef, useState } from "react";
import { Link } from "react-router";
import {
  isSyncAlreadyRunning,
  useAccountantWords,
  useCategorizeWaiting,
  useCloseBooks,
  useMercuryAccounts,
  useNeedsYou,
  useSetMercuryMapping,
  useSetReview,
  useSourceAccounts,
  useSyncMercury,
  useUnmatchedDeposits,
} from "../../api/hooks";
import type {
  ApproveGroup,
  IsoDate,
  MercuryAccount,
  MercuryMappingChoice,
  NeedsYouItem,
  RowGroup,
  SourceAccount,
  SyncFix,
} from "../../api/types";
import { Button } from "../../components/Button";
import { Panel } from "../../components/coach/Panel";
import { ErrorAlert } from "../../components/ErrorAlert";
import { HelpTerm } from "../../components/HelpTerm";
import { loadState } from "../../components/loadState";
import { useToast } from "../../components/Toast";
import { formatDate } from "../../format/date";
import { plainStoredError } from "../../format/plainError";
import { MatchDialog } from "../invoices/MatchDialog";
import { taskFix } from "../tasks/taskFix";
import { type AfterWrite, ApproveGroupRow, CategoryGroupRow } from "./GroupRow";
import { Card } from "./HomeCard";
import {
  aiNoteText,
  approveHeading,
  booksNotBankText,
  categorizeOutcomeText,
  caughtUpText,
  continueText,
  cpaText,
  dollars,
  matchPaymentText,
  monthName,
  needsCategoryHeading,
  newMercuryText,
  rowsText,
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
 * The "Needs you" list: everything that needs the owner, in the engine's order, each with what to press; "All caught
 * up" when nothing does. When nothing else waits on Questions either (`nothingWaits`, the badge's count, R24) that line
 * is the page's one empty state, in a mint panel. `hideReadyToLock` (Questions) leaves out the month to lock: Questions
 * shows it as its Wrap up card, and says "Nothing else needs you." when that was the only item.
 */
export function NeedsYouList(props: { today: IsoDate; hideReadyToLock?: boolean; nothingWaits: boolean }) {
  const { today, hideReadyToLock, nothingWaits } = props;
  const needs = useNeedsYou();
  const data = needs.data;
  // After an approve or a pick the row that had focus is gone (or moved): focus goes to the list's heading, and the
  // toast announces what happened.
  const heading = useRef<HTMLHeadingElement>(null);
  const afterWrite = useCallback(() => heading.current?.focus(), []);
  let body: ReactNode;
  const load = loadState(needs);
  if (load.kind === "failed") body = <ErrorAlert message={`Could not load what needs you: ${load.error.message}`} />;
  else if (!data) body = <p className="mb-report__loading">Loading…</p>;
  else if (data.items.length === 0) body = <CaughtUp syncedAt={data.syncedAt} nothingWaits={nothingWaits} />;
  else {
    // Questions shows "ready to lock" as its Wrap up card instead of a line here.
    const items = hideReadyToLock ? data.items.filter((i) => i.kind !== "readyToLock") : data.items;
    body =
      items.length === 0 ? (
        <p className="mb-needs__empty">Nothing else needs you.</p>
      ) : (
        <Items items={items} today={today} afterWrite={afterWrite} />
      );
  }
  return (
    <Card title="Needs you" wide className="mb-needs-card" headingRef={heading}>
      {body}
    </Card>
  );
}

/** The empty list: all caught up; with nothing else waiting either, as the mint panel that says when more will come. */
function CaughtUp({ syncedAt, nothingWaits }: { syncedAt: string | null; nothingWaits: boolean }) {
  const text = caughtUpText(syncedAt, new Date());
  if (!nothingWaits) return <p className="mb-needs__empty">{text}</p>;
  return (
    <Panel tone="mint">
      <p className="mb-needs__empty">{`${text} New questions appear here after the next sync.`}</p>
    </Panel>
  );
}

/** An item's own identity (never its place in the list), so a row's local state stays with it as others go. */
function itemKey(item: NeedsYouItem): string {
  switch (item.kind) {
    case "syncProblem":
      return `${item.kind}:${item.code}:${item.mercuryAccountId ?? ""}:${item.message}`;
    case "continueImport":
      return `${item.kind}:${item.batchId}`;
    case "newMercuryAccount":
      return `${item.kind}:${item.mercuryAccountId}`;
    case "booksNotBank":
      return `${item.kind}:${item.sourceAccountId}:${item.endDate}`;
    case "toFix":
      return `${item.kind}:${item.taskId}`;
    case "matchPayment":
      return `${item.kind}:${item.invoiceId}:${item.bankTransactionId}`;
    case "readyToLock":
      return `${item.kind}:${item.month}`;
    case "cpaReady":
      return `${item.kind}:${item.taxYear}`;
    // One of each at most.
    case "aiNote":
    case "checkAndApprove":
    case "needsCategory":
      return item.kind;
  }
}

function Items(props: { items: NeedsYouItem[]; today: IsoDate; afterWrite: AfterWrite }) {
  const { items, today, afterWrite } = props;
  // The Mercury account list, only when an item needs it (an account to add, or one to archive). Undefined while it
  // loads; a failed load counts as an empty list (Add then leads to Settings).
  const mercury = useMercuryAccounts(
    items.some((i) => i.kind === "newMercuryAccount" || (i.kind === "syncProblem" && i.fix === "archiveAccount")),
  );
  const listed = mercury.error ? [] : mercury.data;
  return (
    <ul className="mb-needs">
      {items.map((item) => (
        <ItemLine key={itemKey(item)} item={item} today={today} mercury={listed} afterWrite={afterWrite} />
      ))}
    </ul>
  );
}

interface ItemLineProps {
  item: NeedsYouItem;
  today: IsoDate;
  /** Undefined while the Mercury account list loads. */
  mercury: MercuryAccount[] | undefined;
  afterWrite: AfterWrite;
}

function ItemLine(props: ItemLineProps) {
  const { item, today } = props;
  switch (item.kind) {
    case "syncProblem":
      return <SyncProblem item={item} mercury={props.mercury ?? []} />;
    case "aiNote":
      return <AiNote item={item} />;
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
      return <CheckAndApprove item={item} afterWrite={props.afterWrite} />;
    case "needsCategory":
      return <NeedsCategory item={item} afterWrite={props.afterWrite} />;
    case "readyToLock":
      return <ReadyToLock item={item} today={today} />;
    case "cpaReady":
      return <CpaReady item={item} />;
  }
}

const SYNC_FIX_LABEL: Record<SyncFix, string> = {
  replaceToken: "Replace token",
  tryAgain: "Try again",
  archiveAccount: "Archive it",
  seeWhy: "See why",
  retryOrSkip: "Try again",
};

/** The account's row on Settings → Mercury connection: its evidence, and what it maps to (with "Don't sync"). */
export const mappingRow = (mercuryAccountId: string): string =>
  `/settings#mercury-account-${encodeURIComponent(mercuryAccountId)}`;

/** "Ready for Priya: 3 steps left", linking to Year end. */
function CpaReady({ item }: { item: Item<"cpaReady"> }) {
  const { who } = useAccountantWords();
  return <Line text={<Link to={`/taxes/year-end?year=${item.taxYear}`}>{cpaText(item.stepsLeft, who)}</Link>} />;
}

/** Where a sync fix that is a place to go leads (`tryAgain` runs the sync instead). */
function syncFixTo(item: Item<"syncProblem">, mercury: MercuryAccount[]): string {
  const id = item.mercuryAccountId;
  if (item.fix === "seeWhy" && id) return mappingRow(id);
  if (item.fix === "archiveAccount") {
    const source = mercury.find((a) => a.mercuryAccountId === id)?.sourceAccountId;
    return source ? `/accounts?edit=${encodeURIComponent(source)}` : "/accounts";
  }
  return "/settings#mercury";
}

/**
 * A sync failure, in the engine's own words, with its fix. `tryAgain` and `retryOrSkip` run the sync; `retryOrSkip`
 * also offers "Don't sync" on the account's Settings row (N2).
 */
function SyncProblem({ item, mercury }: { item: Item<"syncProblem">; mercury: MercuryAccount[] }) {
  const sync = useSyncMercury();
  const toast = useToast();
  const label = SYNC_FIX_LABEL[item.fix];
  // A saved error code is worded plainly (a bank token that stopped working); other messages are shown as they are.
  const message = plainStoredError(item.code, item.message).message;
  // Account fixes repeat per account: the message names which.
  const named = (text: string) => (item.mercuryAccountId ? `${text}: ${message}` : undefined);
  // A run already going is followed in the header (#70), never an error.
  const tryAgain = () =>
    sync.mutate(undefined, {
      onError: (e) => {
        if (!isSyncAlreadyRunning(e)) toast.show(`Could not sync: ${e.message}`, { tone: "error" });
      },
    });
  return (
    <Line text={message}>
      {item.fix === "tryAgain" || item.fix === "retryOrSkip" ? (
        <Button
          size="sm"
          aria-disabled={sync.isPending || undefined}
          aria-label={named(sync.isPending ? "Syncing…" : label)}
          onClick={sync.isPending ? undefined : tryAgain}
        >
          {sync.isPending ? "Syncing…" : label}
        </Button>
      ) : (
        <Link className={LINK_BUTTON} to={syncFixTo(item, mercury)} aria-label={named(label)}>
          {label}
        </Link>
      )}
      {item.fix === "retryOrSkip" && item.mercuryAccountId ? (
        <Link className={LINK_BUTTON} to={mappingRow(item.mercuryAccountId)} aria-label={named("Don't sync")}>
          Don't sync
        </Link>
      ) : null}
    </Line>
  );
}

/** The AI note; when the reason is sign-in, a link to the AI providers in Settings (spec §5.2). */
function AiNote({ item }: { item: Item<"aiNote"> }) {
  return (
    <Line text={aiNoteText(item.code)}>
      {item.code === "NOT_SIGNED_IN" ? (
        <Link className={LINK_BUTTON} to="/settings#ai-providers">
          AI settings
        </Link>
      ) : null}
    </Line>
  );
}

/** What "Add" does: wait for the lists, map in one click, or send the owner to the mapping in Settings. */
type AddPlan = { wait: true } | { choice: MercuryMappingChoice } | { setUp: true };

/**
 * Review I5: one click only when it can't make a second copy of an account the books hold: the listing names an
 * existing account, or Mercury's kind is known and no live account of its class exists. Otherwise (a live account of
 * the class may be this one, the kind is unknown, or a list failed to load) the owner chooses on the account's
 * Settings row. `sources` is null when the books' account list failed to load, undefined while it loads.
 */
function addPlan(
  account: MercuryAccount | undefined,
  sources: SourceAccount[] | null | undefined,
  loaded: boolean,
): AddPlan {
  if (sources === null) return { setUp: true };
  if (!loaded || sources === undefined) return { wait: true };
  const proposal = account?.proposal;
  if (!account || !proposal) return { setUp: true };
  if ("sourceAccountId" in proposal) return { choice: { sourceAccountId: proposal.sourceAccountId } };
  const cls = account.source === "credit" ? "card" : "bank";
  const kind = proposal.create.kind;
  if (kind === null || sources.some((a) => !a.archived && a.accountClass === cls)) return { setUp: true };
  return { choice: { create: { name: proposal.create.name, kind } } };
}

function NewMercuryAccount({ item, mercury }: { item: Item<"newMercuryAccount">; mercury?: MercuryAccount[] }) {
  const setMapping = useSetMercuryMapping();
  const sources = useSourceAccounts();
  const toast = useToast();
  const account = mercury?.find((a) => a.mercuryAccountId === item.mercuryAccountId);
  const plan = addPlan(account, sources.error ? null : sources.data, mercury !== undefined);
  const busy = setMapping.isPending;
  const map = (choice: MercuryMappingChoice) =>
    setMapping.mutate(
      { mercuryAccountId: item.mercuryAccountId, choice },
      { onError: (e) => toast.show(`Could not set up ${item.name}: ${e.message}`, { tone: "error" }) },
    );
  const waiting = busy || "wait" in plan;
  return (
    <Line text={newMercuryText(item.name)}>
      {"setUp" in plan ? (
        <Link className={LINK_BUTTON} to={mappingRow(item.mercuryAccountId)}>{`Set up ${item.name}`}</Link>
      ) : (
        <Button
          size="sm"
          aria-disabled={waiting || undefined}
          onClick={waiting || !("choice" in plan) ? undefined : () => map(plan.choice)}
        >{`Add ${item.name}`}</Button>
      )}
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

/** Check against the bank for the account and month whose books and bank differ. */
export function booksNotBankTo(item: Item<"booksNotBank">): string {
  const params = new URLSearchParams({
    account: item.sourceAccountId,
    year: item.endDate.slice(0, 4),
    end: item.endDate,
  });
  return `/reconciliation?${params.toString()}`;
}

function BooksNotBank({ item, today }: { item: Item<"booksNotBank">; today: IsoDate }) {
  return (
    <Line text={booksNotBankText(item, today)}>
      <Link
        className={LINK_BUTTON}
        to={booksNotBankTo(item)}
        aria-label={`Fix ${item.accountName}, ${monthName(item.endDate, today)}`}
      >
        Fix
      </Link>
    </Line>
  );
}

function ToFix({ item }: { item: Item<"toFix"> }) {
  const fix = taskFix({ ...item, id: item.taskId, kind: item.taskKind });
  return (
    <Line text={item.title}>
      <Link className={LINK_BUTTON} to={fix.to} aria-label={`${fix.label}: ${item.title}`}>
        {fix.label}
      </Link>
    </Line>
  );
}

/** The invoice a payment is matched to, on Invoices (where the dialog falls back to when the deposit is gone). */
export const matchPaymentTo = (item: Item<"matchPayment">): string =>
  `/invoices?invoice=${encodeURIComponent(item.invoiceId)}`;

/** "Match a payment to an invoice": opens the invoice matching for that deposit and invoice. */
function MatchPayment({ item }: { item: Item<"matchPayment"> }) {
  const [open, setOpen] = useState(false);
  const invoice = item.invoiceNumber ?? "an invoice";
  return (
    <Line text={matchPaymentText(item.amountCents, item.invoiceNumber)}>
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
      <Link className={LINK_BUTTON} to={matchPaymentTo(item)}>
        Open the invoice
      </Link>
    );
  }
  if (!deposit) return null;
  return <MatchDialog deposit={deposit} invoiceId={item.invoiceId} pickInvoice onClose={onClose} onMatched={onClose} />;
}

function CheckAndApprove({ item, afterWrite }: { item: Item<"checkAndApprove">; afterWrite: AfterWrite }) {
  const review = useSetReview();
  const toast = useToast();
  const open = item.groups.filter((g) => !g.locked);
  const all = open.flatMap((g) => g.entryIds);
  const busy = review.isPending;
  // `mutateAsync`: approving the last group empties the list, and this item goes with it before the write settles.
  const approve = (entryIds: string[], from?: string) =>
    void review.mutateAsync({ entryIds, status: "reviewed" }).then(
      () => {
        const what = `Approved ${rowsText(entryIds.length)}`;
        toast.show(from ? `${what} from ${from}` : what, { tone: "success" });
        afterWrite();
      },
      (e: Error) => toast.show(`Could not approve: ${e.message}`, { tone: "error" }),
    );
  return (
    <li className="mb-needs__item mb-needs__item--groups">
      <span className="mb-needs__text">
        {approveHeading(item.total)}
        <HelpTerm id="waiting-for-your-ok" />
      </span>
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
            onApprove={(group: ApproveGroup) => approve(group.entryIds, group.label)}
            afterWrite={afterWrite}
          />
        ))}
      </ul>
    </li>
  );
}

/** A group is one payee and direction, in a locked month or not; an approve group also one source and category. */
const groupKey = (g: RowGroup | ApproveGroup): string =>
  "source" in g
    ? `${g.key}:${g.direction}:${g.locked}:${g.source}:${g.ledgerId}`
    : `${g.key}:${g.direction}:${g.locked}`;

function NeedsCategory({ item, afterWrite }: { item: Item<"needsCategory">; afterWrite: AfterWrite }) {
  const categorize = useCategorizeWaiting();
  const toast = useToast();
  const busy = categorize.isPending;
  // "Categorize for you" on demand: same as last time, then AI. Rows it fills move to "waiting for your OK".
  const suggest = () =>
    void categorize.mutateAsync({}).then(
      (o) => {
        const tone = o.status === "done" ? "success" : o.status === "aiFailed" ? "error" : "info";
        toast.show(categorizeOutcomeText(o) ?? "Nothing new to suggest", { tone });
        afterWrite();
      },
      (e: Error) => toast.show(`Could not suggest categories: ${e.message}`, { tone: "error" }),
    );
  return (
    <li className="mb-needs__item mb-needs__item--groups">
      <span className="mb-needs__text">{needsCategoryHeading(item.total)}</span>
      <span className="mb-needs__actions">
        <Button size="sm" aria-disabled={busy || undefined} onClick={busy ? undefined : suggest}>
          {busy ? "Suggesting…" : "Suggest categories"}
        </Button>
      </span>
      <ul className="mb-needs-groups">
        {item.groups.map((g) => (
          <CategoryGroupRow key={groupKey(g)} group={g} afterWrite={afterWrite} />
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
        onSuccess: () => toast.show(`Locked through ${formatDate(item.through, "long")}`, { tone: "success" }),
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
