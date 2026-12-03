import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { isIsoDate, localToday } from "../dates.ts";
import { importBatches, journalEntries, journalLines, ledgers, sourceAccounts } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { assertWorking, loadWritableCompany, lockCompany } from "../ledger/company-state.ts";
import { deleteManualEntry } from "../ledger/edit.ts";
import { assertDateOpen } from "../ledger/entry-validation.ts";
import { EntryValidationError, NotFoundError } from "../ledger/errors.ts";
import { postEntry } from "../ledger/post.ts";
import type { Cents } from "../money.ts";

export const SOURCE_ACCOUNT_KINDS = ["checking", "savings", "creditCard", "loan", "cash", "other"] as const;
export type SourceAccountKind = (typeof SOURCE_ACCOUNT_KINDS)[number];
export type AccountClass = "bank" | "card" | "loan";

/** Checking, savings, cash and other accounts hold money (bank); cards and loans are owed. */
export function accountClass(kind: SourceAccountKind): AccountClass {
  if (kind === "creditCard") return "card";
  if (kind === "loan") return "loan";
  return "bank";
}

/** A Mercury-imported account has no kind: its ledger's `financial_account_type` says what it is. */
export function classOf(kind: SourceAccountKind | null, financialAccountType: string | null): AccountClass {
  if (kind) return accountClass(kind);
  if (financialAccountType === "creditCard") return "card";
  if (financialAccountType === "loan") return "loan";
  return "bank";
}

/** Where each class of account's ledger goes in the chart. */
const LEDGER_PLACEMENT = {
  bank: {
    type: "asset",
    subType: "currentAssets",
    normalSide: "debit",
    financialAccountType: "bankAccount",
    parentCode: "10000",
    firstCode: 1101,
    reportCashFlow: true,
  },
  card: {
    type: "liability",
    subType: "currentLiabilities",
    normalSide: "credit",
    financialAccountType: "creditCard",
    parentCode: "21000",
    firstCode: 2101,
    reportCashFlow: false,
  },
  loan: {
    type: "liability",
    subType: "nonCurrentLiabilities",
    normalSide: "credit",
    financialAccountType: "loan",
    parentCode: "27050",
    firstCode: 2701,
    reportCashFlow: false,
  },
} as const;

/** A field the caller got wrong (HTTP 400 naming the field). */
export class SourceAccountFieldError extends Error {
  readonly code = "INVALID_FIELD";
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = "SourceAccountFieldError";
    this.field = field;
  }
}

/** An opening balance in statement terms: the bank balance, or the amount owed on a card or loan. */
export interface OpeningBalance {
  date: string;
  amountCents: Cents;
}

export interface SourceAccountInput {
  name: string;
  kind: SourceAccountKind;
  institution?: string;
  last4?: string;
  openingBalance?: OpeningBalance;
}

export interface SourceAccountPatch {
  name?: string;
  institution?: string | null;
  last4?: string | null;
  archived?: boolean;
  /** Replaces the opening entry; null removes it. */
  openingBalance?: OpeningBalance | null;
}

/**
 * The account's starting balance, from the opening-balance entries with a line on its ledger: the earliest one's date
 * and the lines' sum in statement terms. `shared` when any of them isn't the account's own two-line entry (a combined
 * opening across accounts, as the Mercury export can load), which can't be replaced here.
 */
export interface StartingBalance {
  date: string;
  amountCents: Cents;
  shared: boolean;
}

export interface SourceAccountView {
  id: string;
  name: string;
  kind: SourceAccountKind | null;
  accountClass: AccountClass;
  origin: string;
  institution: string | null;
  last4: string | null;
  /** Null for a Mercury source account with no ledger. */
  ledgerId: string | null;
  ledgerCode: string | null;
  /** In statement terms: the bank balance, or the amount owed on a card or loan. */
  balanceCents: Cents;
  /** The latest posted import batch: its id, the local day it posted and the statement's period end; null if none. */
  lastImport: { batchId: string; date: string; periodEnd: string | null } | null;
  /** Null when no opening-balance entry touches the account's ledger. */
  startingBalance: StartingBalance | null;
  archived: boolean;
}

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > 120) {
    throw new SourceAccountFieldError("name", "An account name must be 1–120 characters");
  }
  return trimmed;
}

