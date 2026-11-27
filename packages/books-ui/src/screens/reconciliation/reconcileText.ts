import type {
  ReconcilePeriodStatus,
  ReconcileStatementSource,
  ReconcileSuspectKind,
  ReconciliationPeriod,
} from "../../api/types";
import { formatCents } from "../../format/money";

/** A period's status in words (the dot beside it is decoration only). */
export const STATUS_TEXT: Record<ReconcilePeriodStatus, string> = {
  reconciled: "Reconciled",
  stale: "Changed since reconciled",
  ready: "Matches your statement",
  different: "Doesn't match your bank",
  noStatement: "No statement yet",
  nothingToReconcile: "Nothing to reconcile",
};

/** A period Sync marked because it matches the bank to the cent (spec §5.4). */
export const MARKED_BY_SYNC = "Matches the bank ✓ (marked by Sync)";

/** The summary's status line: a period Sync marked says so; any other in its status's words. */
export const periodStatusText = (p: ReconciliationPeriod): string =>
  p.status === "reconciled" && p.reconciledBy === "sync" ? MARKED_BY_SYNC : STATUS_TEXT[p.status];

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

/** `1 statement`, `12 statements`. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
