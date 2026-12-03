// The card-payment worksheet (Plan 5 P5-13, approach E). Each `cardPaymentToCardPayable` task is a payment from a
// non-card account that Mercury Books booked straight to a card liability without saying which card it paid. The owner
// picks the card. When that card has a counterpart row for the payment, where the counterpart's other side is booked
// decides (final-review ruling, so the pair nets to zero): on Credit Card Payments in Transit (19300) the payment moves
// there; on the payment's own liability ledger the pair already nets, so it is only resolved; anywhere else it is
// refused. With no counterpart, the payment moves to 19300 when the card has no rows in the books yet. Otherwise it
// would land on the card's own ledger, and that is checked against the card's Mercury statements first: a statement
// ending on or after the date the payment would post on already includes the posting (a closed entry posts on the
// correction date, an open one on its own date), so the card's statements already balance without it (it was paid
// to a card at another issuer): refused; a card linked to Mercury (mapped to a Mercury account, or of Mercury
// origin) with no statements stored cannot be checked: refused. A closed entry gets a prior-period correction, an
// open one is recategorized in place, and one already on the target is only resolved (ruling G7). Amounts are the books' (`bookedCentsSql`), never a bank row's
// stored `amount_cents`.
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { classOf, type SourceAccountKind } from "../accounts/source-accounts.ts";
import { businessDaysBetween } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { ledgers, sourceAccounts, tasks } from "../db/schema.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { clearingLedger, findClearingLedger } from "../import/transfers.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { assertWritableCompany, type CompanyState, loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import { postPriorPeriodCorrection } from "../ledger/corrections.ts";
import { assertNoInvoicePayment, recategorizeEntry, type Split } from "../ledger/edit.ts";
import { assertDateOpen, isLocked, validateDate } from "../ledger/entry-validation.ts";
import { NotFoundError } from "../ledger/errors.ts";
import { assertPriorPeriodAllowed, type PriorPeriodOptions } from "../members/roles.ts";
import type { Cents } from "../money.ts";
import { inList } from "../queries/shared.ts";
import { addDays } from "../reports/periods.ts";
import { payeeKey } from "../rules/suggest.ts";
import { centsToDecimal, csvLine, formulaSafe } from "../tax/csv.ts";
import { CARD_PAYABLE_LEDGER_SQL, NON_CARD_SOURCE_SQL } from "./detectors.ts";

const KIND = "cardPaymentToCardPayable";
/** A counterpart is dated within this many business days of the payment. */
const COUNTERPART_BUSINESS_DAYS = 5;

export type CardPaymentErrorCode =
  | "WRONG_TASK_KIND"
  | "TASK_NOT_OPEN"
  | "NOT_A_CARD"
  /** The task's entry no longer has a bank line on a non-card account (unlinked or reclassified since detection). */
  | "NO_PAYMENT_LINE"
  /**
   * The chosen card's counterpart row is booked neither to the card-payment clearing ledger nor to the payment's own
   * liability ledger (or its counterparts disagree): any posting would leave a stray balance, so nothing is recorded.
   */
  | "COUNTERPART_BOOKED_ELSEWHERE"
  /**
   * The chosen card has no counterpart for the payment, and a stored Mercury statement of the card ends on or after the
   * date the payment would post on: the statement already balances without it, so it went to another card.
   */
  | "CARD_STATEMENTS_ALREADY_BALANCE"
  /**
   * The chosen card is linked to Mercury (mapped, or of Mercury origin) but none of its statements are stored, so the books can't tell
   * whether the payment belongs to it: its statements must be loaded first.
   */
  | "CARD_STATEMENTS_NOT_LOADED";

export class CardPaymentError extends Error {
  readonly code: CardPaymentErrorCode;
  constructor(code: CardPaymentErrorCode, message: string) {
    super(message);
    this.name = "CardPaymentError";
    this.code = code;
  }
}

export interface PaidCard {
  sourceAccountId: string;
  name: string;
}

/** Where a recorded payment's liability lines went: 19300 or the card's own ledger. */
export interface CardPaymentTarget {
  ledgerId: string;
  name: string;
}

/**
 * How a counterpart pairs with the payment, by where its other side is booked: on the card-payment clearing ledger
 * (the payment moves there and the two net), on the payment's own liability ledger (they already net: resolve only),
 * or anywhere else, split, or reversed (refused).
 */
export type CounterpartPairing = "clearing" | "sameLedger" | "elsewhere";

export interface CardCounterpart {
  sourceAccountId: string;
  bankTransactionId: string;
  date: string;
  /** The one ledger its other side sits on (net over its entry and any correction of it); null when not one ledger. */
  bookedTo: { ledgerId: string; name: string } | null;
  pairing: CounterpartPairing;
}

export interface CardPaymentRow {
  taskId: string;
  status: "open" | "resolved" | "dismissed";
  entryId: string;
  date: string;
  /** The payment's bank row in the books' terms: negative for money out. */
  amountCents: Cents;
  description: string;
  sourceAccountName: string;
  counterparty: string | null;
  methodKind: string | null;
  mercuryCategory: string | null;
  cardLast4: string | null;
  /** The card liability Mercury Books booked it to, as detection found it. */
  liabilityLedgerName: string;
  locked: boolean;
  /** `payeeKey(counterparty ?? description)`. */
  payeeGroup: string;
  paidCard: PaidCard | null;
  /** Set once recorded (ruling G7). */
  movedTo: CardPaymentTarget | null;
  /**
   * Card rows with the opposite, equal amount within 5 business days: the card's own "payment received" row, each
   * with where it is booked and so what recording to its card does (`pairing`).
   */
  counterparts: CardCounterpart[];
}

export interface CardAccount {
  sourceAccountId: string;
  name: string;
  last4: string | null;
  /** Bank rows on the card that have an entry in the books. */
  rowsInBooks: number;
}

export interface CardPaidInput {
  taskIds: string[];
  cardSourceAccountId: string;
  /** The correction date for closed entries; default the day after the close date. */
  correctionDate?: string;
}

export interface CardPaidResult {
  corrected: number;
  recategorized: number;
  /** Already on the target: resolved with its card, nothing posted. */
  unchanged: number;
}

interface TaskDetail {
  ledgerName?: string;
  paidCard?: PaidCard;
  movedTo?: CardPaymentTarget;
}

interface PaymentSqlRow extends Record<string, unknown> {
  task_id: string;
  status: CardPaymentRow["status"];
  detail: TaskDetail | null;
  entry_id: string;
  date: string;
  amount_cents: string;
  description: string;
  source_account_name: string;
  counterparty: string | null;
  method_kind: string | null;
  mercury_category: string | null;
  card_last4: string | null;
  /** The ledgers of the payment entry's non-bank lines: its current booking. */
  booked_ledger_ids: string[];
}

/** The worksheet's tasks matching `where` (on `t`), each with the payment's bank row, as the detector finds it. */
async function paymentRows(db: DbOrTx, companyId: string, where: SQL): Promise<PaymentSqlRow[]> {
  const res = await db.execute<PaymentSqlRow>(sql`
    select t.id as task_id, t.status, t.detail, e.id as entry_id, e.entry_date::text as date,
      ${bookedCentsSql(sql.raw("bt"))}::text as amount_cents,
      coalesce(bt.description, e.description, '') as description, sa.name as source_account_name,
      bt.counterparty, bt.method_kind, bt.mercury_category, bt.card_last4,
      array(select distinct bl.ledger_id from journal_lines bl
        where bl.journal_entry_id = e.id and bl.bank_transaction_id is null) as booked_ledger_ids
    from tasks t
      join journal_entries e on e.id = t.journal_entry_id
      join lateral (
        select sl.bank_transaction_id as id from journal_lines sl
          join bank_transactions pb on pb.id = sl.bank_transaction_id
          join source_accounts ps on ps.id = pb.source_account_id
          left join ledgers sg on sg.id = ps.ledger_id
        where sl.journal_entry_id = e.id and ${NON_CARD_SOURCE_SQL}
        order by sl.sort_order, sl.id limit 1) pay on true
      join bank_transactions bt on bt.id = pay.id
      join source_accounts sa on sa.id = bt.source_account_id
    where t.company_id = ${companyId} and t.kind = ${KIND} and ${where}
    order by e.entry_date, e.id`);
  return res.rows;
}

function toRow(r: PaymentSqlRow, closeDate: string | null): CardPaymentRow {
  const detail = r.detail ?? {};
  return {
    taskId: r.task_id,
    status: r.status,
    entryId: r.entry_id,
    date: r.date,
    amountCents: BigInt(r.amount_cents),
    description: r.description,
    sourceAccountName: r.source_account_name,
    counterparty: r.counterparty,
    methodKind: r.method_kind,
    mercuryCategory: r.mercury_category,
    cardLast4: r.card_last4,
    liabilityLedgerName: detail.ledgerName ?? "",
    locked: isLocked(r.date, closeDate),
    payeeGroup: payeeKey(r.counterparty ?? r.description),
    paidCard: detail.paidCard ?? null,
    movedTo: detail.movedTo ?? null,
    counterparts: [],
  };
}

interface CardRowSql extends Record<string, unknown> {
  bt_id: string;
  source_account_id: string;
  kind: SourceAccountKind | null;
  fat: string | null;
  cents: string;
  date: string;
}

/**
 * Bank rows in the books dated `from`..`to` whose books' amount is one of `amounts`, on card source accounts
 * (`classOf`). A row's date is its original entry's (a correction linked to the row never moves it).
 */
async function cardRowsIn(db: DbOrTx, companyId: string, amounts: Cents[], from: string, to: string) {
  const res = await db.execute<CardRowSql>(sql`
    select bt.id as bt_id, bt.source_account_id, sa.kind, lg.financial_account_type as fat,
      b.cents::text as cents, d.date::text as date
    from bank_transactions bt
      join source_accounts sa on sa.id = bt.source_account_id
      left join ledgers lg on lg.id = sa.ledger_id
      cross join lateral (select ${bookedCentsSql(sql.raw("bt"))} as cents) b
      cross join lateral (
        select e.entry_date as date from journal_lines l join journal_entries e on e.id = l.journal_entry_id
        where l.bank_transaction_id = bt.id
        order by (e.corrects_entry_id is not null), e.entry_date, e.id limit 1) d
    where bt.company_id = ${companyId} and b.cents::text in ${inList(amounts.map(String))}
      and d.date between ${from}::date and ${to}::date
    order by d.date, bt.id`);
  return res.rows.filter((r) => classOf(r.kind, r.fat) === "card");
}

interface OtherSideSql extends Record<string, unknown> {
  bt_id: string;
  ledger_id: string;
  name: string;
  cents: string;
}

/**
 * Where each card row's other side is booked: the ledgers (not the card's own, not its bank line) whose lines over
 * the row's original entry and every entry correcting it don't net to zero, by row.
 */
async function otherSides(db: DbOrTx, btIds: string[]): Promise<Map<string, OtherSideSql[]>> {
  const out = new Map<string, OtherSideSql[]>();
  if (btIds.length === 0) return out;
  const res = await db.execute<OtherSideSql>(sql`
    select c.bt_id, l.ledger_id, lg.name, sum(l.amount_cents)::text as cents
    from (
      select bt.id as bt_id, sa.ledger_id as card_ledger_id,
        (select e.id from journal_lines bl join journal_entries e on e.id = bl.journal_entry_id
          where bl.bank_transaction_id = bt.id
          order by (e.corrects_entry_id is not null), e.entry_date, e.id limit 1) as entry_id
      from bank_transactions bt join source_accounts sa on sa.id = bt.source_account_id
      where bt.id in ${inList(btIds)}) c
      join journal_entries e on e.id = c.entry_id or e.corrects_entry_id = c.entry_id
      join journal_lines l on l.journal_entry_id = e.id
      join ledgers lg on lg.id = l.ledger_id
    where l.bank_transaction_id is distinct from c.bt_id and l.ledger_id is distinct from c.card_ledger_id
    group by c.bt_id, l.ledger_id, lg.name
    having sum(l.amount_cents) <> 0`);
  for (const r of res.rows) out.set(r.bt_id, [...(out.get(r.bt_id) ?? []), r]);
  return out;
}

/**
 * How a counterpart pairs with payment `p` (ruling: the pair must net to zero). Its other side is one ledger taking
 * the payment's amount (−A against the card's +A); on the clearing ledger it is `clearing`, on the payment's only
 * booked ledger `sameLedger`; anything else (another ledger, a split, a reversal) is `elsewhere`.
 */
function pairingOf(
  sides: OtherSideSql[] | undefined,
  p: PaymentSqlRow,
  clearingId: string | null,
): Pick<CardCounterpart, "bookedTo" | "pairing"> {
  const [only, ...more] = sides ?? [];
  const one = only && more.length === 0 && BigInt(only.cents) === BigInt(p.amount_cents);
  const bookedTo = one ? { ledgerId: only.ledger_id, name: only.name } : null;
  if (bookedTo && bookedTo.ledgerId === clearingId) return { bookedTo, pairing: "clearing" };
  const [booked, ...split] = p.booked_ledger_ids;
  if (bookedTo && split.length === 0 && booked === bookedTo.ledgerId) return { bookedTo, pairing: "sameLedger" };
  return { bookedTo, pairing: "elsewhere" };
}

/**
 * The worksheet rows for `found`, each with its counterparts: card rows booking the opposite, equal amount within 5
 * business days, each with where its other side is booked and how it pairs (`pairingOf`).
 */
async function withCounterparts(
  db: DbOrTx,
  companyId: string,
  found: PaymentSqlRow[],
  closeDate: string | null,
): Promise<CardPaymentRow[]> {
  if (found.length === 0) return [];
  const amounts = [...new Set(found.map((r) => -BigInt(r.amount_cents)))];
  const dates = found.map((r) => r.date).sort();
  // Five business days never span more than nine calendar days.
  const from = addDays(dates[0] ?? "", -9);
  const to = addDays(dates[dates.length - 1] ?? "", 9);
  const cards = await cardRowsIn(db, companyId, amounts, from, to);
  const sides = await otherSides(
    db,
    cards.map((c) => c.bt_id),
  );
  const clearingId = (await clearingLedger(db, companyId, "cardPayment"))?.id ?? null;
  return found.map((p) => {
    const r = toRow(p, closeDate);
    const counterparts = cards
      .filter((c) => BigInt(c.cents) === -r.amountCents)
      .filter((c) => businessDaysBetween(c.date, r.date) <= COUNTERPART_BUSINESS_DAYS)
      .map((c) => ({
        sourceAccountId: c.source_account_id,
        bankTransactionId: c.bt_id,
        date: c.date,
        ...pairingOf(sides.get(c.bt_id), p, clearingId),
      }));
    return { ...r, counterparts };
  });
}

/** The worksheet's rows (`open` tasks only, or every status), oldest first. */
export async function listCardPayments(
  db: DbOrTx,
  companyId: string,
  opts: { status: "open" | "all" },
): Promise<CardPaymentRow[]> {
  const { closeDate } = await loadCompany(db, companyId);
  const rows = await paymentRows(db, companyId, opts.status === "open" ? sql`t.status = 'open'` : sql`true`);
  return withCounterparts(db, companyId, rows, closeDate);
}

const CSV_HEADER = [
  "Date",
  "Paid",
  "Description",
  "From account",
  "Counterparty",
  "Mercury kind",
  "Mercury category",
  "Card last 4",
  "Booked to",
  "Status",
  "Paid card",
];

/**
 * The worksheet as CSV (ruling G25): CRLF lines, RFC 4180 quoting, text cells formula-safe. "Paid" is what left the
 * bank account, positive, as the worksheet shows it (T13-M3); it and the date are written as is.
 */
export function cardPaymentsCsv(rows: CardPaymentRow[]): string {
  const text = (v: string | null): string => formulaSafe(v ?? "");
  const lines = rows.map((r) =>
    csvLine([
      r.date,
      centsToDecimal(-r.amountCents),
      text(r.description),
      text(r.sourceAccountName),
      text(r.counterparty),
      text(r.methodKind),
      text(r.mercuryCategory),
      text(r.cardLast4),
      text(r.liabilityLedgerName),
      r.status,
      text(r.paidCard?.name ?? null),
    ]),
  );
  return [csvLine(CSV_HEADER), ...lines].join("");
}

interface CardAccountSql extends Record<string, unknown> {
  id: string;
  name: string;
  last4: string | null;
  kind: SourceAccountKind | null;
  fat: string | null;
  ledger_id: string | null;
  rows_in_books: number;
}

async function cardAccounts(db: DbOrTx, companyId: string): Promise<(CardAccount & { ledgerId: string | null })[]> {
  const res = await db.execute<CardAccountSql>(sql`
    select sa.id, sa.name, sa.last4, sa.kind, lg.financial_account_type as fat, sa.ledger_id,
      (select count(*) from bank_transactions bt where bt.source_account_id = sa.id
        and exists (select 1 from journal_lines l where l.bank_transaction_id = bt.id))::int as rows_in_books
    from source_accounts sa left join ledgers lg on lg.id = sa.ledger_id
    where sa.company_id = ${companyId}
    order by sa.name, sa.id`);
  return res.rows
    .filter((r) => classOf(r.kind, r.fat) === "card")
    .map((r) => ({
      sourceAccountId: r.id,
      name: r.name,
      last4: r.last4,
      rowsInBooks: Number(r.rows_in_books),
      ledgerId: r.ledger_id,
    }));
}

/** The company's card source accounts (Mercury cards and cards added by hand), by name. */
export async function listCardAccounts(db: DbOrTx, companyId: string): Promise<CardAccount[]> {
  return (await cardAccounts(db, companyId)).map(({ ledgerId: _ledgerId, ...card }) => card);
}

type Card = CardAccount & { ledgerId: string };

/** The chosen card: NOT_FOUND for an unknown account, NOT_A_CARD for one that isn't a card (or has no ledger). */
async function loadCard(tx: DbOrTx, companyId: string, id: string): Promise<Card> {
  const card = (await cardAccounts(tx, companyId)).find((c) => c.sourceAccountId === id);
  if (card?.ledgerId) return { ...card, ledgerId: card.ledgerId };
  const [found] = await tx
    .select({ id: sourceAccounts.id })
    .from(sourceAccounts)
    .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.id, id)));
  if (!found) throw new NotFoundError(`Source account ${id} not found`);
  throw new CardPaymentError("NOT_A_CARD", "A card payment must be recorded against a credit card account");
}

