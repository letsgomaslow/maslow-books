// The card-payment worksheet (Plan 5 P5-13, approach E). Each `cardPaymentToCardPayable` task is a payment from a
// non-card account that Mercury Books booked straight to a card liability without saying which card it paid. The owner
// picks the card. The payment's liability lines then move to Credit Card Payments in Transit (19300) when that card
// has a counterpart row for it, or no rows in the books yet; otherwise to the card's own ledger. A closed entry gets a
// prior-period correction, an open one is recategorized in place, and one already on the target is only resolved
// (ruling G7). Amounts are the books' (`bookedCentsSql`), never a bank row's stored `amount_cents`.
import { and, eq, inArray, type SQL, sql } from "drizzle-orm";
import { classOf, type SourceAccountKind } from "../accounts/source-accounts.ts";
import { businessDaysBetween } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { ledgers, sourceAccounts, tasks } from "../db/schema.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { findClearingLedger } from "../import/transfers.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import { postPriorPeriodCorrection } from "../ledger/corrections.ts";
import { recategorizeEntry, type Split } from "../ledger/edit.ts";
import { isLocked } from "../ledger/entry-validation.ts";
import { NotFoundError } from "../ledger/errors.ts";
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
  | "NO_PAYMENT_LINE";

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

export interface CardCounterpart {
  sourceAccountId: string;
  bankTransactionId: string;
  date: string;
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
  /** Card rows with the opposite, equal amount within 5 business days: the card's own "payment received" row. */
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
}

