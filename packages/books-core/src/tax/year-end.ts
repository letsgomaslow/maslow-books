import { CLEARING_LEDGER_SQL } from "../cleanup/detectors.ts";
import { countUnreviewed, ledgerBalances } from "../close/checklist.ts";
import { formatLongDate, lastMonthEnd, localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { loadCompany } from "../ledger/company-state.ts";
import { type Cents, formatCents } from "../money.ts";
import { getBusinessProfile } from "../profile/business-profile.ts";
import type { BusinessProfile } from "../profile/fields.ts";
import { bankMatch } from "../reconcile/bank-match.ts";
import { type LedgerRecord, ledgerActivity, loadLedgers } from "../reports/activity.ts";
import { catalogFor } from "./catalog/index.ts";
import { contractorSummary, listPayeeCandidates } from "./contractors.ts";
import { TaxError } from "./errors.ts";
import { isUncategorized, type LedgerRow, resolveAll, uncategorizedPurpose, yearActivity } from "./mapping.ts";
import { taxSummary } from "./summary.ts";

export type YearEndKey =
  | "reviewed"
  | "uncategorized"
  | "clearing"
  | "bankMatch"
  | "contractors"
  | "business"
  | "closed"
  | "mapped";

/** One check before the year's books are ready for the tax return; `link` is the app route that fixes it. */
export interface YearEndItem {
  key: YearEndKey;
  label: string;
  ok: boolean;
  count: number | null;
  amountCents: Cents | null;
  detail: string;
  link: string;
  /** Passing, but something is worth a look first (1099: payees nobody has checked yet). It never blocks. */
  look: boolean;
}

export interface YearEndChecklist {
  taxYear: number;
  /** Every item is ok. */
  ready: boolean;
  items: YearEndItem[];
  /** S corporations only: officer salary and distributions so far, for the tax professional (never a check). */
  ownerPay: OwnerPayFacts | null;
}

/**
 * Officer salary and distributions from the owner's own books, as facts plus questions for the tax professional
 * (Coach item 6): no judgement, no ratio. `lines` say plainly when the totals may be incomplete.
 */
export interface OwnerPayFacts {
  taxYear: number;
  from: string;
  /** The earlier of today and Dec 31. */
  through: string;
  officerSalaryCents: Cents;
  distributionsCents: Cents;
  ledgers: { ledgerId: string; name: string; kind: "salary" | "distribution"; amountCents: Cents }[];
  /** Money out on the uncategorized outflow ledger in the window: some of it may be owner pay. */
  uncategorizedOutCents: Cents;
  /** Expense or equity categories with activity whose tax category nothing suggests: not counted, named. */
  uncounted: { ledgerId: string; name: string }[];
  title: string;
  lines: string[];
  questions: string[];
}

/** `1 transaction` / `2 transactions`. */
const plural = (n: number, word: string, many = `${word}s`): string => `${n} ${n === 1 ? word : many}`;

const dollars = (cents: Cents): string => `$${formatCents(cents)}`;
const abs = (c: Cents): Cents => (c < 0n ? -c : c);

/** The year's first and last day, as strings. */
const yearBounds = (y: number) => ({ from: `${y}-01-01`, to: `${y}-12-31` });

/** 1. Unreviewed bank-feed entries dated in the year (the close checklist's count). */
async function reviewedItem(db: BooksDb, companyId: string, y: number): Promise<YearEndItem> {
  const { from, to } = yearBounds(y);
  const count = await countUnreviewed(db, companyId, `${y - 1}-12-31`, to);
  return {
    key: "reviewed",
    label: "All transactions reviewed",
    ok: count === 0,
    count,
    amountCents: null,
    detail:
      count === 0
        ? `Every bank transaction dated in ${y} is reviewed`
        : `${plural(count, "transaction")} dated in ${y} still to review`,
    link: `/transactions?review=unreviewed&from=${from}&to=${to}`,
    look: false,
  };
}

/**
 * 2. The uncategorized ledgers' activity in the year (net, as the tax summary and the P&L count it): the number of
 * them with activity, and the sum of |activity|. The link is the year's General ledger, on that ledger when only one
 * has activity.
 */
async function uncategorizedItem(db: BooksDb, companyId: string, y: number, cpa: boolean): Promise<YearEndItem> {
  const { from, to } = yearBounds(y);
  const [all, activity] = await Promise.all([loadLedgers(db, companyId), yearActivity(db, companyId, y)]);
  const active = all
    .filter(isUncategorized)
    .map((l) => ({ id: l.id, amount: abs(activity.get(l.id) ?? 0n) }))
    .filter((l) => l.amount !== 0n);
  const count = active.length;
  const amountCents = active.reduce((sum, l) => sum + l.amount, 0n);
  // The General ledger shows every line, journal-only ones too (the Transactions filter shows bank rows only).
  const only = count === 1 ? `&ledger=${active[0]?.id}` : "";
  return {
    key: "uncategorized",
    label: "No uncategorized balance",
    ok: count === 0,
    count,
    amountCents,
    detail:
      count === 0
        ? `Nothing uncategorized in ${y}`
        : cpa
          ? `${dollars(amountCents)} on ${plural(count, "uncategorized account")} in ${y}`
          : `${dollars(amountCents)} still uncategorized in ${y}: each category's net, shown as a positive amount`,
    link: `/reports/general-ledger?from=${from}&to=${to}${only}`,
    look: false,
  };
}

/** The clearing item's sentence: the owner's words, or the CPA's (the README keeps accounting words). */
function clearingDetail(cpa: boolean, count: number, amount: Cents, to: string): string {
  if (cpa) {
    return count === 0
      ? `Transfer clearing accounts are at zero on ${formatLongDate(to)}`
      : `${dollars(amount)} left in ${plural(count, "clearing account")} on ${formatLongDate(to)}`;
  }
  return count === 0
    ? `Transfers that don't match up are at zero on ${formatLongDate(to)}`
    : `${dollars(amount)} in transfers that don't match up on ${formatLongDate(to)}`;
}

/** 3. Transfer-clearing ledgers' balance at Dec 31 (the close checklist's ledgers). */
async function clearingItem(db: BooksDb, companyId: string, y: number, cpa: boolean): Promise<YearEndItem> {
  const { to } = yearBounds(y);
  const { count, amount } = await ledgerBalances(db, companyId, to, CLEARING_LEDGER_SQL);
  return {
    key: "clearing",
    label: "Transfers clear to zero",
    ok: count === 0,
    count,
    amountCents: amount,
    detail: clearingDetail(cpa, count, amount, to),
    link: "/cleanup-tasks",
    look: false,
  };
}

/** `Jan 1`: a date without its year. */
const monthDay = (iso: string): string => formatLongDate(iso).replace(/, \d+$/, "");

/** `Mar 2026`: a statement month, from its end date. */
const monthYear = (iso: string): string => `${formatLongDate(iso).slice(0, 3)} ${iso.slice(0, 4)}`;

/**
 * 4. Every bank and card statement period ending in the year matches its statement (`bankMatch` over the calendar
 * year). Months with no statement yet never fail it: they are a quiet note, counted only through last month.
 */
async function bankMatchItem(db: BooksDb, companyId: string, y: number, today: string): Promise<YearEndItem> {
  const { to } = yearBounds(y);
  const match = await bankMatch(db, companyId, { after: `${y - 1}-12-31`, through: to });
  const label = `Bank accounts match statements through ${monthDay(to)}`;
  const base = { key: "bankMatch", label, amountCents: null } as const;
  const failing = match.accounts.filter((a) => a.mismatchedEnds.length > 0);
  if (failing.length > 0) {
    const parts = failing.map((a) => `${a.name} (${[...new Set(a.mismatchedEnds.map(monthYear))].join(", ")})`);
    return {
      ...base,
      ok: false,
      count: match.mismatched,
      detail: `Doesn't match your bank: ${parts.join("; ")}`,
      link: `/reconciliation?account=${failing[0]?.sourceAccountId}&year=${y}`,
      look: false,
    };
  }
  // The note counts through the earlier of Dec 31 and last month's end, in `bankMatch`'s distinct calendar months (18
  // accounts missing October read as 1 month). A window ending before the year starts (a future year) counts 0.
  const last = lastMonthEnd(today);
  const noted = last >= to ? match : await bankMatch(db, companyId, { after: `${y - 1}-12-31`, through: last });
  const missing = noted.noStatement;
  const note = missing === 0 ? "" : ` · No statement yet for ${plural(missing, "month")}`;
  return {
    ...base,
    ok: true,
    count: 0,
    detail: `Every ${y} statement matches your bank${note}`,
    link: `/reconciliation?year=${y}`,
    look: false,
  };
}

/**
 * 5. 1099 contractors that need a form but miss details (`count`, the blockers); payee keys paid at least the
 * threshold that nobody has looked at yet are named in the detail but never block.
 */
async function contractorsItem(db: BooksDb, companyId: string, y: number): Promise<YearEndItem> {
  const summary = await contractorSummary(db, companyId, { taxYear: y });
  const blocking = summary.rows.filter((r) => r.needs1099 && r.missing.length > 0);
  const candidates = await listPayeeCandidates(db, companyId, { taxYear: y });
  const unlooked = candidates.filter((c) => c.totalCents >= summary.thresholdCents).length;
  const parts = [
    blocking.length === 0
      ? "Every contractor who needs a 1099 has its details"
      : `${plural(blocking.length, "contractor")} who need${blocking.length === 1 ? "s" : ""} a 1099 ${blocking.length === 1 ? "is" : "are"} missing details: ${blocking.map((r) => r.name).join(", ")}`,
    ...(unlooked === 0
      ? []
      : [`${plural(unlooked, "payee")} paid ${dollars(summary.thresholdCents)} or more not checked yet`]),
  ];
  return {
    key: "contractors",
    label: "1099 contractors complete",
    ok: blocking.length === 0,
    count: blocking.length,
    amountCents: null,
    detail: parts.join(". "),
    link: `/taxes/contractors?year=${y}`,
    look: blocking.length === 0 && unlooked > 0,
  };
}

/** What the business profile still lacks for a return: never a value, only the field names. */
export function missingBusinessDetails(p: BusinessProfile): string[] {
  const missing: string[] = [];
  if (p.legalName === null) missing.push("legal name");
  if (p.taxClassification === null || p.taxClassification === "unknown") missing.push("tax classification");
  if (p.ein === null && p.taxClassification !== "schedule_c") missing.push("EIN");
  if ([p.addressStreet, p.addressCity, p.addressState, p.addressZip].some((v) => v === null)) missing.push("address");
  return missing;
}

/** 6. Legal name, tax classification, EIN (unless Schedule C) and the full address. */
function businessItem(profile: BusinessProfile): YearEndItem {
  const missing = missingBusinessDetails(profile);
  return {
    key: "business",
    label: "Business details complete",
    ok: missing.length === 0,
    count: null,
    amountCents: null,
    detail:
      missing.length === 0
        ? "Legal name, tax classification, EIN and address are on file"
        : `Missing: ${missing.join(", ")}`,
    link: "/settings#your-business",
    look: false,
  };
}

/** The closed item's sentence: the owner's words, or the CPA's. */
function closedDetail(closeDate: string | null, cpa: boolean): string {
  if (closeDate === null) return cpa ? "The books aren't closed yet" : "No month is locked yet";
  return `${cpa ? "Closed" : "Locked"} through ${formatLongDate(closeDate)}`;
}

/** 7. The books are locked through Dec 31 of the year. */
function closedItem(closeDate: string | null, y: number, cpa: boolean): YearEndItem {
  const { to } = yearBounds(y);
  return {
    key: "closed",
    label: cpa ? "Books closed through Dec 31" : "Books locked through Dec 31",
    ok: closeDate !== null && closeDate >= to,
    count: null,
    amountCents: null,
    detail: closedDetail(closeDate, cpa),
    link: `/month-end/lock?date=${y}-12-31`,
    look: false,
  };
}

const PLAIN_TYPE = {
  asset: "What you own",
  liability: "Money you owe",
  equity: "Owner money",
  revenue: "Income",
  expense: "Expenses",
} as const;

/**
 * What the owner reads for each of `ids`: the category's name; "name · type" when another category in the chart shares
 * it; the code too when name and type both clash (the same rule as the owner's pickers, spec §5.3).
 */
function ownerCategoryNames(all: LedgerRecord[], ids: string[]): string[] {
  const active = all.filter((l) => !l.archived || ids.includes(l.id));
  const tally = (key: (l: LedgerRecord) => string): Map<string, number> => {
    const seen = new Map<string, number>();
    for (const l of active) seen.set(key(l), (seen.get(key(l)) ?? 0) + 1);
    return seen;
  };
  const byName = tally((l) => l.name.trim().toLowerCase());
  const byNameAndType = tally((l) => `${l.type}|${l.name.trim().toLowerCase()}`);
  return ids.flatMap((id) => {
    const l = all.find((x) => x.id === id);
    if (!l) return [];
    if ((byName.get(l.name.trim().toLowerCase()) ?? 0) < 2) return [l.name];
    const typed = `${l.name} · ${PLAIN_TYPE[l.type]}`;
    return [
      (byNameAndType.get(`${l.type}|${l.name.trim().toLowerCase()}`) ?? 0) < 2 ? typed : `${typed} · ${l.sortCode}`,
    ];
  });
}

/** The mapped item's sentence: the owner's words, or the CPA's (the README keeps accounting words). */
function mappedDetail(cpa: boolean, y: number, n: number, names: string): string {
  const has = n === 1 ? "has" : "have";
  if (cpa) {
    return n === 0
      ? `Every account with activity in ${y} has a tax line`
      : `${plural(n, "account")} with activity in ${y} ${has} no tax line: ${names}`;
  }
  return n === 0
    ? `Every category with activity in ${y} has a tax category`
    : `${plural(n, "category", "categories")} with activity in ${y} ${has} no tax category: ${names}`;
}

/**
 * 8. Every P&L category with activity in the year has a tax category (ruling F1: the summary's `unmapped`, which
 * never lists Uncategorized: that is the "No uncategorized balance" item's to fix). With no tax classification, or a
 * year no catalog covers, the item fails with the reason instead of failing the checklist.
 */
async function mappedItem(db: BooksDb, companyId: string, y: number, cpa: boolean): Promise<YearEndItem> {
  const label = cpa ? "Every account with activity has a tax line" : "Every category with activity has a tax category";
  const base = { key: "mapped", label, amountCents: null } as const;
  try {
    const { unmapped } = await taxSummary(db, companyId, { taxYear: y });
    const names = cpa
      ? unmapped.map((u) => `${u.code} ${u.name}`).join(", ")
      : ownerCategoryNames(
          await loadLedgers(db, companyId),
          unmapped.map((u) => u.ledgerId),
        ).join(", ");
    const n = unmapped.length;
    const detail = mappedDetail(cpa, y, n, names);
    return { ...base, ok: n === 0, count: n, detail, link: `/taxes/mapping?year=${y}`, look: false };
  } catch (e) {
    if (!(e instanceof TaxError) || e.code === "UNKNOWN_TAX_LINE") throw e;
    const noForm = e.code === "NO_TAX_CLASSIFICATION";
    const where = cpa ? "Business details" : "Your business";
    const detail = noForm ? `Choose the tax classification in Settings → ${where} first` : e.message;
    return {
      ...base,
      ok: false,
      count: null,
      detail,
      link: noForm ? "/settings#your-business" : `/taxes/mapping?year=${y}`,
      look: false,
    };
  }
}

// ---------- Owner-pay facts (Coach item 6) ----------

const OWNER_PAY_TITLE = "Year-end questions for your tax professional";

interface OwnerPayTally {
  ledgers: OwnerPayFacts["ledgers"];
  uncategorizedOutCents: Cents;
  uncounted: OwnerPayFacts["uncounted"];
}

/**
 * Each ledger with activity in the window, by where it lands on the 1120-S (Task 1's mapping with the F1 fallback,
 * so Mercury's ledgers with no tax category count too): officer compensation is salary; the distributions line (K16d:
 * debit-side owner equity, ruling F4, so contributions never net in) is distributions. Debit-positive: money paid.
 */
function tallyOwnerPay(
  rows: LedgerRow[],
  lines: Awaited<ReturnType<typeof resolveAll>>["lines"],
  activity: Map<string, Cents[]>,
  keys: { salary: string; distribution: string },
): OwnerPayTally {
  const t: OwnerPayTally = { ledgers: [], uncategorizedOutCents: 0n, uncounted: [] };
  for (const row of [...rows].sort((a, b) => (a.sortCode < b.sortCode ? -1 : 1))) {
    const amountCents = activity.get(row.id)?.[0] ?? 0n;
    const effective = lines.get(row.id);
    if (amountCents === 0n || !effective) continue;
    const entry = { ledgerId: row.id, name: row.name, amountCents };
    if (effective.line.key === keys.salary) t.ledgers.push({ ...entry, kind: "salary" });
    else if (effective.line.key === keys.distribution) t.ledgers.push({ ...entry, kind: "distribution" });
    else if (uncategorizedPurpose(row) === "uncatOutflow") t.uncategorizedOutCents += amountCents;
    else if ((row.type === "expense" || row.type === "equity") && effective.source === "default") {
      t.uncounted.push({ ledgerId: row.id, name: row.name });
    }
  }
  return t;
}

/** The facts as sentences: the window, the totals, and what may be missing from them. Never advice. */
function ownerPayLines(f: Omit<OwnerPayFacts, "title" | "lines" | "questions">, cpa: boolean): string[] {
  const y = f.taxYear;
  const wholeYear = f.through === `${y}-12-31`;
  const lines = [
    `From your books, ${monthDay(f.from)} – ${formatLongDate(f.through)}.`,
    `Salary and distributions ${wholeYear ? `in ${y}` : "so far"}: ${dollars(f.officerSalaryCents)} / ${dollars(f.distributionsCents)}.`,
  ];
  if (f.uncategorizedOutCents > 0n) {
    lines.push(
      `${dollars(f.uncategorizedOutCents)} of money out ${wholeYear ? `in ${y}` : "this year"} isn't categorized yet. If any of it is owner pay, these totals will change.`,
    );
  }
  const n = f.uncounted.length;
  if (n > 0) {
    const names = f.uncounted.map((u) => u.name).join(", ");
    const what = cpa ? ["account", "accounts", "tax line"] : ["category", "categories", "tax category"];
    lines.push(
      n === 1
        ? `1 ${what[0]} with activity in ${y} has no ${what[2]}, so it isn't counted: ${names}.`
        : `${n} ${what[1]} with activity in ${y} have no ${what[2]}, so they aren't counted: ${names}.`,
    );
  }
  return lines;
}

/**
 * Officer salary and distributions from Jan 1 of `taxYear` through the earlier of `today` and Dec 31, with the
 * questions to ask the tax professional; null unless the business files Form 1120-S (or no 1120-S catalog covers the
 * year). Reads only: works on the mirror and in closed years.
 */
export async function ownerPayFacts(
  db: BooksDb,
  companyId: string,
  opts: { taxYear: number; today: string; cpaWords?: boolean },
): Promise<OwnerPayFacts | null> {
  const y = opts.taxYear;
  if ((await getBusinessProfile(db, companyId)).taxClassification !== "s_corp_1120s") return null;
  let catalog: ReturnType<typeof catalogFor>["catalog"];
  try {
    catalog = catalogFor("s_corp_1120s", y).catalog;
  } catch (e) {
    if (e instanceof TaxError && e.code === "TAX_YEAR_UNSUPPORTED") return null;
    throw e;
  }
  const from = `${y}-01-01`;
  const through = opts.today < `${y}-12-31` ? opts.today : `${y}-12-31`;
  const { rows, lines } = await resolveAll(db, companyId, "s_corp_1120s", y);
  const activity = await ledgerActivity(db, companyId, [{ startDate: from, endDate: through }], "activity");
  const keys = {
    salary: catalog.suggest.officerCompensation.lineKey,
    distribution: catalog.suggest.ownerEquity.lineKey,
  };
  const tally = tallyOwnerPay(rows, lines, activity, keys);
  const sum = (kind: "salary" | "distribution") =>
    tally.ledgers.filter((l) => l.kind === kind).reduce((total, l) => total + l.amountCents, 0n);
  const facts = {
    taxYear: y,
    from,
    through,
    officerSalaryCents: sum("salary"),
    distributionsCents: sum("distribution"),
    ...tally,
  };
  const questions = [
    `Is there anything you need from me about salary and distributions for ${y}?`,
    `What retirement contributions make sense for ${y}?`,
  ];
  return { ...facts, title: OWNER_PAY_TITLE, lines: ownerPayLines(facts, opts.cpaWords === true), questions };
}

/**
 * What's left before the year's books are ready for the tax return, in order: transactions reviewed, nothing
 * uncategorized, transfers cleared, bank accounts matching their statements, 1099 contractors complete, business details complete, the books closed through
 * Dec 31, and every P&L account with activity on a tax line. Reads only (works on the mirror); `ready` when all pass.
 * For an S corporation it also carries the owner-pay facts as of `today` (default `localToday()`); they never change
 * `ready`. `cpaWords` keeps the accounting words the package README has always used (the owner's screens retired them).
 */
export async function yearEndChecklist(
  db: BooksDb,
  companyId: string,
  opts: { taxYear: number; today?: string; cpaWords?: boolean },
): Promise<YearEndChecklist> {
  const y = opts.taxYear;
  if (!Number.isSafeInteger(y)) throw new TaxError("TAX_YEAR_UNSUPPORTED", `Tax year ${y} is not a year`);
  const company = await loadCompany(db, companyId);
  const profile = await getBusinessProfile(db, companyId);
  const cpa = opts.cpaWords === true;
  const items = [
    await reviewedItem(db, companyId, y),
    await uncategorizedItem(db, companyId, y, cpa),
    await clearingItem(db, companyId, y, cpa),
    await bankMatchItem(db, companyId, y, opts.today ?? localToday()),
    await contractorsItem(db, companyId, y),
    businessItem(profile),
    closedItem(company.closeDate, y, cpa),
    await mappedItem(db, companyId, y, cpa),
  ];
  const ownerPay = await ownerPayFacts(db, companyId, { taxYear: y, today: opts.today ?? localToday(), cpaWords: cpa });
  return { taxYear: y, ready: items.every((i) => i.ok), items, ownerPay };
}
