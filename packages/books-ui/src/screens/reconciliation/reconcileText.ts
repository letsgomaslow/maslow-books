import type {
  ReconcilePeriodStatus,
  ReconcileStatementSource,
  ReconcileSuspectKind,
  ReconciliationPeriod,
} from "../../api/types";
import { BANK_CONNECTION_NAME } from "../../format/bankName";
import { formatCents, toBigCents } from "../../format/money";

/** A period's status in words (the dot beside it is decoration only). */
export const STATUS_TEXT: Record<ReconcilePeriodStatus, string> = {
  reconciled: "Matches the bank",
  stale: "Changed since it matched the bank",
  ready: "Matches your statement",
  different: "Doesn't match the bank",
  noStatement: "No statement yet",
  nothingToReconcile: "Nothing to check",
};

/** A period Sync marked because it matches the bank to the cent (spec §5.4). */
export const MARKED_BY_SYNC = "Matches the bank ✓ (marked by Sync)";

/** The summary's status line: a period Sync marked says so; any other in its status's words. */
export const periodStatusText = (p: ReconciliationPeriod): string =>
  p.status === "reconciled" && p.reconciledBy === "sync" ? MARKED_BY_SYNC : STATUS_TEXT[p.status];

export const SOURCE_TEXT: Record<ReconcileStatementSource, string> = {
  mercury: `From ${BANK_CONNECTION_NAME}`,
  file: "From a statement file",
  typed: "Typed in",
};

/**
 * "{bank} says 700.00 · your books say 720.00 · 20.00 apart" (A11): who says what, and how far apart. A statement
 * the bank connection brought in is named by it; one from a file or typed in is just "the statement".
 */
function differenceLine(p: ReconciliationPeriod): string {
  if (!p.statement || p.differenceCents === null) return "The books and the statement don't agree.";
  const apart = toBigCents(p.differenceCents);
  const speaker = p.statement.source === "mercury" ? BANK_CONNECTION_NAME : "The statement";
  return `${speaker} says ${formatCents(p.statement.endingCents)} · your books say ${formatCents(p.ledgerCents)} · ${formatCents(apart < 0n ? -apart : apart)} apart`;
}

/** What the period's numbers show, as evidence. */
export function statusDetail(p: ReconciliationPeriod): string {
  switch (p.status) {
    case "reconciled":
      return "Marked as matching the bank. The books and the statement still agree.";
    case "stale":
      return "The books or the statement changed after it was marked as matching the bank, so the mark no longer holds.";
    case "ready":
      return "The books agree with the statement to the cent.";
    case "different":
      return differenceLine(p);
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

/** The status that needs the owner first: a period changed since it matched, differing, without a statement, or ready. */
const NEEDS_OWNER: ReadonlySet<ReconcilePeriodStatus> = new Set(["stale", "different", "noStatement", "ready"]);

/** The period the screen opens on: the first that needs the owner, else the latest. */
export const defaultPeriod = (periods: ReconciliationPeriod[]): ReconciliationPeriod | undefined =>
  periods.find((p) => NEEDS_OWNER.has(p.status)) ?? periods.at(-1);

/** `1 statement`, `12 statements`. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
