// Which Mercury account syncs into which source account. Nothing syncs until a mapping is confirmed (auto or user)
// and the account's amount sign is confirmed (card-sign.ts).
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import {
  accountClass,
  createSourceAccount,
  listSourceAccounts,
  type SourceAccountKind,
  type SourceAccountView,
} from "../accounts/source-accounts.ts";
import { localToday } from "../dates.ts";
import { bankTransactions, mercuryAccounts } from "../db/schema.ts";
import { type DbOrTx, type Tx, writeAudit } from "../ledger/audit.ts";
import { NotFoundError } from "../ledger/errors.ts";
import { addDays } from "../reports/periods.ts";
import type { CardSign, CardSignEvidence } from "./card-sign.ts";
import { MercuryApiError, type MercuryClient, type MercuryQuery } from "./client.ts";
import { assertMercuryCompany, loadMercuryCompany, MercuryError } from "./errors.ts";
import { BANK_CONNECTION_NAME } from "./name.ts";
import type { MercuryDepositoryAccount } from "./org.ts";

/** A banking transaction (`GET /transactions`): the fields Maslow Books reads. `amount` is in dollars. */
export interface MercuryTransaction {
  id: string;
  accountId?: string | null;
  amount: number;
  kind?: string | null;
  status?: string | null;
  postedAt?: string | null;
  createdAt?: string | null;
  counterpartyName?: string | null;
  bankDescription?: string | null;
  note?: string | null;
  externalMemo?: string | null;
  /** Mercury's own links to other transactions (the other side of a transfer): ids, or objects with an id. */
  relatedTransactions?: (string | { id?: string | null })[] | null;
}

/** A credit account as `GET /credit` lists it. */
export interface MercuryCreditAccount {
  id: string;
  name?: string | null;
  nickname?: string | null;
  status?: string | null;
  kind?: string | null;
  accountNumber?: string | null;
}

export type MercuryAccountSource = "accounts" | "credit";

/** Confirm a mapping: an existing source account, a new one, or "Don't sync". */
export type MercuryMappingChoice =
  | { sourceAccountId: string }
  | { create: { name: string; kind: SourceAccountKind } }
  | { ignore: true };

/** What to offer while unmapped: a suggested source account, or a new account (kind null: ask the owner). */
export type MercuryMappingProposal =
  | { sourceAccountId: string }
  | { create: { name: string; kind: SourceAccountKind | null } };

/** `ready` is the only state the sync posts from. */
export type MercurySyncState = "unmapped" | "ignored" | "signUnchecked" | "paused" | "ready";

export interface MercuryAccountView {
  mercuryAccountId: string;
  source: MercuryAccountSource;
  name: string;
  kind: string | null;
  last4: string | null;
  /** Mercury's own account status. */
  status: string | null;
  /** The mapped source account (or, while `mapping` is null, the suggested one). */
  sourceAccountId: string | null;
  mapping: "auto" | "user" | null;
  /** The owner chose "Don't sync". */
  ignored: boolean;
  proposal: MercuryMappingProposal | null;
  cardSign: CardSign | null;
  /** Null until sign detection has run. */
  cardSignEvidence: CardSignEvidence[] | null;
  syncState: MercurySyncState;
  statusText: string;
}

export type MercuryAccountRow = typeof mercuryAccounts.$inferSelect;

/** Banking transactions of one account (cursor-paged), e.g. `{ postedStart }`. */
export function fetchMercuryTransactions(
  client: MercuryClient,
  mercuryAccountId: string,
  query: MercuryQuery,
): Promise<MercuryTransaction[]> {
  return client.getAllCursor<MercuryTransaction>(
    "/transactions",
    { "accountId[]": mercuryAccountId, ...query },
    "transactions",
  );
}

function syncState(row: MercuryAccountRow): MercurySyncState {
  if (row.mapping === null) return "unmapped";
  if (row.sourceAccountId === null) return "ignored";
  if (row.cardSignEvidence === null) return "signUnchecked";
  return row.cardSign === null ? "paused" : "ready";
}