function cleanLast4(last4: string | null | undefined): string | null {
  const value = last4?.trim() ?? "";
  if (value === "") return null;
  if (!/^\d{4}$/.test(value)) throw new SourceAccountFieldError("last4", "Last 4 must be exactly 4 digits");
  return value;
}

const cleanInstitution = (v: string | null | undefined): string | null => v?.trim() || null;

function checkOpening(opening: OpeningBalance): void {
  if (!isIsoDate(opening.date)) {
    throw new SourceAccountFieldError("openingBalance.date", "Opening balance date must be YYYY-MM-DD");
  }
}

/** The next free 4-digit code from `first` (1101, 2101, 2701, …) in this company's chart. */
async function nextCode(tx: Tx, companyId: string, first: number): Promise<string> {
  const rows = await tx.select({ code: ledgers.sortCode }).from(ledgers).where(eq(ledgers.companyId, companyId));
  const taken = new Set(rows.map((r) => r.code));
  for (let code = first; code < first + 99; code++) {
    if (!taken.has(String(code))) return String(code);
  }
  throw new SourceAccountFieldError("kind", `No free ledger code left after ${first}`);
}

async function ledgerIdByCode(tx: Tx, companyId: string, code: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, code)));
  return row?.id ?? null;
}

async function findOpeningLedgerId(tx: DbOrTx, companyId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.requiredPurpose, "openingBalances")));
  return row?.id ?? null;
}

async function openingLedgerId(tx: Tx, companyId: string): Promise<string> {
  const id = await findOpeningLedgerId(tx, companyId);
  if (!id) {
    throw new EntryValidationError(
      "MISSING_OPENING_LEDGER",
      "This company has no Opening Balance Retained Earnings ledger to post an opening balance against",
    );
  }
  return id;
}

/** The account's own ledger, under its class's parent when the chart has that parent. */
async function createAccountLedger(tx: Tx, companyId: string, name: string, cls: AccountClass): Promise<string> {
  const { firstCode, parentCode, ...placement } = LEDGER_PLACEMENT[cls];
  const id = crypto.randomUUID();
  await tx.insert(ledgers).values({
    ...placement,
    id,
    companyId,
    sortCode: await nextCode(tx, companyId, firstCode),
    name,
    parentId: await ledgerIdByCode(tx, companyId, parentCode),
    taxCategory: "balanceSheet",
  });
  return id;
}

interface OpeningTarget {
  ledgerId: string;
  name: string;
  cls: AccountClass;
}

/** Posts the opening entry: bank Dr account / Cr 80100; card or loan Cr account / Dr 80100. */
async function postOpening(tx: Tx, companyId: string, target: OpeningTarget, opening: OpeningBalance, actor: string) {
  if (opening.amountCents === 0n) return;
  const debit = target.cls === "bank" ? opening.amountCents : -opening.amountCents;
  await postEntry(
    tx,
    companyId,
    {
      date: opening.date,
      description: `Opening balance: ${target.name}`,
      creationSource: "manual",
      isOpeningBalance: true,
      reviewStatus: "reviewed",
      lines: [
        { ledgerId: target.ledgerId, amountCents: debit },
        { ledgerId: await openingLedgerId(tx, companyId), amountCents: -debit },
      ],
    },
    actor,
  );
}

/**
 * Add an account the user keeps books for, with its own ledger (bank under 10000, card under 21000, loan under
 * 27050; the next free code from 1101 / 2101 / 2701) and, optionally, an opening balance posted against 80100.
 * One transaction, audited `source_account.create`. Checks, in order: READ_ONLY_COMPANY, field errors,
 * MISSING_OPENING_LEDGER, CLOSED_PERIOD.
 */