/** Every id is an open card-payment task: NOT_FOUND, then WRONG_TASK_KIND, then TASK_NOT_OPEN. */
async function assertOpenCardTasks(tx: DbOrTx, companyId: string, ids: string[]): Promise<void> {
  const found =
    ids.length === 0
      ? []
      : await tx
          .select({ id: tasks.id, kind: tasks.kind, status: tasks.status })
          .from(tasks)
          .where(and(eq(tasks.companyId, companyId), inArray(tasks.id, ids)));
  for (const id of ids) {
    const task = found.find((t) => t.id === id);
    if (!task) throw new NotFoundError(`Task ${id} not found`);
    if (task.kind !== KIND) throw new CardPaymentError("WRONG_TASK_KIND", "Only card payment tasks are recorded here");
    if (task.status !== "open") throw new CardPaymentError("TASK_NOT_OPEN", "This card payment is already settled");
  }
}

async function ledgerName(tx: DbOrTx, ledgerId: string): Promise<string> {
  const [row] = await tx.select({ name: ledgers.name }).from(ledgers).where(eq(ledgers.id, ledgerId));
  return row?.name ?? "";
}

/** Whether `card` has a stored Mercury statement ending on or after `postingDate` and whether it has any at all. */
async function statementState(tx: DbOrTx, companyId: string, card: Card, postingDate: string) {
  const res = await tx.execute<{ any: boolean; late: boolean; linked: boolean }>(sql`
    select exists (select 1 from mercury_statements ms
        where ms.company_id = ${companyId} and ms.ledger_id = ${card.ledgerId}) as any,
      exists (select 1 from mercury_statements ms
        where ms.company_id = ${companyId} and ms.ledger_id = ${card.ledgerId}
          and ms.end_date >= ${postingDate}::date) as late,
      (exists (select 1 from mercury_accounts ma
        where ma.company_id = ${companyId} and ma.source_account_id = ${card.sourceAccountId}
          and ma.mapping is not null)
        or exists (select 1 from source_accounts sa
          where sa.id = ${card.sourceAccountId} and sa.origin = 'mercury')) as linked`);
  const r = res.rows[0];
  return { any: r?.any === true, late: r?.late === true, linked: r?.linked === true };
}