/** The status line the owner reads for a paused account (Review Focus 8: nothing posts until the sign is known). */
export function pausedText(row: Pick<MercuryAccountRow, "source" | "name">): string {
  return row.source === "credit"
    ? `Card sync paused: we couldn't confirm how ${BANK_CONNECTION_NAME} signs this card's amounts. Nothing was added for ${row.name}.`
    : `Sync paused: we couldn't confirm how ${BANK_CONNECTION_NAME} signs this account's amounts. Nothing was added for ${row.name}.`;
}

/**
 * What settles a paused account, and the way out (review I4: Needs you can't set a sign, so it says what will): each
 * sync checks again; overlap with the books settles any account, and a closed statement a card too.
 */
export function pausedNextText(row: Pick<MercuryAccountRow, "source">): string {
  return row.source === "credit"
    ? "Sync checks again each day: a closed card statement, or 3 of its transactions in your books that agree, can settle it. Or choose Don't sync."
    : "Sync checks again each day: once 3 of its transactions are in your books and agree, that settles it. Or choose Don't sync.";
}

function confirmedText(evidence: CardSignEvidence[]): string {
  const overlap = evidence.find((e) => e.method === "overlap" && e.agreeing >= 3);
  if (overlap) return `Amounts confirmed against ${overlap.agreeing} transactions already in your books`;
  if (evidence.some((e) => e.method === "statement"))
    return "Amounts confirmed against your latest closed card statement";
  return "Ready to sync";
}

const STATE_TEXT: Record<Exclude<MercurySyncState, "paused" | "ready">, string> = {
  unmapped: "Not mapped yet",
  ignored: "Not synced",
  signUnchecked: "Mapped; amounts not checked yet",
};

/** What Mercury last said about the account, when it isn't simply active (N4); null when it is. */
function listingText(status: string | null): string | null {
  if (status === null || status === "active") return null;
  if (status === NOT_LISTED) return `${BANK_CONNECTION_NAME} didn't list this account on its last check.`;
  return `${BANK_CONNECTION_NAME} lists this account as ${status}.`;
}

function statusText(row: MercuryAccountRow, state: MercurySyncState, evidence: CardSignEvidence[]): string {
  const base = state === "paused" ? pausedText(row) : state === "ready" ? confirmedText(evidence) : STATE_TEXT[state];
  const listing = listingText(row.status);
  return listing ? `${listing} ${base}` : base;
}

/** `checking` / `savings` when Mercury's kind says so; otherwise null (the owner is asked). */
export function depositoryKind(kind: string | null): SourceAccountKind | null {
  const k = kind?.toLowerCase() ?? "";
  if (k.includes("saving")) return "savings";
  if (k.includes("checking")) return "checking";
  return null;
}

function proposalOf(row: MercuryAccountRow, state: MercurySyncState): MercuryMappingProposal | null {
  if (state !== "unmapped") return null;
  if (row.sourceAccountId) return { sourceAccountId: row.sourceAccountId };
  const kind = row.source === "credit" ? "creditCard" : depositoryKind(row.kind);
  return { create: { name: row.name, kind } };
}

export function toMercuryAccountView(row: MercuryAccountRow): MercuryAccountView {
  const state = syncState(row);
  const evidence = (row.cardSignEvidence as CardSignEvidence[] | null) ?? null;
  return {
    mercuryAccountId: row.mercuryAccountId,
    source: row.source,
    name: row.name,
    kind: row.kind,
    last4: row.last4,
    status: row.status,
    sourceAccountId: row.sourceAccountId,
    mapping: row.mapping,
    ignored: state === "ignored",
    proposal: proposalOf(row, state),
    cardSign: row.cardSign,
    cardSignEvidence: evidence,
    syncState: state,
    statusText: statusText(row, state, evidence ?? []),
  };
}

export async function selectMercuryAccountRows(db: DbOrTx, companyId: string): Promise<MercuryAccountRow[]> {
  return db
    .select()
    .from(mercuryAccounts)
    .where(eq(mercuryAccounts.companyId, companyId))
    .orderBy(asc(mercuryAccounts.source), asc(mercuryAccounts.name), asc(mercuryAccounts.mercuryAccountId));
}

