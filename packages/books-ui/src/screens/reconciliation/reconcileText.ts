import type {
  MercuryAccount,
  ReconcilePeriodStatus,
  ReconcileStatementSource,
  ReconcileSuspectKind,
  ReconciliationPeriod,
  StatementHistoryResult,
} from "../../api/types";
import { formatCents, toBigCents } from "../../format/money";

/** A period's status in words (the dot beside it is decoration only). */
export const STATUS_TEXT: Record<ReconcilePeriodStatus, string> = {
  reconciled: "Reconciled",
  stale: "Changed since reconciled",
  ready: "Matches your statement",
  different: "Doesn't match your bank",
  noStatement: "No statement yet",
  nothingToReconcile: "Nothing to reconcile",
};

export const SOURCE_TEXT: Record<ReconcileStatementSource, string> = {
  mercury: "From Mercury",
  file: "From a statement file",
  typed: "Typed in",
};

/** What the period's numbers show, as evidence. */
export function statusDetail(p: ReconciliationPeriod): string {
  switch (p.status) {
    case "reconciled":
      return "Marked reconciled. The books and the statement still agree.";
    case "stale":
      return "The books or the statement changed after it was marked reconciled, so the mark no longer holds.";
    case "ready":
      return "The books agree with the statement to the cent.";
    case "different":
      return `The books and the statement differ by ${formatCents(p.differenceCents ?? "0")}.`;
    case "noStatement":
      return "There's no statement balance for this period yet.";
    case "nothingToReconcile":
      return "No activity and a zero balance in this period.";
  }
}

export const SUSPECT_TEXT: Record<ReconcileSuspectKind, string> = {
  duplicate: "Possible duplicate: the same amount booked twice within 3 days",
  signFlip: "Booking this row with the opposite sign would account for the whole difference",
  equalsDifference: "Same size as the difference",
};

/** The status that needs the owner first: a period changed since reconciled, differing, unstatemented or ready. */
const NEEDS_OWNER: ReadonlySet<ReconcilePeriodStatus> = new Set(["stale", "different", "noStatement", "ready"]);

/** The period the screen opens on: the first that needs the owner, else the latest. */
export const defaultPeriod = (periods: ReconciliationPeriod[]): ReconciliationPeriod | undefined =>
  periods.find((p) => NEEDS_OWNER.has(p.status)) ?? periods.at(-1);

/** Mark reconciled needs a statement and a difference of exactly zero: only a `ready` period has both unmarked. */
export const canMark = (p: ReconciliationPeriod): boolean =>
  p.status === "ready" && p.differenceCents !== null && toBigCents(p.differenceCents) === 0n;

/** What a statement load did, grouped for the owner. */
export interface StatementLoadGroups {
  stored: { name: string; stored: number }[];
  /** Mercury lists them and they aren't mapped yet (by Mercury's name). */
  needsMapping: string[];
  /** The books' Mercury accounts no Mercury account maps or points to (closed, or gone from Mercury). */
  closed: string[];
  /** Mapped accounts whose sign hasn't been checked yet. */
  signUnconfirmed: string[];
  /** Mapped accounts a check couldn't decide: checking again alone won't change them (see `signOutcome`). */
  signUndecided: string[];
}

/**
 * Splits a load's skipped accounts (copy run 2): the unmapped accounts Mercury still lists come from Mercury's own
 * list; a books account whose id no Mercury account maps or suggests, or that Mercury no longer lists, is closed. A
 * books account an unmapped Mercury account suggests is the same account as that one, so it is listed once.
 */
export function statementLoadGroups(result: StatementHistoryResult, mercury: MercuryAccount[]): StatementLoadGroups {
  const active = mercury.filter((m) => !m.ignored);
  const pointedTo = new Set<string>();
  for (const m of active) {
    if (m.sourceAccountId) pointedTo.add(m.sourceAccountId);
    if (m.proposal && "sourceAccountId" in m.proposal) pointedTo.add(m.proposal.sourceAccountId);
  }
  const named = (skip: string) => result.accounts.filter((a) => a.skipped === skip);
  const undecided = new Set(
    active.flatMap((m) =>
      m.mapping !== null && m.syncState === "paused" && m.sourceAccountId ? [m.sourceAccountId] : [],
    ),
  );
  const unsigned = named("signUnconfirmed");
  const closedOnes = [
    ...named("notMapped").filter((a) => a.sourceAccountId !== null && !pointedTo.has(a.sourceAccountId)),
    ...named("notListed"),
  ];
  return {
    stored: result.accounts.filter((a) => a.skipped === null).map((a) => ({ name: a.name, stored: a.stored })),
    needsMapping: active.filter((m) => m.mapping === null).map((m) => m.name),
    closed: closedOnes.map((a) => a.name),
    signUnconfirmed: unsigned.filter((a) => !undecided.has(a.sourceAccountId ?? "")).map((a) => a.name),
    signUndecided: unsigned.filter((a) => undecided.has(a.sourceAccountId ?? "")).map((a) => a.name),
  };
}

/** `1 statement`, `12 statements`. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Why a sign check couldn't decide, from the engine's stored evidence, and what would let a later check decide. */
export interface SignOutcome {
  headline: string;
  /** The engine's own findings, one per method. */
  evidence: string[];
  /** What would make a later check give a different answer (evidence, not advice). */
  next: string;
}

const sentence = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);

/**
 * A checked account whose sign is still unknown (`paused`): no evidence at all, too little overlap (fewer than 3
 * shared transactions, nothing against it), or evidence that points both ways. Null for any other state.
 */
export function signOutcome(a: MercuryAccount): SignOutcome | null {
  if (a.syncState !== "paused") return null;
  const found = a.cardSignEvidence ?? [];
  const evidence = found.map((e) => sentence(e.detail));
  const overlapNeeded =
    "A check can only decide once at least 3 of its transactions are both in Mercury and in your books";
  if (found.length === 0) {
    return {
      headline: "Nothing to check against yet",
      evidence: [
        "None of Mercury's recent transactions for this account are in your books, and it has no closed statement to tie out.",
      ],
      next: `${overlapNeeded}, or once it has a closed statement.`,
    };
  }
  if (found.every((e) => e.method === "overlap" && e.agreeing === e.matches && e.matches < 3)) {
    return { headline: "Too few shared transactions to decide", evidence, next: `${overlapNeeded}.` };
  }
  return {
    headline: "The evidence points both ways",
    evidence,
    next: "Checking again gives the same answer until the transactions in your books or Mercury's statement for this account change. Settings lists the same evidence.",
  };
}
