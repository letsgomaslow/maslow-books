// A Mercury banking transaction as the sync keeps it: the fields it reads, the books' amount and date, and a content
// hash that says whether anything that matters changed since the last run.
import { createHash } from "node:crypto";
import { type Cents, formatCents, toCents } from "../money.ts";
import type { MercuryTransaction } from "./accounts.ts";
import type { CardSign } from "./card-sign.ts";

export interface TxnSnapshot {
  mercuryId: string;
  /** The Mercury account the transaction came back under. */
  fetchedFrom: string;
  /** The Mercury account it is booked to (a card row Mercury lists under checking is routed to the card). */
  bookTo: string;
  kind: string | null;
  status: string;
  /** As Mercury sends it. */
  amountCents: Cents;
  /** In the books' terms: Mercury's amount with the account's confirmed sign. */
  booksCents: Cents;
  postedAt: string | null;
  /** The UTC calendar date of `postedAt`. */
  postedDate: string | null;
  createdAt: string | null;
  counterpartyName: string | null;
  bankDescription: string | null;
  note: string | null;
  description: string;
  /** Mercury ids of the transactions Mercury links to this one. */
  related: string[];
  contentHash: string;
}

export interface SnapshotPlacement {
  fetchedFrom: string;
  bookTo: string;
  sign: CardSign;
}

/** The UTC date of a full ISO timestamp (a date-only string is never parsed). */
export function utcDate(timestamp: string): string | null {
  const ms = Date.parse(timestamp);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10);
}

function centsOf(amount: unknown): Cents | null {
  if (typeof amount !== "number" || !Number.isFinite(amount)) return null;
  try {
    return toCents(amount);
  } catch {
    return null;
  }
}

const clean = (s: string | null | undefined): string | null => (s?.trim() ? s.trim() : null);

function relatedIds(t: MercuryTransaction): string[] {
  const ids = (t.relatedTransactions ?? []).map((r) => (typeof r === "string" ? r : (r?.id ?? "")));
  return [...new Set(ids.filter((id) => id !== ""))].sort();
}

/** What the hash covers: status, amount, posted date and the description the books use (never the note). */
function hashOf(s: Omit<TxnSnapshot, "contentHash">): string {
  const key = JSON.stringify([s.status, s.amountCents.toString(), s.postedDate, s.description, s.bookTo]);
  return createHash("sha256").update(key).digest("hex");
}

/** The sync's view of one transaction; null when its amount can't be read (it is then left alone, never posted). */
export function snapshotOf(t: MercuryTransaction, place: SnapshotPlacement): TxnSnapshot | null {
  const amountCents = centsOf(t.amount);
  if (amountCents === null || !t.id) return null;
  const postedAt = clean(t.postedAt);
  const counterpartyName = clean(t.counterpartyName);
  const bankDescription = clean(t.bankDescription);
  const base = {
    mercuryId: t.id,
    fetchedFrom: place.fetchedFrom,
    bookTo: place.bookTo,
    kind: clean(t.kind),
    status: clean(t.status) ?? "pending",
    amountCents,
    booksCents: place.sign === "flipped" ? -amountCents : amountCents,
    postedAt,
    postedDate: postedAt ? utcDate(postedAt) : null,
    createdAt: clean(t.createdAt),
    counterpartyName,
    bankDescription,
    note: clean(t.note),
    description: counterpartyName ?? bankDescription ?? "Mercury transaction",
    related: relatedIds(t),
  };
  return { ...base, contentHash: hashOf(base) };
}

/** `-$12.00`, for what the owner reads about a change. */
export const money = (c: Cents): string => (c < 0n ? `-$${formatCents(-c)}` : `$${formatCents(c)}`);
