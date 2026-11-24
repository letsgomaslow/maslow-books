// One-click Demo business: a fictional S corporation with four months of synthetic activity, built offline through
// the same pipeline as real imports. Every name, number and address here is made up.
import { and, eq, isNotNull, lt } from "drizzle-orm";
import { createSourceAccount } from "../accounts/source-accounts.ts";
import { isIsoDate } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { journalEntries, ledgers } from "../db/schema.ts";
import type { FileStore } from "../files/store.ts";
import { completeOnboarding, createCompany } from "../ledger/company.ts";
import { setReviewStatus } from "../ledger/edit.ts";
import { updateBusinessProfile } from "../profile/business-profile.ts";
import type { BusinessProfileInput } from "../profile/fields.ts";
import { addDays } from "../reports/periods.ts";
import { saveRule } from "../rules/rules.ts";
import {
  addMonths,
  byDate,
  endingOf,
  generateActivity,
  type SynthLedger,
  type SynthRow,
  type SynthStatement,
} from "../synth/ledger.ts";
import { addReceipts, demoReceipts } from "./receipts.ts";
import { DemoError, findDemoCompany } from "./reset.ts";
import { type DemoContext, importMonth } from "./statements.ts";

export const DEMO_NAME = "Riverbend Studio (Demo)";
const MONTHS = 4;
const DEFAULT_SEED = 2026;

/** Matches the owner's own classification (and Plan 4's first form). The EIN is the all-zero placeholder. */
const PROFILE: BusinessProfileInput = {
  legalName: "Riverbend Studio, Inc.",
  tradeName: "Riverbend Studio",
  legalStructure: "corporation",
  taxClassification: "s_corp_1120s",
  ein: "00-0000000",
  formationState: "OR",
  dateFormed: "2021-03-15",
  registeredStates: ["OR"],
  naicsCode: "541430",
  addressStreet: "100 Example Way",
  addressCity: "Sampletown",
  addressState: "OR",
  addressZip: "97000",
};

const ACCOUNTS = {
  checking: { name: "Everyday Checking", kind: "checking", institution: "Ledgerline Bank", last4: "1111" },
  card: { name: "Summit Rewards Card", kind: "creditCard", institution: "Summit Rewards", last4: "2222" },
} as const;
/** Opening balances, in statement terms (the card's is the amount owed). */
const OPENING = { checking: 1_840_000n, card: 123_456n };

const RULES: [name: string, code: string][] = [
  ["Northwind Cloud", "54020"],
  ["Corner Bistro", "55500"],
  ["Bluebird Office Supply", "55620"],
  // Client money is booked as earned, so the last month's review is spending only (final review C I4).
  ["Client Payment", "41200"],
  ["Wire In", "41200"],
  ["Deposit", "41200"],
];

/**
 * The studio's two standing retainers, paid into checking every month: steady income, so every month (the one Home
 * opens on included) looks like a healthy small business, not the random draw of deposits (final review C I4).
 */
const RETAINERS: { day: number; description: string; amountCents: bigint }[] = [
  { day: 4, description: "Client Payment Fairweather Labs Retainer", amountCents: 1_150_000n },
  { day: 17, description: "Wire In Tamarack Design Co Retainer", amountCents: 680_000n },
];

export interface DemoOptions {
  /** The local date the demo is built for: its books cover the four full months before this one. */
  today: string;
  seed?: number;
}

async function ledgerCodes(db: BooksDb, companyId: string): Promise<(code: string) => string> {
  const rows = await db
    .select({ id: ledgers.id, code: ledgers.sortCode })
    .from(ledgers)
    .where(eq(ledgers.companyId, companyId));
  const byCode = new Map(rows.map((r) => [r.code, r.id]));
  return (code) => {
    const id = byCode.get(code);
    if (!id) throw new Error(`The demo's chart has no ledger ${code}`);
    return id;
  };
}

/** The two accounts, each with its opening balance the day before the books start (so the first statement connects). */
async function addAccounts(ctx: DemoContext, booksStart: string) {
  const date = addDays(booksStart, -1);
  const add = (which: "checking" | "card") =>
    createSourceAccount(
      ctx.db,
      ctx.companyId,
      { ...ACCOUNTS[which], openingBalance: { date, amountCents: OPENING[which] } },
      ctx.actor,
    );
  return { checking: (await add("checking")).id, card: (await add("card")).id };
}

async function addRules(ctx: DemoContext): Promise<void> {
  for (const [name, code] of RULES) {
    const input = { name, match: { descriptionContains: [name] }, ledgerId: ctx.ledger(code) };
    await saveRule(ctx.db, ctx.companyId, input, ctx.actor);
  }
}

/**
 * A fictional contractor the studio pays by ACH every month, each payment over the 2026 1099-NEC threshold on its
 * own (ruling F12: the tax year a demo opens on may hold one demo month), plus one card charge in the first month so
 * the 1099 screen shows a card payment excluded. Not a synthetic merchant: no other fixture sees it.
 */
