import { and, asc, eq, sql } from "drizzle-orm";
import { classOf, listSourceAccounts } from "../accounts/source-accounts.ts";
import { isIsoDate, localToday, nextDate } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { estimatedTaxAmounts, estimatedTaxPaid, ledgers, sourceAccounts, taxMoneySettings } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { loadCompany, loadWritableCompany } from "../ledger/company-state.ts";
import type { Cents } from "../money.ts";
import { getBusinessProfile } from "../profile/business-profile.ts";
import type { TaxClassification } from "../profile/fields.ts";
import { ledgerActivity, loadLedgers } from "../reports/activity.ts";
import { TaxMoneyFieldError } from "./errors.ts";
import { type EstimatedTaxDates, estimatedTaxDates } from "./estimated.ts";
import { uncategorizedPurpose } from "./mapping.ts";

export type Installment = 1 | 2 | 3 | 4;

/** What the owner entered: the tax account, the set-aside rate, and the tax professional's amounts for `taxYear`. */
export interface TaxMoneySettings {
  taxYear: number;
  taxAccountId: string | null;
  rate: { basisPoints: number; enteredOn: string } | null;
  /** The owner's accountant's name; belongs to the business, so it is the same for every tax year. */
  accountantName: string | null;
  amounts: { installment: Installment; amountCents: Cents; enteredOn: string }[];
}

/** A change: only the fields given change; `null` clears one (an amount of `null` clears that installment). */
export interface TaxMoneyInput {
  taxYear: number;
  taxAccountId?: string | null;
  rateBasisPoints?: number | null;
  /** Trimmed; empty clears it; up to 60 characters. */
  accountantName?: string | null;
  amounts?: { installment: Installment; amountCents: Cents | null }[];
}

export interface TaxMoneyAccount {
  sourceAccountId: string;
  name: string;
  last4: string | null;
  /** The account's balance (`SourceAccountView.balanceCents`): "set aside so far". */
  balanceCents: Cents;
  /** The latest entry date on the account's ledger; null with no entries. */
  dataThrough: string | null;
  archived: boolean;
}

export interface TaxMoneyDate {
  installment: Installment;
  period: string;
  due: string;
  status: "published" | "computed";
  amountCents: Cents | null;
  enteredOn: string | null;
  /** The day the owner marked this installment paid, or null. */
  paidOn: string | null;
  /** The first date due on or after today. */
  next: boolean;
  /** Only on the next date, with an amount and a live tax account, while it isn't marked paid. */
  progress: { setAsideCents: Cents; toGoCents: Cents; overCents: Cents } | null;
}

/** Income since the previous due date and the entered rate's share of it (arithmetic, not a tax calculation). */
export interface TaxMoneyRate {
  basisPoints: number;
  enteredOn: string;
  from: string;
  to: string;
  incomeCents: Cents;
  shareCents: Cents;
}

/** Home's estimated-tax card: the year's due dates with the owner's amounts, and arithmetic against the tax account. */
export interface TaxMoney {
  taxYear: number;
  who: EstimatedTaxDates["who"];
  source: string;
  note: string;
  /** False for partnerships: each partner keeps their own tax money. */
  tracked: boolean;
  /** The owner's accountant's name, for every classification (partnerships included). */
  accountantName: string | null;
  personalNote: string | null;
  account: TaxMoneyAccount | null;
  dates: TaxMoneyDate[];
  rate: TaxMoneyRate | null;
}

export const PERSONAL_TAX_NOTE =
  "These Form 1040-ES dates are for your own estimated tax, not the business's. Paying it from the business is a " +
  "question for your tax professional.";

const INSTALLMENTS: readonly Installment[] = [1, 2, 3, 4];