/** Posting on the card's own ledger on `postingDate` is allowed only if its Mercury statements don't already cover it. */
async function assertStatementsAllow(tx: DbOrTx, companyId: string, card: Card, postingDate: string): Promise<void> {
  const state = await statementState(tx, companyId, card, postingDate);
  if (state.late) {
    throw new CardPaymentError(
      "CARD_STATEMENTS_ALREADY_BALANCE",
      "This card's Mercury statements already balance on and after that date without this payment, so it was paid to a different card",
    );
  }
  if (state.linked && !state.any) {
    throw new CardPaymentError(
      "CARD_STATEMENTS_NOT_LOADED",
      "Sync brings in this card's statements from Mercury. Sync first, so the app can check whether this payment belongs to it",
    );
  }
}

/**
 * Where the payment goes (`postingDate` is the date the plan posts on). With counterparts on the chosen card, the
 * ledger their other side is booked to, when they all agree on it and it is the clearing ledger (they net there) or
 * the payment's own (already netted: resolve only); else COUNTERPART_BOOKED_ELSEWHERE. With none: 19300 when the card
 * has no rows in the books yet; else the card's own ledger, unless its Mercury statements forbid it
 * (CARD_STATEMENTS_ALREADY_BALANCE, CARD_STATEMENTS_NOT_LOADED).
 */