const CONTRACTOR = {
  ach: { day: 9, description: "Ada Contracting ACH Payment", amountCents: -240_000n },
  card: { day: 12, description: "Ada Contracting", amountCents: -61_250n },
};

type FixedRows = (kind: SynthLedger["accounts"][number]["kind"], s: SynthStatement, month: number) => SynthRow[];

/** The demo's fixed rows for an account's statement: the retainers and Ada's ACH in checking, Ada's one card charge. */
const fixedRows: FixedRows = (kind, s, month) => {
  const at = (r: { day: number; description: string; amountCents: bigint }): SynthRow => ({
    date: addDays(s.periodStart, r.day),
    description: r.description,
    amountCents: r.amountCents,
  });
  if (kind === "checking") return [...RETAINERS, CONTRACTOR.ach].map(at);
  return month === 0 ? [at(CONTRACTOR.card)] : [];
};

/** Every account with its fixed rows added to every month; each statement starts where the one before ended. */
function withFixedRows(activity: SynthLedger, rowsFor: FixedRows): SynthLedger {
  const accounts = activity.accounts.map((a) => {
    let beginningCents: bigint | null = null;
    const statements = a.statements.map((s, month) => {
      const rows = byDate([...s.rows, ...rowsFor(a.kind, s, month)]);
      const begin: bigint = beginningCents ?? s.beginningCents;
      const next = { ...s, rows, beginningCents: begin, endingCents: endingOf(s.kind, begin, rows) };
      beginningCents = next.endingCents;
      return next;
    });
    return { ...a, statements };
  });
  return { accounts };
}

function statementsOf(activity: SynthLedger, key: string): SynthStatement[] {
  const found = activity.accounts.find((a) => a.key === key);
  if (!found) throw new Error(`No synthetic ${key} activity`);
  return found.statements;
}

/** Every imported entry before the last month is reviewed; the last month is left for the visitor. */
async function reviewEarlierMonths(ctx: DemoContext, lastMonthStart: string): Promise<void> {
  const rows = await ctx.db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.companyId, ctx.companyId),
        isNotNull(journalEntries.importBatchId),
        lt(journalEntries.entryDate, lastMonthStart),
      ),
    );
  await setReviewStatus(
    ctx.db,
    ctx.companyId,
    rows.map((r) => r.id),
    "reviewed",
    ctx.actor,
  );
}

/** Four months of statements, in order, through the import pipeline. */
async function importActivity(ctx: DemoContext, accounts: { checking: string; card: string }, activity: SynthLedger) {
  const checking = statementsOf(activity, "checking");
  const card = statementsOf(activity, "card");
  for (const [i, statement] of checking.entries()) {
    const cardStatement = card[i];
    if (!cardStatement) throw new Error(`No synthetic card statement for month ${i + 1}`);
    await importMonth(ctx, {
      checking: { accountId: accounts.checking, statement },
      card: { accountId: accounts.card, statement: cardStatement },
      categorized: i < checking.length - 1,
    });
  }
}

/**
 * Creates the Demo business (DEMO_EXISTS names the one there is): profile, two accounts, six rules, four months of
 * checking (CSV) and card (PDF) statements posted with their card payments matched, six receipts (four attached), the
 * last month unreviewed, onboarding done. Fully offline: no AI provider, no Mercury, no Keychain. Every write is
 * audited as `actor`, and nothing reads or writes any other business.
 */
export async function createDemoBusiness(
  db: BooksDb,
  store: FileStore,
  opts: DemoOptions,
  actor: string,
): Promise<{ companyId: string }> {
  if (!isIsoDate(opts.today)) throw new Error(`today must be YYYY-MM-DD, got "${opts.today}"`);
  const existing = await findDemoCompany(db);
  if (existing) throw new DemoError("DEMO_EXISTS", "A demo business exists already", existing);
  const thisMonth = `${opts.today.slice(0, 7)}-01`;
  const booksStart = addMonths(thisMonth, -MONTHS);
  const input = { name: DEMO_NAME, booksStartDate: booksStart, chart: "starter", isDemo: true } as const;
  const { id: companyId } = await createCompany(db, input, actor);
  const ctx: DemoContext = { db, store, companyId, actor, ledger: await ledgerCodes(db, companyId) };
  await updateBusinessProfile(db, companyId, PROFILE, actor);
  const accounts = await addAccounts(ctx, booksStart);
  await addRules(ctx);
  const activity = withFixedRows(
    generateActivity({
      seed: opts.seed ?? DEFAULT_SEED,
      start: booksStart,
      months: MONTHS,
      accounts: [
        { key: "checking", kind: "checking", openingCents: OPENING.checking },
        { key: "card", kind: "creditCard", openingCents: OPENING.card },
      ],
    }),
    fixedRows,
  );
  await importActivity(ctx, accounts, activity);
  await reviewEarlierMonths(ctx, addMonths(thisMonth, -1));
  await addReceipts(ctx, demoReceipts(activity, addDays(thisMonth, -1), opts.today));
  await completeOnboarding(db, companyId, actor);
  return { companyId };
}
