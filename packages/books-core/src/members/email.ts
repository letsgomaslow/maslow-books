/**
 * An address as stored and compared: trimmed, A–Z made lower case. Only those, because `toLowerCase` also turns other
 * letters into plain ones (the Kelvin sign into k), and two different mailboxes must never match.
 */
export const normalizeEmail = (email: string): string =>
  email.trim().replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** Each address normalized, without empty ones. */
export const normalizeEmails = (emails: readonly string[]): string[] =>
  emails.map(normalizeEmail).filter((e) => e !== "");
