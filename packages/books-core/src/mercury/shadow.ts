// The shadow comparison: our categories for synced transactions against Mercury Books', with the owner's answers.
import { eq, sql } from "drizzle-orm";
import { formatLongDate, localToday } from "../dates.ts";
import type { BooksDb } from "../db/client.ts";
import { mercurySyncState, shadowDecisions } from "../db/schema.ts";
import { lockedThrough } from "../import/held.ts";
import { actorId, type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { recategorizeEntry } from "../ledger/edit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import type { Cents } from "../money.ts";
import { type CategorizationLine, MERCURY_BOOKS_END } from "./books-pull.ts";
import { loadMercuryCompany, MercuryError } from "./errors.ts";

export type OursSource = "rule" | "user" | "transfer" | "uncategorized" | "ai";
export type ShadowFilter = "all" | "disagree" | "agree" | "mercuryOnly";
export type ShadowDecision = "useMercury" | "keepOurs";

export interface ShadowRow {
  /** Null for a transaction Mercury Books has and the sync never booked (`mercuryOnly`). */
  entryId: string | null;
  date: string | null;
  description: string;
  amountCents: Cents;
  locked: boolean;
  ours: {
    ledgers: { ledgerId: string; name: string; amountCents: Cents }[];
    source: OursSource;
    ruleName: string | null;
  };
  mercury: {
    ledgers: { ledgerId: string | null; name: string; amountCents: Cents }[];
    method: string | null;
    confidence: number | null;
  };
  agree: boolean;
  decision: ShadowDecision | null;
}

export interface ShadowReport {
  compared: number;
  agree: number;
  disagree: number;
  /** One decimal; null before anything is compared. */
  agreementPct: number | null;
  /** Mercury Books has ended: the comparison is final as of this date. */
  frozenOn: string | null;
  /** Why the daily pull is paused (a 403), in words; null when it isn't. */
  pausedMessage: string | null;
  byMethod: { mercuryMethod: string; oursSource: OursSource; n: number; agree: number }[];
  rows: ShadowRow[];
}

export const BOOKS_FORBIDDEN_MESSAGE = "Mercury Books refused access (403). The comparison is paused.";
const BOOKS_ERROR_MESSAGE =
  "Mercury Books sent a reply the comparison couldn't read. It is paused; each daily sync tries again.";

/** Why the daily pull is paused, in words (never while frozen). */
function pausedMessageOf(state: typeof mercurySyncState.$inferSelect | undefined): string | null {
  if (state?.booksPull === "forbidden") return BOOKS_FORBIDDEN_MESSAGE;
  if (state?.booksPull === "error") return BOOKS_ERROR_MESSAGE;
  if (state?.booksPull === "notFound" && state.booksNotFoundOn) {
    const on = formatLongDate(state.booksNotFoundOn);
    return `Mercury Books didn't answer (404) on ${on}. The comparison is paused; each daily sync tries again.`;
  }
  return null;
}

type Compared = {
  mercury_txn_id: string;
  lines: CategorizationLine[];
  method: string | null;
  confidence: number | null;
  cents: string | null;
  entry_id: string | null;
  date: string | null;
  description: string | null;
  cat_method: string | null;
};

/** Mercury's rows beside the synced entry for each banking id (export-era transactions are not compared). */
async function comparedRows(db: DbOrTx, companyId: string, opts: { from?: string; to?: string }) {
  const res = await db.execute<Compared>(sql`
    select c.mercury_txn_id, c.lines, c.method, c.confidence, bt.amount_cents::text as cents, e.id as entry_id,
      e.entry_date::text as date, coalesce(e.description, bt.description) as description,
      e.categorization_method as cat_method
    from mercury_books_categorizations c
    left join bank_transactions bt on bt.company_id = c.company_id and bt.ext_bank_id = c.mercury_txn_id
    left join journal_lines bl on bl.bank_transaction_id = bt.id
    left join journal_entries e on e.id = bl.journal_entry_id
    where c.company_id = ${companyId} and (bt.id is null or bt.import_batch_id is not null)
      ${opts.from ? sql`and (e.entry_date is null or e.entry_date >= ${opts.from}::date)` : sql``}
      ${opts.to ? sql`and (e.entry_date is null or e.entry_date <= ${opts.to}::date)` : sql``}
    order by e.entry_date nulls last, c.mercury_txn_id`);
  return res.rows;
}

type OurLine = {
  entry: string;
  ledger: string;
  name: string;
  cents: string;
  purpose: string | null;
};

async function ourLines(db: DbOrTx, entryIds: string[]): Promise<Map<string, OurLine[]>> {
  if (entryIds.length === 0) return new Map();
  const res = await db.execute<OurLine>(sql`
    select l.journal_entry_id as entry, l.ledger_id as ledger, lg.name, l.amount_cents::text as cents,
      lg.required_purpose as purpose
    from journal_lines l join ledgers lg on lg.id = l.ledger_id
    where l.bank_transaction_id is null and l.journal_entry_id in (${sql.join(
      entryIds.map((id) => sql`${id}`),
      sql`, `,
    )}) order by l.sort_order`);
  const out = new Map<string, OurLine[]>();
  for (const l of res.rows) out.set(l.entry, [...(out.get(l.entry) ?? []), l]);
  return out;
}

async function ruleNames(db: DbOrTx, entryIds: string[]): Promise<Map<string, string>> {
  if (entryIds.length === 0) return new Map();
  const res = await db.execute<{ entry: string; name: string }>(sql`
    select distinct on (a.journal_entry_id) a.journal_entry_id as entry, a.evidence->>'ruleName' as name
    from autocat_results a where a.source = 'rule' and a.journal_entry_id in (${sql.join(
      entryIds.map((id) => sql`${id}`),
      sql`, `,
    )}) order by a.journal_entry_id, a.created_at desc`);
  return new Map(res.rows.map((r) => [r.entry, r.name]));
}

const UNCATEGORIZED = new Set(["uncatInflow", "uncatOutflow"]);

function sourceOf(method: string | null, lines: OurLine[]): OursSource {
  if (lines.length === 0 || lines.every((l) => l.purpose !== null && UNCATEGORIZED.has(l.purpose))) {
    return "uncategorized";
  }
  if (method === "rule") return "rule";
  if (method === "matched") return "transfer";
  if (method === "ai") return "ai";
  return "user";
}

/** The same multiset of non-bank (ledger, amount); our uncategorized, or a ledger the chart lacks, never agrees. */
function agrees(ours: ShadowRow["ours"], mercury: ShadowRow["mercury"]): boolean {
  if (ours.source === "uncategorized" || mercury.ledgers.some((l) => l.ledgerId === null)) return false;
  const key = (l: { ledgerId: string | null; amountCents: Cents }) => `${l.ledgerId} ${l.amountCents}`;
  const [a, b] = [ours.ledgers.map(key).sort(), mercury.ledgers.map(key).sort()];
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

interface Lookups {
  lines: Map<string, OurLine[]>;
  rules: Map<string, string>;
  decisions: Map<string, ShadowDecision>;
  locked: string | null;
}

function toRow(c: Compared, l: Lookups): ShadowRow {
  const mine = c.entry_id ? (l.lines.get(c.entry_id) ?? []) : [];
  const source = sourceOf(c.cat_method, mine);
  const ours = {
    ledgers: mine.map((x) => ({ ledgerId: x.ledger, name: x.name, amountCents: BigInt(x.cents) })),
    source,
    ruleName: c.entry_id && source === "rule" ? (l.rules.get(c.entry_id) ?? null) : null,
  };
  const mercury = {
    ledgers: c.lines.map((x) => ({ ledgerId: x.ledgerId, name: x.ledgerName, amountCents: BigInt(x.amountCents) })),
    method: c.method,
    confidence: c.confidence,
  };
  const amount = c.cents === null ? -mercury.ledgers.reduce((sum, x) => sum + x.amountCents, 0n) : BigInt(c.cents);
  return {
    entryId: c.entry_id,
    date: c.date,
    description: c.description ?? "",
    amountCents: amount,
    locked: c.date !== null && l.locked !== null && c.date <= l.locked,
    ours,
    mercury,
    agree: c.entry_id !== null && agrees(ours, mercury),
    decision: c.entry_id ? (l.decisions.get(c.entry_id) ?? null) : null,
  };
}

function byMethodOf(rows: ShadowRow[]): ShadowReport["byMethod"] {
  const groups = new Map<string, ShadowReport["byMethod"][number]>();
  for (const r of rows) {
    const mercuryMethod = r.mercury.method ?? "unknown";
    const key = `${mercuryMethod}\u0000${r.ours.source}`;
    const g = groups.get(key) ?? { mercuryMethod, oursSource: r.ours.source, n: 0, agree: 0 };
    g.n++;
    if (r.agree) g.agree++;
    groups.set(key, g);
  }
  return [...groups.values()].sort(
    (a, b) => a.mercuryMethod.localeCompare(b.mercuryMethod) || a.oursSource.localeCompare(b.oursSource),
  );
}

async function decisionsOf(db: DbOrTx, companyId: string): Promise<Map<string, ShadowDecision>> {
  const rows = await db.select().from(shadowDecisions).where(eq(shadowDecisions.companyId, companyId));
  return new Map(rows.map((r) => [r.entryId, r.decision]));
}

/** Frozen once Books has ended: on the day a pull saw it end, or on `MERCURY_BOOKS_END` once `today` is past it. */
async function frozenState(db: DbOrTx, companyId: string, today: string) {
  const [state] = await db.select().from(mercurySyncState).where(eq(mercurySyncState.companyId, companyId));
  const frozenOn = state?.booksEndedOn ?? (today > MERCURY_BOOKS_END ? MERCURY_BOOKS_END : null);
  return { frozenOn, pausedMessage: frozenOn ? null : pausedMessageOf(state) };
}

const FILTERS: Record<ShadowFilter, (r: ShadowRow) => boolean> = {
  all: (r) => r.entryId !== null,
  agree: (r) => r.entryId !== null && r.agree,
  disagree: (r) => r.entryId !== null && !r.agree,
  mercuryOnly: (r) => r.entryId === null,
};

/** Our categories against Mercury Books' for synced transactions. Reads only the database. `today` defaults to
 * `localToday()` (a test seam: the route never passes it). */
export async function shadowComparison(
  db: DbOrTx,
  companyId: string,
  opts: { from?: string; to?: string; filter?: ShadowFilter; today?: string },
): Promise<ShadowReport> {
  const compared = await comparedRows(db, companyId, opts);
  const entryIds = compared.flatMap((c) => c.entry_id ?? []);
  const lookups: Lookups = {
    lines: await ourLines(db, entryIds),
    rules: await ruleNames(db, entryIds),
    decisions: await decisionsOf(db, companyId),
    locked: await lockedThrough(db, companyId),
  };
  const all = compared.map((c) => toRow(c, lookups));
  const booked = all.filter((r) => r.entryId !== null);
  const agree = booked.filter((r) => r.agree).length;
  return {
    compared: booked.length,
    agree,
    disagree: booked.length - agree,
    agreementPct: booked.length === 0 ? null : Math.round((agree / booked.length) * 1000) / 10,
    ...(await frozenState(db, companyId, opts.today ?? localToday())),
    byMethod: byMethodOf(booked),
    rows: all.filter(FILTERS[opts.filter ?? "all"]),
  };
}

async function decide(tx: Tx, companyId: string, entryId: string, decision: ShadowDecision, actor: string) {
  const values = { decision, actor: actorId(actor), decidedAt: new Date() };
  await tx
    .insert(shadowDecisions)
    .values({ companyId, entryId, ...values })
    .onConflictDoUpdate({ target: [shadowDecisions.companyId, shadowDecisions.entryId], set: values });
  await writeAudit(tx, companyId, {
    actor,
    action: "mercury.shadow_decision",
    entityType: "journal_entry",
    entityId: entryId,
    after: { decision },
  });
}

/** Mercury's lines for the synced entry's banking id. */
async function mercuryLinesOf(tx: Tx, companyId: string, entryId: string): Promise<CategorizationLine[]> {
  const res = await tx.execute<{ lines: CategorizationLine[] }>(sql`
    select c.lines from mercury_books_categorizations c
    join bank_transactions bt on bt.company_id = c.company_id and bt.ext_bank_id = c.mercury_txn_id
    join journal_lines l on l.bank_transaction_id = bt.id
    where c.company_id = ${companyId} and l.journal_entry_id = ${entryId} limit 1`);
  const row = res.rows[0];
  if (!row) throw new NotFoundError(`Mercury Books has no categorization for entry ${entryId}`);
  return row.lines;
}

/**
 * "Use Mercury's": the entry takes Mercury's lines (`recategorizeEntry`: `CLOSED_PERIOD` on a locked entry; the UI
 * offers the correction dialog instead), and the decision is recorded. `MERCURY_LEDGER_MISSING` when one of
 * Mercury's ledgers isn't in the working chart. Audited.
 */
export async function useMercuryCategorization(db: BooksDb, companyId: string, entryId: string, actor: string) {
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const lines = await mercuryLinesOf(tx, companyId, entryId);
    const missing = lines.find((l) => l.ledgerId === null);
    if (missing) {
      throw new MercuryError("MERCURY_LEDGER_MISSING", `Add "${missing.ledgerName}" to the chart of accounts first`);
    }
    const splits = lines.map((l) => ({ ledgerId: l.ledgerId ?? "", amountCents: BigInt(l.amountCents) }));
    await recategorizeEntry(tx, companyId, entryId, splits, actor);
    await decide(tx, companyId, entryId, "useMercury", actor);
  });
}

/** "Keep ours": records the decision (the row stays a disagreement). Audited. */
export async function keepOurs(db: BooksDb, companyId: string, entryId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    await decide(tx, companyId, entryId, "keepOurs", actor);
  });
}