async function targetFor(
  tx: DbOrTx,
  companyId: string,
  card: Card,
  p: CardPaymentRow,
  postingDate: string,
): Promise<CardPaymentTarget> {
  const pairs = p.counterparts.filter((c) => c.sourceAccountId === card.sourceAccountId);
  const [first] = pairs;
  if (!first) {
    if (card.rowsInBooks > 0) await assertStatementsAllow(tx, companyId, card, postingDate);
    const ledgerId = card.rowsInBooks === 0 ? await findClearingLedger(tx, companyId, "cardPayment") : card.ledgerId;
    return { ledgerId, name: await ledgerName(tx, ledgerId) };
  }
  const agree = pairs.every((c) => c.pairing === first.pairing && c.bookedTo?.ledgerId === first.bookedTo?.ledgerId);
  if (!first.bookedTo || first.pairing === "elsewhere" || !agree) {
    throw new CardPaymentError(
      "COUNTERPART_BOOKED_ELSEWHERE",
      "The card's own payment row is booked to another account, so recording this payment would leave a balance behind",
    );
  }
  return { ledgerId: first.bookedTo.ledgerId, name: first.bookedTo.name };
}

interface EntryLineSql extends Record<string, unknown> {
  id: string;
  ledger_id: string;
  ledger_name: string;
  amount_cents: string;
  memo: string | null;
  tag_ids: string[];
  bank: boolean;
  payable: boolean;
}