/** The worksheet's tasks matching `where` (on `t`), each with the payment's bank row, as the detector finds it. */
async function paymentRows(db: DbOrTx, companyId: string, where: SQL): Promise<PaymentSqlRow[]> {
  const res = await db.execute<PaymentSqlRow>(sql`
    select t.id as task_id, t.status, t.detail, e.id as entry_id, e.entry_date::text as date,
      ${bookedCentsSql(sql.raw("bt"))}::text as amount_cents,
      coalesce(bt.description, e.description, '') as description, sa.name as source_account_name,
      bt.counterparty, bt.method_kind, bt.mercury_category, bt.card_last4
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

/** Each payment's counterparts: card rows booking the opposite, equal amount within 5 business days. */
async function withCounterparts(db: DbOrTx, companyId: string, rows: CardPaymentRow[]): Promise<CardPaymentRow[]> {
  if (rows.length === 0) return rows;
  const amounts = [...new Set(rows.map((r) => -r.amountCents))];
  const dates = rows.map((r) => r.date).sort();
  // Five business days never span more than nine calendar days.
  const from = addDays(dates[0] ?? "", -9);
  const to = addDays(dates[dates.length - 1] ?? "", 9);
  const cards = await cardRowsIn(db, companyId, amounts, from, to);
  return rows.map((r) => ({
    ...r,
    counterparts: cards
      .filter((c) => BigInt(c.cents) === -r.amountCents)
      .filter((c) => businessDaysBetween(c.date, r.date) <= COUNTERPART_BUSINESS_DAYS)
      .map((c) => ({ sourceAccountId: c.source_account_id, bankTransactionId: c.bt_id, date: c.date })),
  }));
}

/** The worksheet's rows (`open` tasks only, or every status), oldest first. */
export async function listCardPayments(
  db: DbOrTx,
  companyId: string,
  opts: { status: "open" | "all" },
): Promise<CardPaymentRow[]> {
  const { closeDate } = await loadCompany(db, companyId);
  const rows = await paymentRows(db, companyId, opts.status === "open" ? sql`t.status = 'open'` : sql`true`);
  return withCounterparts(
    db,
    companyId,
    rows.map((r) => toRow(r, closeDate)),
  );
}

const CSV_HEADER = [
  "Date",
  "Amount",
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

/** The worksheet as CSV (ruling G25): CRLF lines, RFC 4180 quoting, text cells formula-safe; amount and date as is. */
export function cardPaymentsCsv(rows: CardPaymentRow[]): string {
  const text = (v: string | null): string => formulaSafe(v ?? "");
  const lines = rows.map((r) =>
    csvLine([
      r.date,
      centsToDecimal(r.amountCents),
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
async function loadCard(tx: Tx, companyId: string, id: string): Promise<Card> {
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
async function assertOpenCardTasks(tx: Tx, companyId: string, ids: string[]): Promise<void> {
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

async function ledgerName(tx: Tx, ledgerId: string): Promise<string> {
  const [row] = await tx.select({ name: ledgers.name }).from(ledgers).where(eq(ledgers.id, ledgerId));
  return row?.name ?? "";
}

/** 19300 when the card has a counterpart for this payment or no rows in the books yet; else the card's own ledger. */
async function targetFor(tx: Tx, companyId: string, card: Card, p: CardPaymentRow): Promise<CardPaymentTarget> {
  const netsInClearing =
    card.rowsInBooks === 0 || p.counterparts.some((c) => c.sourceAccountId === card.sourceAccountId);
  const ledgerId = netsInClearing ? await findClearingLedger(tx, companyId, "cardPayment") : card.ledgerId;
  return { ledgerId, name: await ledgerName(tx, ledgerId) };
}

interface EntryLineSql extends Record<string, unknown> {
  ledger_id: string;
  amount_cents: string;
  memo: string | null;
  tag_ids: string[];
  bank: boolean;
  payable: boolean;
}

async function entryLines(tx: Tx, entryId: string): Promise<EntryLineSql[]> {
  const res = await tx.execute<EntryLineSql>(sql`
    select l.ledger_id, l.amount_cents::text as amount_cents, l.memo,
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

interface MoveContext {
  card: Card;
  target: CardPaymentTarget;
  correctionDate: string | undefined;
  actor: string;
}

/** A closed entry: reverse each moved line and book their sum on the target, in the open period. */
async function correct(tx: Tx, companyId: string, p: CardPaymentRow, moved: EntryLineSql[], ctx: MoveContext) {
  const sum = moved.reduce((acc, l) => acc + BigInt(l.amount_cents), 0n);
  const lines = [
    ...moved.map((l) => ({ ledgerId: l.ledger_id, amountCents: -BigInt(l.amount_cents) })),
    ...(sum === 0n ? [] : [{ ledgerId: ctx.target.ledgerId, amountCents: sum }]),
  ];
  const date = ctx.correctionDate === undefined ? {} : { date: ctx.correctionDate };
  await postPriorPeriodCorrection(
    tx,
    companyId,
    { correctsEntryId: p.entryId, ...date, lines, note: `Paid ${ctx.card.name}` },
    ctx.actor,
  );
}

/** An open entry: its moved lines go to the target in place; every other line is kept as it is, tags included. */
async function recategorize(tx: Tx, companyId: string, p: CardPaymentRow, lines: EntryLineSql[], ctx: MoveContext) {
  const splits: Split[] = lines
    .filter((l) => !l.bank)
    .map((l) => ({
      ledgerId: moves(l, ctx.target) ? ctx.target.ledgerId : l.ledger_id,
      amountCents: BigInt(l.amount_cents),
      ...(l.memo === null ? {} : { memo: l.memo }),
      tagIds: l.tag_ids,
    }));
  await recategorizeEntry(tx, companyId, p.entryId, splits, ctx.actor, { reason: "cardPaymentWorksheet" });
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

/** Moves one payment's liability lines to the target; a correction resolves its task, the other paths resolve it here. */
async function moveLiability(tx: Tx, companyId: string, p: CardPaymentRow, ctx: MoveContext) {
  const lines = await entryLines(tx, p.entryId);
  const moved = lines.filter((l) => moves(l, ctx.target));
  if (moved.length > 0 && p.locked) {
    await correct(tx, companyId, p, moved, ctx);
    return "corrected" as const;
  }
  if (moved.length > 0) await recategorize(tx, companyId, p, lines, ctx);
  await resolveTask(tx, companyId, p.taskId, ctx.actor);
  return moved.length > 0 ? ("recategorized" as const) : ("unchanged" as const);
}

/** `detail.paidCard` and `detail.movedTo` on the task, audited. */
async function recordOnTask(tx: Tx, companyId: string, taskId: string, ctx: MoveContext): Promise<void> {
  const paid = { paidCard: { sourceAccountId: ctx.card.sourceAccountId, name: ctx.card.name }, movedTo: ctx.target };
  await tx.execute(sql`
    update tasks set detail = coalesce(detail, '{}'::jsonb) || ${JSON.stringify(paid)}::jsonb
    where company_id = ${companyId} and id = ${taskId}`);
  await writeAudit(tx, companyId, {
    actor: ctx.actor,
    action: "task.paidCard",
    entityType: "task",
    entityId: taskId,
    after: paid,
  });
}

/**
 * Records which card each payment paid, all or nothing. Per task, the target is 19300 or the card's own ledger
 * (approach E); a closed entry gets a correction, an open one is recategorized, one already on the target is only
 * resolved. Checks, in order: READ_ONLY_COMPANY, NOT_FOUND / NOT_A_CARD (the card), then per task NOT_FOUND,
 * WRONG_TASK_KIND, TASK_NOT_OPEN; NO_PAYMENT_LINE (a task whose entry lost its non-card bank line); then the
 * correction's and recategorize's own checks. Any refusal, however late, rolls the whole batch back.
 */
export async function recordCardPaid(
  db: BooksDb,
  companyId: string,
  input: CardPaidInput,
  actor: string,
): Promise<CardPaidResult> {
  return db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    const card = await loadCard(tx, companyId, input.cardSourceAccountId);
    const ids = [...new Set(input.taskIds)];
    await assertOpenCardTasks(tx, companyId, ids);
    const result: CardPaidResult = { corrected: 0, recategorized: 0, unchanged: 0 };
    if (ids.length === 0) return result;
    const rows = await paymentRows(tx, companyId, sql`t.id in ${inList(ids)}`);
    if (rows.length !== ids.length) {
      throw new CardPaymentError("NO_PAYMENT_LINE", "A card payment no longer has the bank line it was found with");
    }
    const payments = await withCounterparts(
      tx,
      companyId,
      rows.map((r) => toRow(r, closeDate)),
    );
    for (const p of payments) {
      const ctx = {
        card,
        target: await targetFor(tx, companyId, card, p),
        correctionDate: input.correctionDate,
        actor,
      };
      result[await moveLiability(tx, companyId, p, ctx)] += 1;
      await recordOnTask(tx, companyId, p.taskId, ctx);
    }
    return result;
  });
}