/** The company's Mercury accounts as stored. Reads only the database: never calls Mercury. */
export async function listMercuryAccounts(db: DbOrTx, companyId: string): Promise<MercuryAccountView[]> {
  return (await selectMercuryAccountRows(db, companyId)).map(toMercuryAccountView);
}

const last4Of = (n: string | null | undefined): string | null => {
  const digits = n?.replace(/\D/g, "") ?? "";
  return digits.length >= 4 ? digits.slice(-4) : null;
};

type Listed = Pick<MercuryAccountRow, "mercuryAccountId" | "source" | "name" | "kind" | "last4" | "status">;

function listed(a: MercuryDepositoryAccount | MercuryCreditAccount, source: MercuryAccountSource): Listed {
  const fallback = `${BANK_CONNECTION_NAME} ${source === "credit" ? "credit card" : "account"}`;
  return {
    mercuryAccountId: a.id,
    source,
    name: a.nickname?.trim() || a.name?.trim() || fallback,
    kind: a.kind ?? (source === "credit" ? "creditCard" : null),
    last4: last4Of(a.accountNumber),
    status: a.status ?? null,
  };
}

/**
 * Mercury depository accounts (Treasury and external accounts are out of scope) and credit accounts, whatever their
 * status: Mercury's own status is kept (N4), so a frozen card is never mistaken for a closed one.
 */
async function fetchListed(client: MercuryClient): Promise<Listed[]> {
  const { accounts = [] } = await client.get<{ accounts?: MercuryDepositoryAccount[] }>("/accounts");
  const credit = (await client.get<{ accounts?: MercuryCreditAccount[] }>("/credit")).accounts ?? [];
  const depository = accounts.filter((a) => a.type === "mercury" && !(a.kind ?? "").toLowerCase().includes("treasury"));
  return [...depository.map((a) => listed(a, "accounts")), ...credit.map((c) => listed(c, "credit"))];
}

/** Mercury's statuses for an account that no longer runs: only these offer "Archive it" (ruling N4). */
const ENDED_STATUSES = new Set(["closed", "archived", "deleted"]);

/** Whether Mercury says the account has ended (closed, archived or deleted). */
export const isEndedStatus = (status: string | null): boolean => ENDED_STATUSES.has(status ?? "");

/**
 * The app's own status for a stored account Mercury's last listing left out (N4): a quiet state, never "closed". The
 * next listing that has it again restores Mercury's status.
 */
export const NOT_LISTED = "notListed";

/** Stored accounts the listing left out, not already ended or marked not listed. */
const unlisted = (stored: MercuryAccountRow[], rows: Listed[]): MercuryAccountRow[] => {
  const listedIds = new Set(rows.map((r) => r.mercuryAccountId));
  return stored.filter(
    (s) => !listedIds.has(s.mercuryAccountId) && s.status !== NOT_LISTED && !isEndedStatus(s.status),
  );
};

/** What a listing writes: every listed account except one first seen already ended (it is never added). */
const toStore = (stored: MercuryAccountRow[], rows: Listed[]): Listed[] => {
  const known = new Set(stored.map((s) => s.mercuryAccountId));
  return rows.filter((r) => known.has(r.mercuryAccountId) || !isEndedStatus(r.status));
};

/**
 * Whether the listing would write nothing: it is empty (a blip while accounts are stored, N4), or every account it
 * would store is already stored exactly so and every stored one it lacks is already marked (not even an audit row).
 */
async function unchangedListing(db: DbOrTx, companyId: string, listing: Listed[]): Promise<boolean> {
  const all = await selectMercuryAccountRows(db, companyId);
  if (listing.length === 0) return true;
  if (unlisted(all, listing).length > 0) return false;
  const stored = new Map(all.map((r) => [r.mercuryAccountId, r]));
  return toStore(all, listing).every((r) => {
    const s = stored.get(r.mercuryAccountId);
    return (
      s &&
      s.source === r.source &&
      s.name === r.name &&
      s.kind === r.kind &&
      s.last4 === r.last4 &&
      s.status === r.status
    );
  });
}