/** The owner's settings with the year's amounts, installment order. */
export async function getTaxMoneySettings(db: DbOrTx, companyId: string, taxYear: number): Promise<TaxMoneySettings> {
  await loadCompany(db, companyId);
  const [row] = await db.select().from(taxMoneySettings).where(eq(taxMoneySettings.companyId, companyId));
  const amounts = await db
    .select()
    .from(estimatedTaxAmounts)
    .where(and(eq(estimatedTaxAmounts.companyId, companyId), eq(estimatedTaxAmounts.taxYear, taxYear)))
    .orderBy(asc(estimatedTaxAmounts.installment));
  const rate =
    row?.rateBasisPoints != null && row.rateEnteredOn
      ? { basisPoints: row.rateBasisPoints, enteredOn: row.rateEnteredOn }
      : null;
  return {
    taxYear,
    taxAccountId: row?.taxAccountId ?? null,
    rate,
    accountantName: row?.accountantName ?? null,
    amounts: amounts.map((a) => ({
      installment: a.installment as Installment,
      amountCents: a.amountCents,
      enteredOn: a.enteredOn,
    })),
  };
}

/** A tax account must be one of this company's live bank-class accounts (checking, savings, cash, other). */
async function checkTaxAccount(tx: Tx, companyId: string, id: string): Promise<void> {
  const [row] = await tx
    .select({ kind: sourceAccounts.kind, archived: sourceAccounts.archived, fat: ledgers.financialAccountType })
    .from(sourceAccounts)
    .leftJoin(ledgers, eq(ledgers.id, sourceAccounts.ledgerId))
    .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.id, id)));
  if (!row) throw new TaxMoneyFieldError("taxAccountId", "Choose one of this business's accounts");
  if (classOf(row.kind, row.fat) !== "bank") {
    throw new TaxMoneyFieldError("taxAccountId", "Choose a bank account, not a card or loan");
  }
  if (row.archived) throw new TaxMoneyFieldError("taxAccountId", "That account is archived; choose a live one");
}

function checkRate(bp: number | null | undefined): void {
  if (bp === null || bp === undefined) return;
  if (!Number.isInteger(bp) || bp < 1 || bp > 10_000) {
    throw new TaxMoneyFieldError("rateBasisPoints", "Enter a rate from 0.01% to 100%");
  }
}

function checkAmounts(amounts: TaxMoneyInput["amounts"]): void {
  const seen = new Set<number>();
  for (const a of amounts ?? []) {
    if (!INSTALLMENTS.includes(a.installment)) throw new TaxMoneyFieldError("amounts", "Installments are 1 to 4");
    if (seen.has(a.installment)) throw new TaxMoneyFieldError("amounts", "Each installment may appear once");
    seen.add(a.installment);
    if (a.amountCents !== null && a.amountCents <= 0n) {
      throw new TaxMoneyFieldError("amounts", "An amount must be more than $0.00; leave it blank for none");
    }
  }
}

const MAX_NAME = 60;

/** The name as stored: trimmed, empty as null. `undefined` (not given) stays `undefined`. */
function normalizeName(name: string | null | undefined): string | null | undefined {
  if (name === undefined) return undefined;
  const trimmed = name?.trim() ?? "";
  if (trimmed.length > MAX_NAME) throw new TaxMoneyFieldError("accountantName", "Enter up to 60 characters");
  return trimmed === "" ? null : trimmed;
}

type AmountChange = { installment: Installment; before: Cents | null; after: Cents | null };

interface Changes {
  taxAccountId?: { before: string | null; after: string | null };
  rateBasisPoints?: { before: number | null; after: number | null };
  accountantName?: { before: string | null; after: string | null };
  amounts: AmountChange[];
}

/** What `input` changes against `current`, keeping only real differences. */
function changesOf(current: TaxMoneySettings, input: TaxMoneyInput): Changes {
  const out: Changes = { amounts: [] };
  const name = normalizeName(input.accountantName);
  if (name !== undefined && name !== current.accountantName) {
    out.accountantName = { before: current.accountantName, after: name };
  }
  if (input.taxAccountId !== undefined && input.taxAccountId !== current.taxAccountId) {
    out.taxAccountId = { before: current.taxAccountId, after: input.taxAccountId };
  }
  const rate = current.rate?.basisPoints ?? null;
  if (input.rateBasisPoints !== undefined && input.rateBasisPoints !== rate) {
    out.rateBasisPoints = { before: rate, after: input.rateBasisPoints };
  }
  for (const a of input.amounts ?? []) {
    const before = current.amounts.find((c) => c.installment === a.installment)?.amountCents ?? null;
    if (before !== a.amountCents) out.amounts.push({ installment: a.installment, before, after: a.amountCents });
  }
  return out;
}

