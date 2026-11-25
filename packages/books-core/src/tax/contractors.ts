import { and, asc, eq, sql } from "drizzle-orm";
import { classOf, type SourceAccountKind } from "../accounts/source-accounts.ts";
import { CARD_PAYABLE_LEDGER_SQL, CLEARING_LEDGER_SQL } from "../cleanup/detectors.ts";
import { payees } from "../db/schema.ts";
import { bookedCentsSql } from "../import/booked-cents.ts";
import { normalizeDescription } from "../import/dedupe.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { loadCompany } from "../ledger/company-state.ts";
import type { Cents } from "../money.ts";
import { payeeKey } from "../rules/suggest.ts";
import { aliasesByPayee } from "./payees.ts";
import { necDueDate, necThresholdCents } from "./thresholds.ts";
import { type EntityType, maskTin } from "./tin.ts";

/**
 * Why a payment to a contractor is not on its 1099-NEC: paid by card, by payment app, a transfer; or netted against
 * it: `refund` (money back from the payee) or `reversed` (a payment undone by a reversing entry on the same bank row).
 */
export type ExclusionReason = "cardPayment" | "paymentApp" | "transfer" | "refund" | "reversed";
const REASONS: readonly ExclusionReason[] = ["cardPayment", "paymentApp", "transfer", "refund", "reversed"];

/** What a payee still needs before its 1099-NEC can be filed. */
export type MissingItem = "tin" | "w9" | "address" | "entityType";

export interface ContractorRow {
  payeeId: string;
  name: string;
  entityType: EntityType | null;
  tinMasked: string | null;
  w9ReceivedOn: string | null;
  /** Expense payments by bank transfer, ACH or check in the year, less money back and reversed payments. */
  reportableCents: Cents;
  /** The sum of `exclusions`. */
  excludedCents: Cents;
  exclusions: { reason: ExclusionReason; amountCents: Cents }[];
  needs1099: boolean;
  missing: MissingItem[];
  exemptReason: "corporation" | null;
}

export interface ContractorSummary {
  taxYear: number;
  thresholdCents: Cents;
  thresholdSource: string;
  thresholdNote: string | null;
  /** `<taxYear + 1>-01-31`: file with the IRS and send the contractor's copy. */
  dueDate: string;
  dueSource: string;
  /** Set when Jan 31 falls on a weekend (the next business day is accepted). */
  dueNote: string | null;
  rows: ContractorRow[];
}

/** One bank-feed entry dated in the year, with what its category lines say. */
interface PayeeLine {
  text: string;
  /** The bank's amount in the books' terms (`bookedCentsSql`): negative is money out. */
  bankCents: Cents;
  /** The entry's expense (and COGS) category lines, debit-positive: a payment is positive, a refund negative. */
  expenseCents: Cents;
  /** A category line on a transfer-clearing or card-payable ledger: a payment to the card or between accounts. */
  toTransfer: boolean;
  methodKind: string | null;
  mercuryKind: string | null;
  accountClass: ReturnType<typeof classOf>;
}

/**
 * Bank-feed entries dated in `taxYear`: their text (counterparty, else description) and category lines. Driven from
 * the year's entries (indexed by company and date), not from every bank transaction: the bank-line and Mercury links
 * have no index of their own. One row per entry and bank transaction (a Mercury export may link both lines). A
 * payment Mercury says was cancelled, failed or reversed (`applyMercuryChange` marks it `cancelled` and posts an
 * unlinked reversal) never paid anyone: it is left out of the year it was made, whatever year the reversal is dated.
 */