/**
 * Re-reads Mercury's accounts (`GET /accounts`, `GET /credit`) and upserts them with Mercury's own status; mappings
 * are kept. Ruling N4: only Mercury's own ended status (closed, archived, deleted) lets Needs you offer to archive an
 * account. A stored account the listing leaves out is marked `notListed` (a quiet state), and an unmapped one is no
 * longer offered or looked at to map; an empty listing changes nothing.
 */
export async function refreshMercuryAccounts(
  db: DbOrTx,
  client: MercuryClient,
  companyId: string,
): Promise<MercuryAccountView[]> {
  await assertMercuryCompany(db, companyId);
  const listing = await fetchListed(client);
  if (await unchangedListing(db, companyId, listing)) return listMercuryAccounts(db, companyId);
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const rows = toStore(await selectMercuryAccountRows(tx, companyId), listing);
    for (const r of rows) {
      const { mercuryAccountId: _id, source: _source, ...set } = r;
      await tx
        .insert(mercuryAccounts)
        .values({ companyId, ...r })
        .onConflictDoUpdate({
          target: [mercuryAccounts.companyId, mercuryAccounts.mercuryAccountId],
          set: { ...set, updatedAt: sql`now()` },
        });
    }
    const notListed = unlisted(await selectMercuryAccountRows(tx, companyId), listing).map((r) => r.mercuryAccountId);
    if (notListed.length > 0) {
      await tx
        .update(mercuryAccounts)
        .set({ status: NOT_LISTED, updatedAt: sql`now()` })
        .where(and(eq(mercuryAccounts.companyId, companyId), inArray(mercuryAccounts.mercuryAccountId, notListed)));
    }
    await writeAudit(tx, companyId, {
      actor: "system",
      action: "mercury.refresh_accounts",
      entityType: "mercury_connection",
      entityId: companyId,
      after: { accounts: rows.map((r) => r.mercuryAccountId), ...(notListed.length > 0 ? { notListed } : {}) },
    });
  });
  return listMercuryAccounts(db, companyId);
}

/** Source account ids already mapped (auto or user) to a Mercury account. */
export async function mappedSourceIds(tx: DbOrTx, companyId: string, except?: string): Promise<Set<string>> {
  const rows = await selectMercuryAccountRows(tx, companyId);
  return new Set(
    rows.flatMap((r) => (r.mapping && r.sourceAccountId && r.mercuryAccountId !== except ? [r.sourceAccountId] : [])),
  );
}

/** A card syncs into a card account; a depository account into a bank account. */
export const fitsAccount = (source: MercuryAccountSource, account: Pick<SourceAccountView, "accountClass">): boolean =>
  account.accountClass === (source === "credit" ? "card" : "bank");

/** The source account most of this account's recent banking ids are booked to (≥ 3 matches, ≥ 90% agreeing). */
async function overlapSource(db: DbOrTx, companyId: string, txns: MercuryTransaction[]): Promise<string | null> {
  const ids = [...new Set(txns.map((t) => t.id))];
  if (ids.length === 0) return null;
  const groups = await db
    .select({ sourceAccountId: bankTransactions.sourceAccountId, n: count() })
    .from(bankTransactions)
    .where(and(eq(bankTransactions.companyId, companyId), inArray(bankTransactions.extBankId, ids)))
    .groupBy(bankTransactions.sourceAccountId);
  const matches = groups.reduce((sum, g) => sum + g.n, 0);
  const top = groups.reduce<(typeof groups)[number] | null>((best, g) => (!best || g.n > best.n ? g : best), null);
  return top && matches >= 3 && top.n * 10 >= matches * 9 ? top.sourceAccountId : null;
}

/** A Mercury-origin source account with the same name or last 4, of the right class and not yet mapped. */
function byNameOrLast4(row: MercuryAccountRow, accounts: SourceAccountView[], taken: Set<string>): string | null {
  const name = row.name.trim().toLowerCase();
  const fits = accounts.filter(
    (a) => a.origin === "mercury" && !a.archived && !taken.has(a.id) && fitsAccount(row.source, a),
  );
  const hit =
    fits.find((a) => a.name.trim().toLowerCase() === name) ??
    fits.find((a) => row.last4 !== null && a.last4 === row.last4);
  return hit?.id ?? null;
}

