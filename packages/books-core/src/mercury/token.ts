import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { and, eq, isNotNull, max, sql } from "drizzle-orm";
import { journalEntries, mercuryBooksCategorizations, mercuryConnections } from "../db/schema.ts";
import { type DbOrTx, writeAudit } from "../ledger/audit.ts";
import { addDays } from "../reports/periods.ts";
import { mercuryTokenAccount, type SecretStore } from "../secret-store/store.ts";
import { createMercuryClient, type MercuryClient } from "./client.ts";
import { assertMercuryCompany, loadMercuryCompany, MercuryError } from "./errors.ts";
import { BANK_CONNECTION_NAME } from "./name.ts";

export type MercuryConnectionStatus =
  | "notConnected"
  | "untested"
  | "connected"
  | "unauthorized"
  | "forbidden"
  | "unreachable";

export interface MercuryConnection {
  /** A token is saved (in the secret store). */
  connected: boolean;
  tokenLast4: string | null;
  /** Set by the last successful connection test. */
  org: { id: string; name: string } | null;
  /** The first day the daily sync owns (the day after the latest Mercury-export entry); null without history. */
  syncStart: string | null;
  status: MercuryConnectionStatus;
  /** What the owner should do about `status`, in plain words; null when nothing is wrong. */
  statusMessage: string | null;
  /** Whether `maslow-books/.env.local` exists (checked by name only; it is never read here). */
  envFileExists: boolean;
  /** Mercury Books categorizations are stored (the comparison stays reachable after the token is removed). */
  hasComparison: boolean;
}

export const UNAUTHORIZED_MESSAGE = `${BANK_CONNECTION_NAME} rejected this token. It may have been deleted after 45 days unused; create a new Read Only token.`;
export const FORBIDDEN_MESSAGE = `This token can't read the accounts. Ask a ${BANK_CONNECTION_NAME} admin for access.`;
export const UNREACHABLE_MESSAGE = `Couldn't reach ${BANK_CONNECTION_NAME}. Check your internet connection and try again.`;

const STATUS_MESSAGES: Partial<Record<MercuryConnectionStatus, string>> = {
  unauthorized: UNAUTHORIZED_MESSAGE,
  forbidden: FORBIDDEN_MESSAGE,
  unreachable: UNREACHABLE_MESSAGE,
};

const TOKEN_PREFIX = "secret-token:";
const PRINTABLE = /^[\x21-\x7E]+$/;

/** Trimmed; `secret-token:…` or at least 20 printable characters, and storable (no quotes or backslashes). */
function cleanToken(raw: string): string {
  const token = raw.trim();
  const shaped = token.startsWith(TOKEN_PREFIX) ? token.length > TOKEN_PREFIX.length : token.length >= 20;
  const storable = PRINTABLE.test(token) && token.length <= 512 && !/["\\]/.test(token);
  if (!shaped || !storable) {
    throw new MercuryError(
      "INVALID_TOKEN",
      "That doesn't look like a Mercury API token. Copy the whole token; it starts with secret-token:",
    );
  }
  return token;
}

/** The day after the latest entry the Mercury export brought in; null when the company has none. */
export async function exportSyncStart(tx: DbOrTx, companyId: string): Promise<string | null> {
  const [row] = await tx
    .select({ latest: max(journalEntries.entryDate) })
    .from(journalEntries)
    .where(and(eq(journalEntries.companyId, companyId), isNotNull(journalEntries.extBooksId)));
  return row?.latest ? addDays(row.latest, 1) : null;
}

type TokenSource = "paste" | "envFile";

async function storeToken(
  db: DbOrTx,
  secrets: SecretStore,
  input: { companyId: string; token: string; source: TokenSource },
  actor: string,
): Promise<{ last4: string }> {
  const { companyId } = input;
  const token = cleanToken(input.token);
  const last4 = token.slice(-4);
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const [existing] = await tx.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, companyId));
    const syncStart = existing?.syncStart ?? (await exportSyncStart(tx, companyId));
    const values = { tokenLast4: last4, connectedAt: sql`now()`, status: "untested", syncStart, updatedAt: sql`now()` };
    await tx
      .insert(mercuryConnections)
      .values({ companyId, ...values })
      .onConflictDoUpdate({ target: mercuryConnections.companyId, set: values });
    await writeAudit(tx, companyId, {
      actor,
      action: "mercury.token_set",
      entityType: "mercury_connection",
      entityId: companyId,
      after: { last4, source: input.source },
    });
    // Last, so a secret store failure rolls the row and its audit back.
    await secrets.set(mercuryTokenAccount(companyId), token);
  });
  return { last4 };
}

