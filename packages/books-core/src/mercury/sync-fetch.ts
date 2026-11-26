// Internal to the sync: which accounts it reads, the window it asks Mercury for, and where each transaction books.
import { and, eq, inArray, max, sql } from "drizzle-orm";
import { businessDaysBetween } from "../dates.ts";
import { mercuryTransactions } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { type Cents, fromCents } from "../money.ts";
import { addDays } from "../reports/periods.ts";
import type { MercuryAccountRow, MercuryTransaction } from "./accounts.ts";
import { fetchMercuryTransactions } from "./accounts.ts";
import type { CardSign } from "./card-sign.ts";
import { MercuryApiError, type MercuryClient } from "./client.ts";
import { snapshotOf, type TxnSnapshot } from "./snapshots.ts";

/** An account the sync posts from: mapped, with a confirmed sign. */
export interface ReadyAccount {
  row: MercuryAccountRow;
  sourceAccountId: string;
  sign: CardSign;
}

/** A transaction Mercury listed that the sync can't place: several card accounts could own it. */
export interface Unplaced {
  txn: MercuryTransaction;
  fetchedFrom: string;
  reason: string;
}

export interface Fetched {
  snapshots: TxnSnapshot[];
  unplaced: Unplaced[];
  /** Transactions read per account they book to. */
  fetched: Map<string, number>;
}

/**
 * `from = max(floor, the account's latest posted date − 30 days)`, the floor being `syncStart − 14 days` (ruling P14 on
 * the brief's window) unless the caller gives one (an account seeded from a Mercury statement: the day after it).
 */
export async function windowStart(
  db: DbOrTx,
  companyId: string,
  accountId: string,
  syncStart: string,
  floorOverride?: string,
): Promise<string> {
  const [row] = await db
    .select({ latest: max(sql<string>`(${mercuryTransactions.postedAt} at time zone 'UTC')::date::text`) })
    .from(mercuryTransactions)
    .where(
      and(
        eq(mercuryTransactions.companyId, companyId),
        eq(sql`coalesce(${mercuryTransactions.cardId}, ${mercuryTransactions.mercuryAccountId})`, accountId),
        inArray(mercuryTransactions.state, ["posted", "reviewNeeded"]),
      ),
    );
  const floor = floorOverride ?? addDays(syncStart, -14);
  const recent = row?.latest ? addDays(row.latest, -30) : null;
  return recent && recent > floor ? recent : floor;
}

/** A transaction the last run saw pending under an account. */
export interface Waiting {
  id: string;
  amountCents: Cents;
}

/**
 * A transaction the last run saw pending and neither read returns now (it was cancelled, or posted outside the
 * window): read by id; one Mercury no longer has is cancelled.
 */
async function lookUp(client: MercuryClient, account: string, w: Waiting): Promise<MercuryTransaction> {
  try {
    const got = await client.get<MercuryTransaction | { transaction?: MercuryTransaction }>(
      `/account/${encodeURIComponent(account)}/transaction/${encodeURIComponent(w.id)}`,
    );
    const txn = "transaction" in got && got.transaction ? got.transaction : (got as MercuryTransaction);
    if (txn.id === w.id) return txn;
  } catch (e) {
    if (!(e instanceof MercuryApiError) || e.code !== "NOT_FOUND") throw e;
  }
  return { id: w.id, accountId: account, amount: fromCents(w.amountCents), status: "cancelled" };
}

/** Two reads, unioned by id: posted in the window, and everything still pending; then the pending ones that left. */
async function readAccount(client: MercuryClient, id: string, from: string, today: string, waiting: Waiting[]) {
  const posted = await fetchMercuryTransactions(client, id, { postedStart: from, postedEnd: today });
  const pending = await fetchMercuryTransactions(client, id, { "status[]": "pending" });
  const byId = new Map([...posted, ...pending].map((t) => [t.id, t]));
  for (const w of waiting) if (!byId.has(w.id)) byId.set(w.id, await lookUp(client, id, w));
  return byId;
}

const isCardKind = (t: MercuryTransaction): boolean => (t.kind ?? "").startsWith("creditCard");

interface Routing {
  ready: Map<string, ReadyAccount>;
  /** Mapped credit accounts (ready or not): a card row Mercury lists under checking books to the only one. */
  cards: MercuryAccountRow[];
}

/**
 * Where a transaction listed under `from` books: its own account; a card row under a depository account goes to the
 * only mapped card (nowhere while that card isn't ready: a paused account never posts), or is unplaced when several
 * cards could own it. Rows naming another account belong to that account's own read.
 */
