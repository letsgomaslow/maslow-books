/** What a person may do in one business, lowest first. */
export const ROLES = ["viewer", "bookkeeper", "accountant", "owner"] as const;
export type Role = (typeof ROLES)[number];

/** Whether `role` is `min` or above. A value that isn't a role (a missing one, a typo) is never enough. */
export function roleAtLeast(role: Role, min: Role): boolean {
  const need = ROLES.indexOf(min);
  return need >= 0 && ROLES.indexOf(role) >= need;
}

export type RoleErrorCode =
  | "ROLE_NOT_ALLOWED"
  /** The work would post or remove a prior-period correction, which takes an accountant or the owner. */
  | "PRIOR_PERIOD_NOT_ALLOWED";

/** The caller's role is too low for this (HTTP 403). */
export class RoleError extends Error {
  readonly code: RoleErrorCode;
  constructor(code: RoleErrorCode, message: string) {
    super(message);
    this.name = "RoleError";
    this.code = code;
  }
}

export interface PriorPeriodOptions {
  /** `false` for a caller below accountant: work that would post or remove a prior-period correction is refused. */
  allowPriorPeriod?: boolean;
}

/** Called where the work turns out to post or remove a prior-period correction, before anything is written. */
export function assertPriorPeriodAllowed({ allowPriorPeriod = true }: PriorPeriodOptions): void {
  if (allowPriorPeriod) return;
  throw new RoleError(
    "PRIOR_PERIOD_NOT_ALLOWED",
    "Only an accountant or the owner can post or undo a correction for a closed month.",
  );
}
