import { randomBytes } from "node:crypto";

/**
 * Opaque, random stand-ins for an EIN Mercury suggested (ruling P18): the browser sees only the masked EIN and the
 * token; the server keeps the value in memory for 10 minutes, bound to one company.
 */
export interface EinTokens {
  issue(companyId: string, ein: string): string;
  /** The EIN behind `token` for this company, or null (unknown, expired, or another company's). */
  redeem(companyId: string, token: string | null | undefined): string | null;
}

const TTL_MS = 10 * 60_000;

export function createEinTokens(now: () => number = Date.now): EinTokens {
  const held = new Map<string, { companyId: string; ein: string; expiresAt: number }>();
  const purge = () => {
    for (const [token, entry] of held) if (entry.expiresAt <= now()) held.delete(token);
  };
  return {
    issue(companyId, ein) {
      purge();
      const token = randomBytes(24).toString("base64url");
      held.set(token, { companyId, ein, expiresAt: now() + TTL_MS });
      return token;
    },
    redeem(companyId, token) {
      purge();
      const entry = token ? held.get(token) : undefined;
      return entry && entry.companyId === companyId ? entry.ein : null;
    },
  };
}
