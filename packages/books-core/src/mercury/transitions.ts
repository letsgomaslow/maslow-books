// What a sync run does with each transaction, from what it saw last time and what Mercury says now. Pure: the sync
// applies the result. Idempotent by construction: an unchanged content hash does nothing.
import type { mercuryTransactions } from "../db/schema.ts";
import type { Cents } from "../money.ts";
import { money, type TxnSnapshot } from "./snapshots.ts";

export type MercuryTxnState = (typeof mercuryTransactions.state.enumValues)[number];

/** What the sync stored about a transaction it has seen before. */
export interface KnownTxn {
  state: MercuryTxnState;
  contentHash: string;
  /** The staged row carrying it (state `staged`). */
  importRowId: string | null;
  /**
   * The books' copy (posted, or the existing transaction it duplicates): amount and date as booked. The date is null
   * for a duplicate of an export row: Mercury Books dates its entries its own way, so only amount and status compare.
   */
  booked: { amountCents: Cents; date: string | null } | null;
  /** While `reviewNeeded`: the state it returns to once Mercury and the books agree again. */
  settled: MercuryTxnState | null;
}

/** One thing Mercury changed after the transaction reached the books, in the owner's words. */
export interface SyncChange {
  field: "amount" | "date" | "status";
  from: string;
  to: string;
}

export type Transition =
  | { kind: "none" }
  /** Store it without staging; a staged copy (`unstageRowId`) is set aside. */
  | { kind: "record"; state: "pending" | "cancelled"; unstageRowId: string | null }
  /** Stage it for posting; a stale staged copy (`unstageRowId`) is set aside first. */
  | { kind: "stage"; unstageRowId: string | null }
  /** Store the new snapshot only. */
  | { kind: "refresh"; state: MercuryTxnState }
  /** It changed after it reached the books: the owner decides (never a silent edit). */
  | { kind: "changed"; changes: SyncChange[] };

const DEAD = new Set(["cancelled", "failed", "blocked", "reversed"]);

/** Before anything is in the books: sent with a posted date stages, dead statuses cancel, the rest waits. */
function beforeBooks(snap: TxnSnapshot, unstageRowId: string | null): Transition {
  if (DEAD.has(snap.status)) return { kind: "record", state: "cancelled", unstageRowId };
  if (snap.status === "sent" && snap.postedDate) return { kind: "stage", unstageRowId };
  return { kind: "record", state: "pending", unstageRowId };
}

/** How Mercury's transaction now differs from the books' copy: amount, date, and a status that is no longer sent. */
export function changesOf(
  booked: NonNullable<KnownTxn["booked"]>,
  snap: Pick<TxnSnapshot, "booksCents" | "postedDate" | "status">,
): SyncChange[] {
  const changes: SyncChange[] = [];
  if (snap.booksCents !== booked.amountCents) {
    changes.push({ field: "amount", from: money(booked.amountCents), to: money(snap.booksCents) });
  }
  if (snap.postedDate && booked.date !== null && snap.postedDate !== booked.date) {
    changes.push({ field: "date", from: booked.date, to: snap.postedDate });
  }
  if (snap.status !== "sent") changes.push({ field: "status", from: "sent", to: snap.status });
  return changes;
}

export function transition(known: KnownTxn | null, snap: TxnSnapshot): Transition {
  if (known && known.contentHash === snap.contentHash) return { kind: "none" };
  if (!known || known.state === "pending" || known.state === "cancelled") return beforeBooks(snap, null);
  if (known.state === "staged") return beforeBooks(snap, known.importRowId);
  if (!known.booked) return { kind: "refresh", state: known.state };
  const changes = changesOf(known.booked, snap);
  if (changes.length > 0) return { kind: "changed", changes };
  return { kind: "refresh", state: known.state === "reviewNeeded" ? (known.settled ?? "posted") : known.state };
}