/** The audit's view of one side (`before` or `after`) of the changes: only the changed keys, cents as strings. */
function auditSide(c: Changes, taxYear: number, side: "before" | "after"): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (c.taxAccountId) out.taxAccountId = c.taxAccountId[side];
  if (c.rateBasisPoints) out.rateBasisPoints = c.rateBasisPoints[side];
  if (c.accountantName) out.accountantName = c.accountantName[side];
  if (c.amounts.length > 0) {
    out.amounts = c.amounts.map((a) => ({
      taxYear,
      installment: a.installment,
      amountCents: a[side]?.toString() ?? null,
    }));
  }
  return out;
}

async function saveChanges(tx: Tx, companyId: string, taxYear: number, c: Changes, today: string): Promise<void> {
  const settings: Partial<typeof taxMoneySettings.$inferInsert> = {};
  if (c.taxAccountId) settings.taxAccountId = c.taxAccountId.after;
  if (c.rateBasisPoints) {
    settings.rateBasisPoints = c.rateBasisPoints.after;
    settings.rateEnteredOn = c.rateBasisPoints.after === null ? null : today;
  }
  if (c.accountantName) settings.accountantName = c.accountantName.after;
  if (Object.keys(settings).length > 0) {
    await tx
      .insert(taxMoneySettings)
      .values({ companyId, ...settings })
      .onConflictDoUpdate({ target: taxMoneySettings.companyId, set: { ...settings, updatedAt: sql`now()` } });
  }
  for (const a of c.amounts) {
    const key = { companyId, taxYear, installment: a.installment };
    if (a.after === null) {
      await tx
        .delete(estimatedTaxAmounts)
        .where(
          and(
            eq(estimatedTaxAmounts.companyId, companyId),
            eq(estimatedTaxAmounts.taxYear, taxYear),
            eq(estimatedTaxAmounts.installment, a.installment),
          ),
        );
      continue;
    }
    const values = { amountCents: a.after, enteredOn: today };
    await tx
      .insert(estimatedTaxAmounts)
      .values({ ...key, ...values })
      .onConflictDoUpdate({
        target: [estimatedTaxAmounts.companyId, estimatedTaxAmounts.taxYear, estimatedTaxAmounts.installment],
        set: values,
      });
  }
}

const hasChanges = (c: Changes): boolean =>
  Boolean(c.taxAccountId || c.rateBasisPoints || c.accountantName || c.amounts.length > 0);

/**
 * Change the tax account, the set-aside rate, the accountant's name or the year's installment amounts (only the fields given; `null`
 * clears). The mirror is read-only (`READ_ONLY_COMPANY`); closed periods and the taxes-filed date don't apply (these
 * are not journal data). `TaxMoneyFieldError` names a bad field. One transaction with one `tax_money.update` audit row
 * holding only the changed fields; each changed value is stamped with today; a change that changes nothing writes
 * nothing.
 */
export async function updateTaxMoneySettings(
  db: DbOrTx,
  companyId: string,
  input: TaxMoneyInput,
  actor: string,
): Promise<TaxMoneySettings> {
  return db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    checkRate(input.rateBasisPoints);
    checkAmounts(input.amounts);
    normalizeName(input.accountantName);
    const current = await getTaxMoneySettings(tx, companyId, input.taxYear);
    const changes = changesOf(current, input);
    if (!hasChanges(changes)) return current;
    if (changes.taxAccountId?.after) await checkTaxAccount(tx, companyId, changes.taxAccountId.after);
    await saveChanges(tx, companyId, input.taxYear, changes, localToday());
    await writeAudit(tx, companyId, {
      actor,
      action: "tax_money.update",
      entityType: "company",
      entityId: companyId,
      before: auditSide(changes, input.taxYear, "before"),
      after: auditSide(changes, input.taxYear, "after"),
    });
    return getTaxMoneySettings(tx, companyId, input.taxYear);
  });
}

const auditPaid = (taxYear: number, installment: Installment, paidOn: string | null) => ({
  taxYear,
  installment,
  paidOn,
});