async function payeeLines(db: DbOrTx, companyId: string, taxYear: number): Promise<PayeeLine[]> {
  const res = await db.execute<{
    text: string;
    bank: string;
    expense: string;
    to_transfer: boolean;
    method_kind: string | null;
    mercury_kind: string | null;
    account_kind: SourceAccountKind | null;
    account_type: string | null;
  }>(sql`
    with bank as (
      select distinct on (e.id, bl.bank_transaction_id) e.id as entry_id, e.entry_date,
        bl.bank_transaction_id as bt_id
      from journal_entries e
      join journal_lines bl on bl.journal_entry_id = e.id and bl.bank_transaction_id is not null
      where e.company_id = ${companyId}
        and e.entry_date between ${`${taxYear}-01-01`}::date and ${`${taxYear}-12-31`}::date
      order by e.id, bl.bank_transaction_id)
    select coalesce(bt.counterparty, bt.description, '') as text, ${bookedCentsSql(sql.raw("bt"))}::text as bank,
      coalesce(c.expense, 0)::text as expense, c.to_transfer, bt.method_kind, m.kind as mercury_kind,
      sa.kind as account_kind, sal.financial_account_type as account_type
    from bank b
    join bank_transactions bt on bt.id = b.bt_id and bt.company_id = ${companyId}
    join source_accounts sa on sa.id = bt.source_account_id
    left join ledgers sal on sal.id = sa.ledger_id
    left join mercury_transactions m on m.company_id = bt.company_id and m.bank_transaction_id = bt.id
    cross join lateral (
      select sum(cl.amount_cents) filter (where lg.type = 'expense') as expense,
        coalesce(bool_or(${CLEARING_LEDGER_SQL} or ${CARD_PAYABLE_LEDGER_SQL}), false) as to_transfer
      from journal_lines cl join ledgers lg on lg.id = cl.ledger_id
      where cl.journal_entry_id = b.entry_id and cl.ledger_id is distinct from sa.ledger_id) c
    where m.state is distinct from 'cancelled'
    order by b.entry_date, bt.id`);
  return res.rows.map((r) => ({
    text: r.text,
    bankCents: BigInt(r.bank),
    expenseCents: BigInt(r.expense),
    toTransfer: r.to_transfer,
    methodKind: r.method_kind,
    mercuryKind: r.mercury_kind,
    accountClass: classOf(r.account_kind, r.account_type),
  }));
}

/** Card kinds, exactly (ruling F11): `creditCardPayment` is a payment to the card, a transfer. */
const CARD_KINDS = new Set(["debitCardTransaction", "creditCardTransaction"]);
const TRANSFER_KINDS = new Set(["creditCardPayment", "internalTransfer"]);
/** Third-party payment networks settle on Form 1099-K (Zelle is a bank transfer, so it isn't here). */
const PAYMENT_APPS = /\b(PAYPAL|VENMO|CASH APP|STRIPE)\b/;

type Channel = "reportable" | "cardPayment" | "paymentApp" | "transfer";

const isKind = (set: Set<string>, l: PayeeLine): boolean =>
  (l.methodKind !== null && set.has(l.methodKind)) || (l.mercuryKind !== null && set.has(l.mercuryKind));

/**
 * How a line was paid: a transfer (to the card, between accounts), else (when it touches an expense) a card (a card
 * account, or a card kind from Mercury's export or sync), a payment app, or reportable; null when it is neither.
 */
function channelOf(l: PayeeLine): Channel | null {
  if (l.toTransfer || isKind(TRANSFER_KINDS, l)) return "transfer";
  if (l.expenseCents === 0n) return null;
  if (l.accountClass === "card" || isKind(CARD_KINDS, l)) return "cardPayment";
  if (PAYMENT_APPS.test(normalizeDescription(l.text))) return "paymentApp";
  return "reportable";
}

/**
 * Money-out payees of the year not yet aliased to a payee, grouped by `payeeKey` of the row's text, largest total
 * first, so the owner can spot contractors. Only expense (and COGS) payments count, never transfers (ruling F11).
 */
export async function listPayeeCandidates(
  db: DbOrTx,
  companyId: string,
  opts: { taxYear: number },
): Promise<{ aliasKey: string; sampleDescription: string; payments: number; totalCents: Cents }[]> {
  await loadCompany(db, companyId);
  const aliased = new Set([...(await aliasesByPayee(db, companyId)).values()].flat());
  const groups = new Map<
    string,
    { aliasKey: string; sampleDescription: string; payments: number; totalCents: Cents }
  >();
  for (const l of await payeeLines(db, companyId, opts.taxYear)) {
    const channel = channelOf(l);
    const key = payeeKey(l.text);
    // Money out only; a reversing entry on the same bank row (negative expense) nets its payment away.
    if (l.bankCents >= 0n || l.expenseCents === 0n || channel === null || channel === "transfer") continue;
    if (key === "" || aliased.has(key)) continue;
    const g = groups.get(key) ?? { aliasKey: key, sampleDescription: l.text, payments: 0, totalCents: 0n };
    const payments = g.payments + (l.expenseCents > 0n ? 1 : -1);
    groups.set(key, { ...g, payments, totalCents: g.totalCents + l.expenseCents });
  }
  return [...groups.values()]
    .filter((g) => g.totalCents > 0n)
    .sort((a, b) =>
      a.totalCents === b.totalCents ? a.aliasKey.localeCompare(b.aliasKey) : a.totalCents > b.totalCents ? -1 : 1,
    );
}