async function entryLines(tx: DbOrTx, entryId: string): Promise<EntryLineSql[]> {
  const res = await tx.execute<EntryLineSql>(sql`
    select l.id, l.ledger_id, lg.name as ledger_name, l.amount_cents::text as amount_cents, l.memo,
      coalesce((select array_agg(lt.tag_id order by lt.tag_id) from line_tags lt where lt.journal_line_id = l.id),
        '{}') as tag_ids,
      (l.bank_transaction_id is not null) as bank, ${CARD_PAYABLE_LEDGER_SQL} as payable
    from journal_lines l join ledgers lg on lg.id = l.ledger_id
    where l.journal_entry_id = ${entryId}
    order by l.sort_order, l.id`);
  return res.rows;
}

/** A card-liability line that is not already on the target: the lines the worksheet moves. */
const moves = (l: EntryLineSql, target: CardPaymentTarget): boolean =>
  !l.bank && l.payable && l.ledger_id !== target.ledgerId;

/** How one task is recorded (ruling G7): a correction (closed), a recategorize (open), or only resolved. */
export type CardPaidAction = "correct" | "recategorize" | "resolveOnly";

/** What recording one task would post, as `previewCardPaid` reports it and `recordCardPaid` posts it. */
export interface CardPaidPreview {
  taskId: string;
  action: CardPaidAction;
  /** The correction's date; else the entry's own date (a recategorize keeps it; resolve-only posts nothing). */
  date: string;
  targetLedger: { id: string; name: string };
  /** The card-liability lines that move to the target, signed as on the original entry (debit positive). */
  liabilityLines: { ledgerName: string; amountCents: Cents }[];
}