/**
 * Mark an installment paid on `paidOn` (any real ISO date), or clear the mark with `null`. A manual tick: nothing is
 * moved or checked against the bank. Any installment 1–4, with or without an amount; allowed in closed years. The
 * mirror is read-only (`READ_ONLY_COMPANY`); a bad installment or date is a `TaxMoneyFieldError("paidOn")`. One
 * `tax_money.paid` audit row with the installment's before and after; a call that changes nothing writes nothing.
 */
export async function setInstallmentPaid(
  db: DbOrTx,
  companyId: string,
  taxYear: number,
  installment: Installment,
  paidOn: string | null,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await loadWritableCompany(tx, companyId);
    if (!INSTALLMENTS.includes(installment)) throw new TaxMoneyFieldError("paidOn", "Installments are 1 to 4");
    if (paidOn !== null && !isIsoDate(paidOn)) throw new TaxMoneyFieldError("paidOn", "Enter a real date");
    const where = and(
      eq(estimatedTaxPaid.companyId, companyId),
      eq(estimatedTaxPaid.taxYear, taxYear),
      eq(estimatedTaxPaid.installment, installment),
    );
    const before = (await tx.select().from(estimatedTaxPaid).where(where))[0]?.paidOn ?? null;
    if (before === paidOn) return;
    if (paidOn === null) {
      await tx.delete(estimatedTaxPaid).where(where);
    } else {
      await tx
        .insert(estimatedTaxPaid)
        .values({ companyId, taxYear, installment, paidOn })
        .onConflictDoUpdate({
          target: [estimatedTaxPaid.companyId, estimatedTaxPaid.taxYear, estimatedTaxPaid.installment],
          set: { paidOn },
        });
    }
    await writeAudit(tx, companyId, {
      actor,
      action: "tax_money.paid",
      entityType: "company",
      entityId: companyId,
      before: auditPaid(taxYear, installment, before),
      after: auditPaid(taxYear, installment, paidOn),
    });
  });
}

/** The paid marks of a tax year by installment. */
async function paidMarks(db: BooksDb, companyId: string, taxYear: number): Promise<Map<number, string>> {
  const rows = await db
    .select()
    .from(estimatedTaxPaid)
    .where(and(eq(estimatedTaxPaid.companyId, companyId), eq(estimatedTaxPaid.taxYear, taxYear)));
  return new Map(rows.map((r) => [r.installment, r.paidOn]));
}

/** The last estimated-tax date of a tax year for the classification. */
const lastDue = (y: number, c: TaxClassification): string => estimatedTaxDates(c, y).dates[3]?.due ?? `${y}-12-31`;

/**
 * The tax year Home shows on `today`: the one whose last due date is the next to come. From Jan 1 to the owners'
 * January date that is still the prior year; for a corporation after Dec 15 it is already the next year.
 */
export function homeTaxYear(today: string, classification: TaxClassification): number {
  const y = Number(today.slice(0, 4));
  if (today <= lastDue(y - 1, classification)) return y - 1;
  if (today <= lastDue(y, classification)) return y;
  return y + 1;
}

/** The latest entry date on a ledger, or null with none. */
async function lastEntryDate(db: BooksDb, companyId: string, ledgerId: string | null): Promise<string | null> {
  if (!ledgerId) return null;
  const result = await db.execute<{ last: string | null }>(sql`
    select max(e.entry_date)::text as last
    from journal_lines l join journal_entries e on e.id = l.journal_entry_id
    where l.company_id = ${companyId} and l.ledger_id = ${ledgerId}`);
  return result.rows[0]?.last ?? null;
}

async function taxAccount(db: BooksDb, companyId: string, id: string | null): Promise<TaxMoneyAccount | null> {
  if (!id) return null;
  const view = (await listSourceAccounts(db, companyId)).find((a) => a.id === id);
  if (!view) return null;
  return {
    sourceAccountId: view.id,
    name: view.name,
    last4: view.last4,
    balanceCents: view.balanceCents,
    dataThrough: await lastEntryDate(db, companyId, view.ledgerId),
    archived: view.archived,
  };
}

