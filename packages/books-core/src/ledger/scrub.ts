// Internal: a failed query's error lists its parameters (a full EIN or TIN), so it never travels as is.

/** Rethrows `e` as a plain error carrying only Postgres's error code: no message, parameters or cause of its own. */
export function rethrowWithoutParams(e: unknown, what: string): never {
  const cause = e instanceof Error ? e.cause : undefined;
  const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "unknown";
  throw new Error(`Could not save ${what} (database error ${code})`);
}