/** One task's plan: the payment, its target, the entry's lines and the ones that move, the action and its date. */
interface PlannedPayment {
  payment: CardPaymentRow;
  target: CardPaymentTarget;
  lines: EntryLineSql[];
  moved: EntryLineSql[];
  action: CardPaidAction;
  date: string;
}

interface CardPaidPlan {
  card: Card;
  payments: PlannedPayment[];
}

/**
 * One payment's plan, with the refusals its posting would raise checked here, before anything is written: the
 * correction itself, for a caller who may not post one (PRIOR_PERIOD_NOT_ALLOWED), its date's (INVALID_DATE,
 * CLOSED_PERIOD) and the recategorize's MATCHED_TO_INVOICE, by their own checks.
 */
async function planPayment(
  tx: DbOrTx,
  companyId: string,
  card: Card,
  p: CardPaymentRow,
  dates: { closeDate: string | null; correctionDate: string | null },
  opts: PriorPeriodOptions,
): Promise<PlannedPayment> {
  // A closed entry posts on the correction date; an open one stays on its own date.
  const postingDate = p.locked ? (dates.correctionDate ?? p.date) : p.date;
  const target = await targetFor(tx, companyId, card, p, postingDate);
  const lines = await entryLines(tx, p.entryId);
  const moved = lines.filter((l) => moves(l, target));
  const action: CardPaidAction = moved.length === 0 ? "resolveOnly" : p.locked ? "correct" : "recategorize";
  const date = action === "correct" ? postingDate : p.date;
  if (action === "correct") {
    assertPriorPeriodAllowed(opts);
    validateDate(date);
    assertDateOpen(date, dates.closeDate);
  }
  if (action === "recategorize") {
    await assertNoInvoicePayment(
      tx,
      lines.filter((l) => l.bank).map((l) => l.id),
    );
  }
  return { payment: p, target, lines, moved, action, date };
}