function placeOf(t: MercuryTransaction, from: ReadyAccount, r: Routing): string | Unplaced | null {
  const card = isCardKind(t) && from.row.source === "accounts";
  if (t.accountId && t.accountId !== from.row.mercuryAccountId && !card) return null;
  if (!card) return from.row.mercuryAccountId;
  if (r.cards.length > 1) {
    return { txn: t, fetchedFrom: from.row.mercuryAccountId, reason: "Couldn't tell which card account" };
  }
  const only = r.cards[0];
  return only && r.ready.has(only.mercuryAccountId) ? only.mercuryAccountId : null;
}

export interface FetchInput {
  accounts: ReadyAccount[];
  cards: MercuryAccountRow[];
  windows: Map<string, string>;
  /**
   * Per seeded account, the first day it books (the day after its seeded opening): an earlier row is already in the
   * opening, wherever Mercury listed it (a card row under checking reads in checking's window).
   */
  floors?: Map<string, string>;
  /** Per account Mercury listed them under: transactions the last run saw pending. */
  waiting: Map<string, Waiting[]>;
  today: string;
}

/** Every ready account's transactions as snapshots, each placed on the account it books to (cards first by id). */
export async function fetchSnapshots(client: MercuryClient, input: FetchInput): Promise<Fetched> {
  const routing: Routing = {
    ready: new Map(input.accounts.map((a) => [a.row.mercuryAccountId, a])),
    cards: input.cards,
  };
  const byId = new Map<string, TxnSnapshot>();
  const unplaced = new Map<string, Unplaced>();
  // Card accounts first, so a card's own listing wins over the same id routed from checking.
  const order = [...input.accounts].sort(
    (a, b) => Number(b.row.source === "credit") - Number(a.row.source === "credit"),
  );
  for (const a of order) {
    const from = input.windows.get(a.row.mercuryAccountId) ?? input.today;
    const waiting = input.waiting.get(a.row.mercuryAccountId) ?? [];
    for (const t of (await readAccount(client, a.row.mercuryAccountId, from, input.today, waiting)).values()) {
      if (byId.has(t.id)) continue;
      const place = placeOf(t, a, routing);
      if (place === null) continue;
      if (typeof place !== "string") {
        unplaced.set(t.id, place);
        continue;
      }
      const target = routing.ready.get(place);
      const snap = target && snapshotOf(t, { fetchedFrom: a.row.mercuryAccountId, bookTo: place, sign: target.sign });
      const floor = input.floors?.get(place);
      if (snap && !(floor && snap.postedDate && snap.postedDate < floor)) byId.set(t.id, snap);
    }
  }
  const snapshots = linkTransfers([...byId.values()], input.accounts);
  const fetched = new Map<string, number>();
  for (const s of snapshots) fetched.set(s.bookTo, (fetched.get(s.bookTo) ?? 0) + 1);
  return { snapshots, unplaced: [...unplaced.values()], fetched };
}

/**
 * Mercury's links made two-way (A lists B, so B is linked to A), plus a counterparty that is another synced Mercury
 * account with an equal and opposite amount within 5 business days: both are treated as Mercury's own pair.
 */
export function linkTransfers(snaps: TxnSnapshot[], accounts: ReadyAccount[]): TxnSnapshot[] {
  const links = new Map(snaps.map((s) => [s.mercuryId, new Set(s.related)]));
  const link = (a: string, b: string) => {
    links.get(a)?.add(b);
    links.get(b)?.add(a);
  };
  for (const s of snaps) for (const r of s.related) if (links.has(r)) link(s.mercuryId, r);
  const names = new Map(accounts.map((a) => [a.row.name.trim().toLowerCase(), a.row.mercuryAccountId]));
  for (const s of snaps) {
    const other = names.get(s.counterpartyName?.trim().toLowerCase() ?? "");
    if (!other || other === s.bookTo || !s.postedDate) continue;
    const pair = snaps.find(
      (u) =>
        u.bookTo === other &&
        u.booksCents === -s.booksCents &&
        u.postedDate !== null &&
        businessDaysBetween(u.postedDate, s.postedDate ?? "") <= 5 &&
        (links.get(u.mercuryId)?.size ?? 0) === 0,
    );
    if (pair && (links.get(s.mercuryId)?.size ?? 0) === 0) link(s.mercuryId, pair.mercuryId);
  }
  return snaps.map((s) => ({ ...s, related: [...(links.get(s.mercuryId) ?? [])].sort() }));
}