type Tally = Record<Channel | "refund" | "reversed", Cents>;
const emptyTally = (): Tally => ({
  reportable: 0n,
  cardPayment: 0n,
  paymentApp: 0n,
  transfer: 0n,
  refund: 0n,
  reversed: 0n,
});

/**
 * Adds a line: a transfer out by its bank amount; an expense by its category. A negative expense nets its own
 * channel; on the reportable channel it is listed: `refund` when money came in, `reversed` when the bank row is a
 * payment out (a reversing entry linked to the same bank transaction).
 */
function addLine(t: Tally, l: PayeeLine): void {
  const channel = channelOf(l);
  if (channel === null) return;
  if (channel === "transfer") {
    if (l.bankCents < 0n) t.transfer += -l.bankCents;
    return;
  }
  if (l.expenseCents >= 0n || channel !== "reportable") t[channel] += l.expenseCents;
  else if (l.bankCents > 0n) t.refund += -l.expenseCents;
  else t.reversed += -l.expenseCents;
}

/** Each payee's tally of the year's lines whose key is one of its aliases. */
async function tallies(db: DbOrTx, companyId: string, taxYear: number): Promise<Map<string, Tally>> {
  const byKey = new Map<string, string>();
  for (const [payeeId, keys] of await aliasesByPayee(db, companyId)) for (const k of keys) byKey.set(k, payeeId);
  const out = new Map<string, Tally>();
  for (const l of await payeeLines(db, companyId, taxYear)) {
    const payeeId = byKey.get(payeeKey(l.text));
    if (payeeId === undefined) continue;
    const t = out.get(payeeId) ?? emptyTally();
    addLine(t, l);
    out.set(payeeId, t);
  }
  return out;
}

type PayeeRow = typeof payees.$inferSelect;

function missingOf(p: PayeeRow): MissingItem[] {
  const address = [p.addressStreet, p.addressCity, p.addressState, p.addressZip].every((v) => v !== null);
  const checks: [MissingItem, boolean][] = [
    ["tin", p.tin !== null],
    ["w9", p.w9ReceivedOn !== null],
    ["address", address],
    ["entityType", p.entityType !== null],
  ];
  return checks.filter(([, ok]) => !ok).map(([item]) => item);
}

function rowOf(p: PayeeRow, t: Tally, thresholdCents: Cents): ContractorRow {
  const exclusions = REASONS.map((reason) => ({ reason, amountCents: t[reason] })).filter((e) => e.amountCents !== 0n);
  const reportableCents = t.reportable - t.refund - t.reversed;
  // Payments to a corporation aren't reported, except for legal services (attorneys' fees).
  const corporation = p.entityType === "corporation" || p.entityType === "sCorporation";
  const exemptReason = corporation && !p.legalServices ? "corporation" : null;
  return {
    payeeId: p.id,
    name: p.name,
    entityType: p.entityType,
    tinMasked: maskTin(p.tin, p.tinType),
    w9ReceivedOn: p.w9ReceivedOn,
    reportableCents,
    excludedCents: exclusions.reduce((sum, e) => sum + e.amountCents, 0n),
    exclusions,
    needs1099: p.is1099 && reportableCents >= thresholdCents && exemptReason === null,
    missing: missingOf(p),
    exemptReason,
  };
}

/**
 * Who needs a Form 1099-NEC for `taxYear`: every 1099 payee (not archived), by name, with its reportable payments
 * (expense lines of bank-feed entries whose key is one of its aliases, dated in the year) and what was excluded and
 * why (card, payment app, transfer; refunds netted). The year's threshold, due date and their IRS sources come with it.
 */
export async function contractorSummary(
  db: DbOrTx,
  companyId: string,
  opts: { taxYear: number },
): Promise<ContractorSummary> {
  await loadCompany(db, companyId);
  const threshold = necThresholdCents(opts.taxYear);
  const due = necDueDate(opts.taxYear);
  const rows = await db
    .select()
    .from(payees)
    .where(and(eq(payees.companyId, companyId), eq(payees.is1099, true), eq(payees.archived, false)))
    .orderBy(asc(payees.name), asc(payees.id));
  const byPayee = await tallies(db, companyId, opts.taxYear);
  return {
    taxYear: opts.taxYear,
    thresholdCents: threshold.cents,
    thresholdSource: threshold.source,
    thresholdNote: threshold.note,
    dueDate: due.date,
    dueSource: due.source,
    dueNote: due.note,
    rows: rows.map((p) => rowOf(p, byPayee.get(p.id) ?? emptyTally(), threshold.cents)),
  };
}