export async function createSourceAccount(
  db: DbOrTx,
  companyId: string,
  input: SourceAccountInput,
  actor: string,
): Promise<SourceAccountView> {
  return db.transaction(async (tx) => {
    const { closeDate } = await loadWritableCompany(tx, companyId);
    const name = cleanName(input.name);
    const values = { last4: cleanLast4(input.last4), institution: cleanInstitution(input.institution) };
    if (input.openingBalance) {
      checkOpening(input.openingBalance);
      await openingLedgerId(tx, companyId);
      assertDateOpen(input.openingBalance.date, closeDate);
    }
    const cls = accountClass(input.kind);
    const ledgerId = await createAccountLedger(tx, companyId, name, cls);
    const id = crypto.randomUUID();
    await tx.insert(sourceAccounts).values({
      id,
      companyId,
      name,
      ledgerId,
      origin: "manual",
      normalSide: LEDGER_PLACEMENT[cls].normalSide,
      kind: input.kind,
      ...values,
    });
    if (input.openingBalance) await postOpening(tx, companyId, { ledgerId, name, cls }, input.openingBalance, actor);
    const view = await loadSourceAccountView(tx, companyId, id);
    await writeAudit(tx, companyId, {
      actor,
      action: "source_account.create",
      entityType: "source_account",
      entityId: id,
      after: { ...auditable(view), openingBalance: input.openingBalance ? openingJson(input.openingBalance) : null },
    });
    return view;
  });
}

const openingJson = (o: OpeningBalance) => ({ date: o.date, amountCents: o.amountCents.toString() });

/** The view as audit JSON: cents as strings (jsonb has no bigint); the last import is not the account's own state. */
function auditable(v: SourceAccountView) {
  const { balanceCents, lastImport: _lastImport, startingBalance: sb, ...rest } = v;
  return {
    ...rest,
    balanceCents: balanceCents.toString(),
    startingBalance: sb ? { ...sb, amountCents: sb.amountCents.toString() } : null,
  };
}

/** One opening-balance entry's lines on one ledger. */
interface OpeningLine {
  entryId: string;
  ledgerId: string;
  date: string;
  /** The entry's lines on this ledger, debit-positive. */
  debitCents: Cents;
  /** The ledger's own opening entry: two lines, one on this ledger and one on the opening-balances ledger (80100). */
  own: boolean;
}

/**
 * The company's opening-balance entries, per ledger each touches (one grouped query), and which are a ledger's own: the
 * one rule for what `replaceOpening` may replace and what the view calls shared. A combined opening entry that touches
 * several accounts is never an account's own.
 */
async function openingLines(db: DbOrTx, companyId: string): Promise<OpeningLine[]> {
  const openingLedger = await findOpeningLedgerId(db, companyId);
  const byEntry = sql`over (partition by ${journalEntries.id})`;
  const rows = await db
    .select({
      entryId: journalEntries.id,
      ledgerId: journalLines.ledgerId,
      date: journalEntries.entryDate,
      cents: sql<string>`sum(${journalLines.amountCents})::text`,
      own: sql<boolean>`sum(count(*)) ${byEntry} = 2
        and coalesce(bool_or(bool_or(${journalLines.ledgerId} = ${openingLedger})) ${byEntry}, false)`,
    })
    .from(journalEntries)
    .innerJoin(journalLines, eq(journalLines.journalEntryId, journalEntries.id))
    .where(and(eq(journalEntries.companyId, companyId), eq(journalEntries.isOpeningBalance, true)))
    .groupBy(journalEntries.id, journalLines.ledgerId);
  return rows.map((r) => ({ ...r, debitCents: BigInt(r.cents), own: r.own === true }));
}

/** The account's own opening entries (see `openingLines`). */
export async function openingEntryIds(db: DbOrTx, companyId: string, ledgerId: string): Promise<string[]> {
  const lines = await openingLines(db, companyId);
  return lines.filter((l) => l.own && l.ledgerId === ledgerId).map((l) => l.entryId);
}