async function setProposal(tx: Tx, row: MercuryAccountRow, sourceAccountId: string | null, auto: boolean) {
  await tx
    .update(mercuryAccounts)
    .set({ sourceAccountId, mapping: auto ? "auto" : null, updatedAt: sql`now()` })
    .where(
      and(eq(mercuryAccounts.companyId, row.companyId), eq(mercuryAccounts.mercuryAccountId, row.mercuryAccountId)),
    );
  if (!auto) return;
  await writeAudit(tx, row.companyId, {
    actor: "system",
    action: "mercury.map_account",
    entityType: "mercury_account",
    entityId: row.mercuryAccountId,
    before: { sourceAccountId: row.sourceAccountId, mapping: row.mapping },
    after: { sourceAccountId, mapping: "auto", method: "overlap" },
  });
}

/**
 * An account Mercury wouldn't answer for in a sync (review I2, N3): for mapping or its sign (step 1, left as it was),
 * or for its statements (step 2, the other accounts' statements still loaded).
 */
export interface UnansweredAccount {
  mercuryAccountId: string;
  step: "mapping" | "sign" | "statements";
  code: string;
}

/** Mercury refusing one account (404: closed or re-issued; 400: nothing it will list): only that account is left. */
export const refusesAccount = (e: unknown): e is MercuryApiError =>
  e instanceof MercuryApiError && (e.code === "NOT_FOUND" || e.code === "BAD_REQUEST");

/** An account still to decide on: unmapped, not ended in Mercury, and in its last listing (review M3, N4). */
export const awaitsMapping = (r: MercuryAccountRow): boolean =>
  r.mapping === null && r.status !== NOT_LISTED && !isEndedStatus(r.status);

/** The source account the account's recent transactions are booked to, or null (also when Mercury refuses it). */
async function overlapOf(
  db: DbOrTx,
  client: MercuryClient,
  r: MercuryAccountRow,
  w: { companyId: string; postedStart: string; unanswered: UnansweredAccount[] },
): Promise<string | null> {
  try {
    // Mercury's `accountId[]` filter isn't documented: count only transactions that name this account themselves.
    const txns = (await fetchMercuryTransactions(client, r.mercuryAccountId, { postedStart: w.postedStart })).filter(
      (t) => t.accountId === r.mercuryAccountId,
    );
    return await overlapSource(db, w.companyId, txns);
  } catch (e) {
    if (!refusesAccount(e)) throw e;
    w.unanswered.push({ mercuryAccountId: r.mercuryAccountId, step: "mapping", code: e.code });
    return null;
  }
}

/**
 * For each unmapped account Mercury hasn't closed, in order: map it automatically when its recent transactions
 * (posted since the close date − 60 days) are already in the books under one source account; else suggest a Mercury
 * source account by name or last 4 (mapping stays null); else the view proposes a new account. An account Mercury
 * refuses (404 or 400) is only suggested, and is added to `unanswered`; any other failure throws.
 */
export async function proposeMapping(
  db: DbOrTx,
  client: MercuryClient,
  companyId: string,
  unanswered: UnansweredAccount[] = [],
): Promise<MercuryAccountView[]> {
  const { closeDate } = await assertMercuryCompany(db, companyId);
  const postedStart = addDays(closeDate ?? localToday(), -60);
  const unmapped = (await selectMercuryAccountRows(db, companyId)).filter(awaitsMapping);
  const overlap = new Map<string, string | null>();
  for (const r of unmapped) {
    overlap.set(r.mercuryAccountId, await overlapOf(db, client, r, { companyId, postedStart, unanswered }));
  }
  await db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const accounts = await listSourceAccounts(tx, companyId);
    const taken = await mappedSourceIds(tx, companyId);
    for (const r of unmapped) {
      const auto = overlap.get(r.mercuryAccountId);
      const autoFits = auto && !taken.has(auto) && accounts.some((a) => a.id === auto && fitsAccount(r.source, a));
      const target = autoFits ? auto : byNameOrLast4(r, accounts, taken);
      if (autoFits) taken.add(auto);
      await setProposal(tx, r, target, Boolean(autoFits));
    }
    await writeAudit(tx, companyId, {
      actor: "system",
      action: "mercury.propose_mapping",
      entityType: "mercury_connection",
      entityId: companyId,
      after: { checked: unmapped.map((r) => r.mercuryAccountId) },
    });
  });
  return listMercuryAccounts(db, companyId);
}