/**
 * What recording `input` does, task by task, writing nothing; `recordCardPaid` posts exactly this plan. `company` is
 * locked for the recording, not for its preview. Checks, in order: NOT_FOUND / NOT_A_CARD (the card), then per task
 * NOT_FOUND, WRONG_TASK_KIND, TASK_NOT_OPEN; NO_PAYMENT_LINE (a task whose entry lost its non-card bank line); then
 * each payment's own posting checks (`planPayment`). The correction date is `correctionDate`, else the day after the
 * close date.
 */
async function planCardPaid(
  tx: Tx,
  companyId: string,
  { closeDate }: CompanyState,
  input: CardPaidInput,
  opts: PriorPeriodOptions,
): Promise<CardPaidPlan> {
  const card = await loadCard(tx, companyId, input.cardSourceAccountId);
  const ids = [...new Set(input.taskIds)];
  await assertOpenCardTasks(tx, companyId, ids);
  if (ids.length === 0) return { card, payments: [] };
  const rows = await paymentRows(tx, companyId, sql`t.id in ${inList(ids)}`);
  if (rows.length !== ids.length) {
    throw new CardPaymentError("NO_PAYMENT_LINE", "A card payment no longer has the bank line it was found with");
  }
  const found = await withCounterparts(tx, companyId, rows, closeDate);
  const correctionDate = input.correctionDate ?? (closeDate === null ? null : addDays(closeDate, 1));
  const payments: PlannedPayment[] = [];
  const dates = { closeDate, correctionDate };
  for (const p of found) payments.push(await planPayment(tx, companyId, card, p, dates, opts));
  return { card, payments };
}

/** What `recordCardPaid` would post for each task (ruling G7), from the same plan; refuses as it does, writes nothing. */
export async function previewCardPaid(
  db: DbOrTx,
  companyId: string,
  input: CardPaidInput,
  opts: PriorPeriodOptions = {},
): Promise<CardPaidPreview[]> {
  return db.transaction(async (tx) => {
    const company = await assertWritableCompany(tx, companyId); // no lock: a preview never waits for a writer
    const { payments } = await planCardPaid(tx, companyId, company, input, opts);
    return payments.map((pp) => ({
      taskId: pp.payment.taskId,
      action: pp.action,
      date: pp.date,
      targetLedger: { id: pp.target.ledgerId, name: pp.target.name },
      liabilityLines: pp.moved.map((l) => ({ ledgerName: l.ledger_name, amountCents: BigInt(l.amount_cents) })),
    }));
  });
}