/** Each ledger's starting balance, debit-positive: the earliest opening date, the lines' sum, and whether shared. */
function startingBalances(lines: OpeningLine[]): Map<string, StartingBalance> {
  const out = new Map<string, StartingBalance>();
  for (const l of lines) {
    const prev = out.get(l.ledgerId);
    out.set(l.ledgerId, {
      date: prev && prev.date < l.date ? prev.date : l.date,
      amountCents: (prev?.amountCents ?? 0n) + l.debitCents,
      shared: (prev?.shared ?? false) || !l.own,
    });
  }
  return out;
}

/** A debit-positive starting balance in statement terms: a bank's as is, a card's or loan's as the amount owed. */
function inStatementTerms(sb: StartingBalance | undefined, cls: AccountClass): StartingBalance | null {
  if (!sb) return null;
  return cls === "bank" ? sb : { ...sb, amountCents: -sb.amountCents };
}

/** Removes the account's opening entries (each refused when locked) and posts `next`, if any. */
async function replaceOpening(
  tx: Tx,
  target: OpeningTarget & { companyId: string },
  next: OpeningBalance | null,
  actor: string,
) {
  const { closeDate } = await loadWritableCompany(tx, target.companyId);
  if (next) {
    checkOpening(next);
    await openingLedgerId(tx, target.companyId);
    assertDateOpen(next.date, closeDate);
  }
  for (const entryId of await openingEntryIds(tx, target.companyId, target.ledgerId)) {
    await deleteManualEntry(tx, target.companyId, entryId, actor);
  }
  if (next) await postOpening(tx, target.companyId, target, next, actor);
}

type AccountRow = typeof sourceAccounts.$inferSelect;

function accountChanges(row: AccountRow, patch: SourceAccountPatch): Partial<AccountRow> {
  const changes: Partial<AccountRow> = {};
  if (patch.name !== undefined) changes.name = cleanName(patch.name);
  if (patch.institution !== undefined) changes.institution = cleanInstitution(patch.institution);
  if (patch.last4 !== undefined) changes.last4 = cleanLast4(patch.last4);
  if (patch.archived !== undefined) changes.archived = patch.archived;
  return Object.fromEntries(
    Object.entries(changes).filter(([k, v]) => row[k as keyof AccountRow] !== v),
  ) as Partial<AccountRow>;
}

/**
 * Change an account's name (its ledger is renamed with it), institution, last 4 or archived flag, and replace or
 * remove its opening balance (refused with CLOSED_PERIOD when the old or new opening entry is locked). The kind,
 * and so the ledger's account type, is not editable. Audited `source_account.update`.
 */
export async function updateSourceAccount(
  db: DbOrTx,
  companyId: string,
  id: string,
  patch: SourceAccountPatch,
  actor: string,
): Promise<SourceAccountView> {
  return db.transaction(async (tx) => {
    const company = await lockCompany(tx, companyId);
    const [row] = await tx
      .select()
      .from(sourceAccounts)
      .where(and(eq(sourceAccounts.companyId, companyId), eq(sourceAccounts.id, id)));
    if (!row) throw new NotFoundError(`Account ${id} not found`);
    assertWorking(company, companyId);
    const before = await loadSourceAccountView(tx, companyId, id);
    const changes = accountChanges(row, patch);
    if (Object.keys(changes).length > 0) {
      await tx.update(sourceAccounts).set(changes).where(eq(sourceAccounts.id, id));
    }
    if (changes.name !== undefined && row.ledgerId) {
      await tx.update(ledgers).set({ name: changes.name }).where(eq(ledgers.id, row.ledgerId));
    }
    if (patch.openingBalance !== undefined) {
      if (!row.ledgerId) throw new SourceAccountFieldError("openingBalance", "This account has no ledger");
      const target = { companyId, ledgerId: row.ledgerId, name: changes.name ?? row.name, cls: before.accountClass };
      await replaceOpening(tx, target, patch.openingBalance, actor);
    }
    const after = await loadSourceAccountView(tx, companyId, id);
    await writeAudit(tx, companyId, {
      actor,
      action: "source_account.update",
      entityType: "source_account",
      entityId: id,
      before: auditable(before),
      after: {
        ...auditable(after),
        ...(patch.openingBalance ? { openingBalance: openingJson(patch.openingBalance) } : {}),
      },
    });
    return after;
  });
}