/** Saves a pasted token in the secret store; the table and audit keep only its last 4. Working companies only. */
export function saveMercuryToken(
  db: DbOrTx,
  secrets: SecretStore,
  companyId: string,
  token: string,
  actor: string,
): Promise<{ last4: string }> {
  return storeToken(db, secrets, { companyId, token, source: "paste" }, actor);
}

/** `MERCURY_API_TOKEN`'s value from env-file text, quotes stripped; null when the key is absent or empty. */
function tokenLine(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?MERCURY_API_TOKEN\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const value = (m[1] ?? "").replace(/^(["'])(.*)\1$/, "$2");
    return value === "" ? null : value;
  }
  return null;
}

/**
 * Moves the token from an env file (the server's fixed `maslow-books/.env.local`, never a request parameter) into
 * the secret store: only the `MERCURY_API_TOKEN=` line is used. Missing file or key → `ENV_TOKEN_NOT_FOUND`.
 */
export async function importTokenFromEnvFile(
  db: DbOrTx,
  secrets: SecretStore,
  companyId: string,
  envPath: string,
  actor: string,
): Promise<{ last4: string }> {
  await assertMercuryCompany(db, companyId);
  const text = await readFile(envPath, "utf8").catch(() => null);
  const token = text === null ? null : tokenLine(text);
  if (token === null) {
    throw new MercuryError("ENV_TOKEN_NOT_FOUND", "No MERCURY_API_TOKEN was found in maslow-books/.env.local");
  }
  return storeToken(db, secrets, { companyId, token, source: "envFile" }, actor);
}

/** Deletes the token from the secret store and forgets its last 4; the org and sync start stay. */
export async function removeMercuryToken(
  db: DbOrTx,
  secrets: SecretStore,
  companyId: string,
  actor: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const [existing] = await tx.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, companyId));
    if (existing) {
      await tx
        .update(mercuryConnections)
        .set({ tokenLast4: null, status: "notConnected", updatedAt: sql`now()` })
        .where(eq(mercuryConnections.companyId, companyId));
    }
    await writeAudit(tx, companyId, {
      actor,
      action: "mercury.token_removed",
      entityType: "mercury_connection",
      entityId: companyId,
      before: { last4: existing?.tokenLast4 ?? null },
    });
    await secrets.delete(mercuryTokenAccount(companyId));
  });
}

const STATUSES: readonly string[] = [
  "notConnected",
  "untested",
  "connected",
  "unauthorized",
  "forbidden",
  "unreachable",
] satisfies MercuryConnectionStatus[];
const isStatus = (s: string): s is MercuryConnectionStatus => STATUSES.includes(s);

/** The connection as stored. Reads only the database (and checks `envFilePath` exists): never calls Mercury. */
export async function getMercuryConnection(
  db: DbOrTx,
  companyId: string,
  opts: { envFilePath?: string } = {},
): Promise<MercuryConnection> {
  const [row] = await db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, companyId));
  const status: MercuryConnectionStatus = row && isStatus(row.status) ? row.status : "notConnected";
  const [compared] = await db
    .select({ id: mercuryBooksCategorizations.mercuryTxnId })
    .from(mercuryBooksCategorizations)
    .where(eq(mercuryBooksCategorizations.companyId, companyId))
    .limit(1);
  return {
    connected: Boolean(row?.tokenLast4),
    tokenLast4: row?.tokenLast4 ?? null,
    org: row?.orgId && row.orgName ? { id: row.orgId, name: row.orgName } : null,
    syncStart: row?.syncStart ?? null,
    status,
    statusMessage: STATUS_MESSAGES[status] ?? null,
    envFileExists: opts.envFilePath ? existsSync(opts.envFilePath) : false,
    hasComparison: compared !== undefined,
  };
}

/**
 * A client carrying the company's saved token; `NOT_CONNECTED` (before any call to Mercury) when there is none.
 * The token stays inside the client: callers never see it.
 */
export async function mercuryClientFor(
  secrets: SecretStore,
  companyId: string,
  opts: { baseUrl: string; fetch?: typeof fetch },
): Promise<MercuryClient> {
  const token = await secrets.get(mercuryTokenAccount(companyId));
  if (token === null) throw new MercuryError("NOT_CONNECTED", "Add a Mercury token first");
  return createMercuryClient({ baseUrl: opts.baseUrl, token, fetch: opts.fetch });
}