/** Income from `from` through `to`: credit-side activity of every revenue ledger but uncategorized inflow. */
async function incomeBetween(db: BooksDb, companyId: string, from: string, to: string): Promise<Cents> {
  const activity = await ledgerActivity(db, companyId, [{ startDate: from, endDate: to }], "activity");
  let income = 0n;
  for (const l of await loadLedgers(db, companyId)) {
    if (l.type !== "revenue" || uncategorizedPurpose(l) === "uncatInflow") continue;
    income -= activity.get(l.id)?.[0] ?? 0n;
  }
  return income;
}

const max0 = (c: Cents): Cents => (c > 0n ? c : 0n);

function datesWithAmounts(
  est: EstimatedTaxDates,
  settings: TaxMoneySettings | null,
  account: TaxMoneyAccount | null,
  paid: Map<number, string>,
  today: string,
): TaxMoneyDate[] {
  const nextIndex = est.dates.findIndex((d) => d.due >= today);
  return est.dates.map((d, i) => {
    const amount = settings?.amounts.find((a) => a.installment === i + 1) ?? null;
    const next = i === nextIndex;
    const paidOn = paid.get(i + 1) ?? null;
    const balance = account?.balanceCents ?? 0n;
    // A date the owner marked paid has nothing left to set aside (ruling T24).
    const progress =
      next && amount && account && !account.archived && paidOn === null
        ? {
            setAsideCents: balance,
            toGoCents: max0(amount.amountCents - balance),
            overCents: max0(balance - amount.amountCents),
          }
        : null;
    return {
      installment: (i + 1) as Installment,
      ...d,
      amountCents: amount?.amountCents ?? null,
      enteredOn: amount?.enteredOn ?? null,
      paidOn,
      next,
      progress,
    };
  });
}

async function rateLine(
  db: BooksDb,
  companyId: string,
  settings: TaxMoneySettings | null,
  dates: TaxMoneyDate[],
  opts: { taxYear: number; today: string },
): Promise<TaxMoneyRate | null> {
  const i = dates.findIndex((d) => d.next);
  if (!settings?.rate || i < 0) return null;
  const previous = dates[i - 1];
  const from = previous ? nextDate(previous.due) : `${opts.taxYear}-01-01`;
  // A corporation after Dec 15 already shows next year, whose window hasn't started: no line about future income.
  if (from > opts.today) return null;
  const incomeCents = await incomeBetween(db, companyId, from, opts.today);
  const bp = BigInt(settings.rate.basisPoints);
  const shareCents = incomeCents > 0n ? (incomeCents * bp) / 10_000n : 0n;
  return { ...settings.rate, from, to: opts.today, incomeCents, shareCents };
}

/**
 * Home's tax money for `taxYear` as of `today`: the classification's due dates (a business with no classification
 * reads as `unknown`), each with the tax professional's amount; on the next date, the tax account's balance against
 * that amount; and, with a rate entered, the rate's share of income since the previous due date. Partnerships aren't
 * tracked (each partner keeps their own). Reads only; never posts or moves money.
 */
export async function taxMoney(
  db: BooksDb,
  companyId: string,
  opts: { taxYear: number; today: string },
): Promise<TaxMoney> {
  const classification = (await getBusinessProfile(db, companyId)).taxClassification ?? "unknown";
  const est = estimatedTaxDates(classification, opts.taxYear);
  const tracked = classification !== "partnership_1065";
  const all = await getTaxMoneySettings(db, companyId, opts.taxYear);
  const settings = tracked ? all : null;
  const account = await taxAccount(db, companyId, settings?.taxAccountId ?? null);
  const paid = tracked ? await paidMarks(db, companyId, opts.taxYear) : new Map<number, string>();
  const dates = datesWithAmounts(est, settings, account, paid, opts.today);
  const owners = classification === "s_corp_1120s" || classification === "partnership_1065";
  return {
    taxYear: opts.taxYear,
    who: est.who,
    source: est.source,
    note: est.note,
    tracked,
    accountantName: all.accountantName,
    personalNote: owners ? PERSONAL_TAX_NOTE : null,
    account,
    dates,
    rate: await rateLine(db, companyId, settings, dates, opts),
  };
}