type LastImport = SourceAccountView["lastImport"];

/** Per account, its latest posted batch: id, the owner's local day it posted, and the statement's period end. */
async function lastImports(db: DbOrTx, companyId: string): Promise<Map<string, NonNullable<LastImport>>> {
  const posted = await db
    .select({
      id: importBatches.id,
      accountId: importBatches.sourceAccountId,
      postedAt: importBatches.postedAt,
      periodEnd: importBatches.periodEnd,
    })
    .from(importBatches)
    .where(and(eq(importBatches.companyId, companyId), eq(importBatches.status, "posted")))
    .orderBy(desc(importBatches.postedAt), desc(importBatches.id));
  const out = new Map<string, NonNullable<LastImport>>();
  for (const b of posted) {
    if (out.has(b.accountId) || !b.postedAt) continue;
    out.set(b.accountId, { batchId: b.id, date: localToday(b.postedAt), periodEnd: b.periodEnd });
  }
  return out;
}

async function selectViews(db: DbOrTx, companyId: string, onlyId?: string): Promise<SourceAccountView[]> {
  const balances = db
    .select({
      ledgerId: journalLines.ledgerId,
      total: sql<string>`sum(${journalLines.amountCents})`.as("total"),
    })
    .from(journalLines)
    .where(eq(journalLines.companyId, companyId))
    .groupBy(journalLines.ledgerId)
    .as("balances");
  const rows = await db
    .select({
      account: sourceAccounts,
      code: ledgers.sortCode,
      fat: ledgers.financialAccountType,
      total: balances.total,
    })
    .from(sourceAccounts)
    .leftJoin(ledgers, eq(ledgers.id, sourceAccounts.ledgerId))
    .leftJoin(balances, eq(balances.ledgerId, sourceAccounts.ledgerId))
    .where(and(eq(sourceAccounts.companyId, companyId), onlyId ? inArray(sourceAccounts.id, [onlyId]) : undefined))
    .orderBy(asc(sourceAccounts.archived), asc(ledgers.sortCode), asc(sourceAccounts.name));
  const imports = await lastImports(db, companyId);
  const openings = startingBalances(await openingLines(db, companyId));
  return rows.map(({ account: a, code, fat, total }) => {
    const cls = classOf(a.kind, fat);
    const debitPositive = BigInt(total ?? "0");
    return {
      id: a.id,
      name: a.name,
      kind: a.kind,
      accountClass: cls,
      origin: a.origin,
      institution: a.institution,
      last4: a.last4,
      ledgerId: a.ledgerId,
      ledgerCode: code,
      balanceCents: cls === "bank" ? debitPositive : -debitPositive,
      lastImport: imports.get(a.id) ?? null,
      startingBalance: inStatementTerms(a.ledgerId ? openings.get(a.ledgerId) : undefined, cls),
      archived: a.archived,
    };
  });
}

/** One of the company's accounts (`NotFoundError` otherwise). */
export async function loadSourceAccountView(db: DbOrTx, companyId: string, id: string): Promise<SourceAccountView> {
  const [view] = await selectViews(db, companyId, id);
  if (!view) throw new NotFoundError(`Account ${id} not found`);
  return view;
}

/** The company's accounts (archived last), each with its ledger, class and balance in statement terms. */
export async function listSourceAccounts(db: DbOrTx, companyId: string): Promise<SourceAccountView[]> {
  return selectViews(db, companyId);
}