/** A closed entry: reverse each moved line and book their sum on the target, on the plan's date. */
async function correct(tx: Tx, companyId: string, pp: PlannedPayment, card: Card, actor: string) {
  const sum = pp.moved.reduce((acc, l) => acc + BigInt(l.amount_cents), 0n);
  const lines = [
    ...pp.moved.map((l) => ({ ledgerId: l.ledger_id, amountCents: -BigInt(l.amount_cents) })),
    ...(sum === 0n ? [] : [{ ledgerId: pp.target.ledgerId, amountCents: sum }]),
  ];
  await postPriorPeriodCorrection(
    tx,
    companyId,
    { correctsEntryId: pp.payment.entryId, date: pp.date, lines, note: `Paid ${card.name}` },
    actor,
  );
}

/** An open entry: its moved lines go to the target in place; every other line is kept as it is, tags included. */
async function recategorize(tx: Tx, companyId: string, pp: PlannedPayment, actor: string) {
  const splits: Split[] = pp.lines
    .filter((l) => !l.bank)
    .map((l) => ({
      ledgerId: moves(l, pp.target) ? pp.target.ledgerId : l.ledger_id,
      amountCents: BigInt(l.amount_cents),
      ...(l.memo === null ? {} : { memo: l.memo }),
      tagIds: l.tag_ids,
    }));
  await recategorizeEntry(tx, companyId, pp.payment.entryId, splits, actor, { reason: "cardPaymentWorksheet" });
}

/** The user's decision on an open task: resolved and `userSet` (detection never reopens it), audited. */
async function resolveTask(tx: Tx, companyId: string, taskId: string, actor: string): Promise<void> {
  await tx.execute(sql`
    update tasks set status = 'resolved', resolved_at = now(),
      detail = (coalesce(detail, '{}'::jsonb) - 'autoResolved') || '{"userSet": true}'::jsonb
    where company_id = ${companyId} and id = ${taskId}`);
  await writeAudit(tx, companyId, {
    actor,
    action: "task.status",
    entityType: "task",
    entityId: taskId,
    before: { status: "open" },
    after: { status: "resolved" },
  });
}

/** `detail.paidCard` and `detail.movedTo` on the task, audited. */
async function recordOnTask(tx: Tx, companyId: string, pp: PlannedPayment, card: Card, actor: string): Promise<void> {
  const paid = { paidCard: { sourceAccountId: card.sourceAccountId, name: card.name }, movedTo: pp.target };
  await tx.execute(sql`
    update tasks set detail = coalesce(detail, '{}'::jsonb) || ${JSON.stringify(paid)}::jsonb
    where company_id = ${companyId} and id = ${pp.payment.taskId}`);
  await writeAudit(tx, companyId, {
    actor,
    action: "task.paidCard",
    entityType: "task",
    entityId: pp.payment.taskId,
    after: paid,
  });
}

const COUNTED: Record<CardPaidAction, keyof CardPaidResult> = {
  correct: "corrected",
  recategorize: "recategorized",
  resolveOnly: "unchanged",
};

/** Posts one planned task: a correction resolves its task itself; the other paths resolve it here. */
async function postPlanned(tx: Tx, companyId: string, pp: PlannedPayment, card: Card, actor: string): Promise<void> {
  if (pp.action === "correct") await correct(tx, companyId, pp, card, actor);
  if (pp.action === "recategorize") await recategorize(tx, companyId, pp, actor);
  if (pp.action !== "correct") await resolveTask(tx, companyId, pp.payment.taskId, actor);
  await recordOnTask(tx, companyId, pp, card, actor);
}

/**
 * Records which card each payment paid, all or nothing, by posting `planCardPaid`'s plan (the one `previewCardPaid`
 * shows). Per task, the target is 19300 or the card's own ledger (approach E); a closed entry gets a correction, an
 * open one is recategorized, one already on the target is only resolved. The plan's checks come first; any later
 * refusal of the correction or recategorize rolls the whole batch back.
 */
export async function recordCardPaid(
  db: BooksDb,
  companyId: string,
  input: CardPaidInput,
  actor: string,
  opts: PriorPeriodOptions = {},
): Promise<CardPaidResult> {
  return db.transaction(async (tx) => {
    const company = await loadWritableCompany(tx, companyId);
    const { card, payments } = await planCardPaid(tx, companyId, company, input, opts);
    const result: CardPaidResult = { corrected: 0, recategorized: 0, unchanged: 0 };
    for (const pp of payments) {
      await postPlanned(tx, companyId, pp, card, actor);
      result[COUNTED[pp.action]] += 1;
    }
    return result;
  });
}
