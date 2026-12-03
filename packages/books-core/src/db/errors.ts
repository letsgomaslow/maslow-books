/** Postgres codes for losing to another writer: a deadlock, a serialization failure, a lock timeout. */
const CONFLICTS = new Set(["40P01", "40001", "55P03"]);

/**
 * Whether the database gave this work up because someone else was changing the same rows. Its transaction was rolled
 * back, so trying again is safe. The code is looked for along `cause` (at most 5 deep), because drizzle wraps the
 * driver's error.
 */
export function dbConflict(e: unknown): boolean {
  let current = e;
  for (let depth = 0; depth <= 5 && typeof current === "object" && current !== null; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (typeof code === "string" && CONFLICTS.has(code)) return true;
    current = cause;
  }
  return false;
}