export async function loadMercuryAccountRow(
  tx: DbOrTx,
  companyId: string,
  mercuryAccountId: string,
): Promise<MercuryAccountRow> {
  const [row] = await tx
    .select()
    .from(mercuryAccounts)
    .where(and(eq(mercuryAccounts.companyId, companyId), eq(mercuryAccounts.mercuryAccountId, mercuryAccountId)));
  if (!row) throw new MercuryError("UNKNOWN_MERCURY_ACCOUNT", `No Mercury account ${mercuryAccountId}`);
  return row;
}

const wrongClass = (source: MercuryAccountSource) =>
  new MercuryError(
    "INVALID_MAPPING",
    source === "credit"
      ? "A Mercury card maps to a credit card account"
      : "A Mercury bank account maps to a checking or savings account",
  );

/** The source account a choice maps to (created for `create`), checked: this company's, the right class, free. */
async function targetOf(
  tx: Tx,
  row: MercuryAccountRow,
  choice: MercuryMappingChoice,
  actor: string,
): Promise<string | null> {
  if ("ignore" in choice) return null;
  if ("create" in choice) {
    if (!fitsAccount(row.source, { accountClass: accountClass(choice.create.kind) })) throw wrongClass(row.source);
    const input = { ...choice.create, last4: row.last4 ?? undefined, institution: "Mercury" };
    return (await createSourceAccount(tx, row.companyId, input, actor)).id;
  }
  const account = (await listSourceAccounts(tx, row.companyId)).find((a) => a.id === choice.sourceAccountId);
  if (!account || account.archived) throw new NotFoundError(`Source account ${choice.sourceAccountId} not found`);
  if (!fitsAccount(row.source, account)) throw wrongClass(row.source);
  if ((await mappedSourceIds(tx, row.companyId, row.mercuryAccountId)).has(account.id)) {
    throw new MercuryError("ALREADY_MAPPED", `${account.name} already syncs from another Mercury account`);
  }
  return account.id;
}

/**
 * Confirm what a Mercury account syncs into: an existing source account, a new one (`createSourceAccount`), or
 * nothing ("Don't sync"). Audited `mercury.map_account`; a source account maps to at most one Mercury account.
 */
export async function confirmMapping(
  db: DbOrTx,
  companyId: string,
  mercuryAccountId: string,
  choice: MercuryMappingChoice,
  actor: string,
): Promise<MercuryAccountView> {
  return db.transaction(async (tx) => {
    await loadMercuryCompany(tx, companyId);
    const row = await loadMercuryAccountRow(tx, companyId, mercuryAccountId);
    const sourceAccountId = await targetOf(tx, row, choice, actor);
    // The sign was confirmed against the old source account's rows: a new target is checked again (C1 minor M13).
    const resign =
      sourceAccountId !== row.sourceAccountId ? { cardSign: null, cardSignEvidence: null, signVerifiedOn: null } : {};
    const [updated] = await tx
      .update(mercuryAccounts)
      .set({ sourceAccountId, mapping: "user", ...resign, updatedAt: sql`now()` })
      .where(and(eq(mercuryAccounts.companyId, companyId), eq(mercuryAccounts.mercuryAccountId, mercuryAccountId)))
      .returning();
    await writeAudit(tx, companyId, {
      actor,
      action: "mercury.map_account",
      entityType: "mercury_account",
      entityId: mercuryAccountId,
      before: { sourceAccountId: row.sourceAccountId, mapping: row.mapping },
      after: { sourceAccountId, mapping: "user", created: "create" in choice },
    });
    return toMercuryAccountView(updated ?? row);
  });
}
