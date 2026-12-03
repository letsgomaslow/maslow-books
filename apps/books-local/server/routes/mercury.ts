import {
  addDays,
  applyMercuryChange,
  applyMercuryProfile,
  assertMercuryCompany,
  type BooksDb,
  confirmMapping,
  dbConflict,
  detectCardSign,
  EntryValidationError,
  getBusinessProfile,
  getMercuryConnection,
  getSyncStatus,
  type InvoiceSyncResult,
  importTokenFromEnvFile,
  keepOurs,
  listMercuryAccounts,
  loadMercuryStatementHistory,
  localToday,
  type MercuryAccountView,
  type MercuryAttachmentsResult,
  type MercuryClient,
  MercuryError,
  type MercuryProfileSuggestion,
  maskEin,
  mercuryAttachments,
  mercuryClientFor,
  mercuryProfileSuggestion,
  mercuryTokenAccount,
  proposeMapping,
  pullMercuryBooks,
  refreshMercuryAccounts,
  removeMercuryToken,
  type SecretStore,
  type ShadowDecision,
  saveMercuryToken,
  shadowComparison,
  syncMercuryInvoices,
  testMercuryConnection,
  useMercuryCategorization,
} from "@maslow/books-core";
import { type Request, type Response, Router } from "express";
import { createEinTokens, type EinTokens } from "../ein-tokens.ts";
import { ApiError, busyError } from "../errors.ts";
import { sendJson } from "../json.ts";
import type { MercurySyncRunner } from "../mercury-scheduler.ts";
import {
  booksPullBody,
  comparisonQuery,
  mercuryApplyBody,
  mercuryMappingBody,
  mercuryTokenBody,
  parse,
  statementsLoadBody,
} from "../schemas.ts";
import { access, actorOf, companyOf, priorPeriodOption, requireRole } from "../scope.ts";

export interface MercuryDeps {
  secrets: SecretStore;
  /** `maslow-books/.env.local` on a real install; fixed by the server, never taken from a request. */
  envFilePath?: string;
  /** The Mercury banking API (`https://api.mercury.com/api/v1`, or a localhost mock). */
  baseUrl: string;
  fetch?: typeof fetch;
  /** The header's Sync (and the daily schedule, when on) run through this; one run per business at a time. */
  sync: MercurySyncRunner;
}

/**
 * A token write either fails for a reason the owner can act on (a refusal with a fixed message) or with a fixed
 * 500: nothing thrown below (a database or Keychain error) reaches the response or the log, in case it carries
 * what was sent.
 */
async function guardTokenWrite<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    if (e instanceof MercuryError || e instanceof EntryValidationError) throw e;
    if (dbConflict(e)) throw busyError();
    throw new ApiError(500, "TOKEN_SAVE_FAILED", "The token could not be saved.");
  }
}

/** `GET /mercury/profile-suggestion`: EIN values masked, the real one held server-side behind `einToken`. */
export type MaskedProfileSuggestion = MercuryProfileSuggestion & { einToken: string | null };

function masked(s: MercuryProfileSuggestion, companyId: string, tokens: EinTokens): MaskedProfileSuggestion {
  const ein = s.fields.find((f) => f.field === "ein");
  return {
    companyName: s.companyName,
    einToken: ein ? tokens.issue(companyId, ein.mercury) : null,
    fields: s.fields.map((f) =>
      f.masked ? { ...f, current: maskEin(f.current), mercury: maskEin(f.mercury) ?? "" } : f,
    ),
  };
}

/** The suggestion, read fresh from Mercury beside the current profile. */
async function suggestionFor(db: BooksDb, client: MercuryClient, companyId: string) {
  return mercuryProfileSuggestion(client, await getBusinessProfile(db, companyId));
}

function profileRoutes(router: Router, db: BooksDb, clientFor: ClientFor) {
  const tokens = createEinTokens();
  router.get("/mercury/profile-suggestion", requireRole("owner"), async (_req, res) => {
    const { id } = companyOf(res);
    sendJson(res, masked(await suggestionFor(db, await clientFor(id), id), id, tokens));
  });
  router.post("/mercury/profile-suggestion/apply", requireRole("owner"), async (req, res) => {
    const { id } = companyOf(res);
    const body = parse(mercuryApplyBody, req.body);
    const ein = body.fields.includes("ein") ? tokens.redeem(id, body.einToken) : null;
    if (body.fields.includes("ein") && ein === null) {
      throw new MercuryError("EIN_TOKEN_EXPIRED", "The EIN from Mercury expired. Open Fill from Mercury again.");
    }
    const suggestion = await suggestionFor(db, await clientFor(id), id);
    sendJson(res, await applyMercuryProfile(db, id, suggestion, { ...body, ein }, actorOf(res)));
  });
}

type ClientFor = (companyId: string) => Promise<MercuryClient>;

async function accountView(db: BooksDb, companyId: string, mercuryAccountId: string): Promise<MercuryAccountView> {
  const view = (await listMercuryAccounts(db, companyId)).find((a) => a.mercuryAccountId === mercuryAccountId);
  if (!view) throw new MercuryError("UNKNOWN_MERCURY_ACCOUNT", `No Mercury account ${mercuryAccountId}`);
  return view;
}

/** Checks the sign of every mapped account that hasn't been checked yet (after a refresh or a new mapping). */
async function checkNewSigns(db: BooksDb, client: MercuryClient, companyId: string): Promise<void> {
  for (const a of await listMercuryAccounts(db, companyId)) {
    if (a.syncState === "signUnchecked") await detectCardSign(db, client, companyId, a.mercuryAccountId);
  }
}

function accountRoutes(router: Router, db: BooksDb, deps: MercuryDeps, clientFor: ClientFor) {
  router.post("/mercury/accounts/refresh", requireRole("owner"), async (_req, res) => {
    const { id } = companyOf(res);
    const client = await clientFor(id);
    await refreshMercuryAccounts(db, client, id);
    await proposeMapping(db, client, id);
    await checkNewSigns(db, client, id);
    sendJson(res, await listMercuryAccounts(db, id));
  });
  router.put("/mercury/accounts/:mercuryAccountId/mapping", requireRole("owner"), async (req, res) => {
    const { id } = companyOf(res);
    const choice = parse(mercuryMappingBody, req.body);
    const view = await confirmMapping(db, id, req.params.mercuryAccountId, choice, actorOf(res));
    const connected = (await deps.secrets.get(mercuryTokenAccount(id))) !== null;
    if (view.syncState === "signUnchecked" && connected) {
      await detectCardSign(db, await clientFor(id), id, view.mercuryAccountId);
    }
    sendJson(res, await accountView(db, id, view.mercuryAccountId));
  });
  router.post("/mercury/accounts/:mercuryAccountId/detect-sign", requireRole("owner"), async (req, res) => {
    const { id } = companyOf(res);
    const { mercuryAccountId } = req.params;
    await accountView(db, id, mercuryAccountId);
    await detectCardSign(db, await clientFor(id), id, mercuryAccountId);
    sendJson(res, await accountView(db, id, mercuryAccountId));
  });
}

/** `POST /mercury/comparison/:entryId/use-mercury` and `/keep-ours`. */
export interface ShadowDecisionBody {
  entryId: string;
  decision: ShadowDecision;
}

/** The shadow comparison with Mercury Books (Task 13): the report, the owner's answers, and a manual pull. */
function comparisonRoutes(router: Router, db: BooksDb, clientFor: ClientFor) {
  router.get("/mercury/comparison", access("localOnly"), async (req, res) => {
    sendJson(res, await shadowComparison(db, companyOf(res).id, parse(comparisonQuery, req.query)));
  });
  const decided = (decision: ShadowDecision, act: typeof keepOurs) => async (req: Request, res: Response) => {
    const entryId = String(req.params.entryId);
    await act(db, companyOf(res).id, entryId, actorOf(res));
    const body: ShadowDecisionBody = { entryId, decision };
    sendJson(res, body);
  };
  router.post(
    "/mercury/comparison/:entryId/use-mercury",
    access("localOnly"),
    decided("useMercury", useMercuryCategorization),
  );
  router.post("/mercury/comparison/:entryId/keep-ours", access("localOnly"), decided("keepOurs", keepOurs));
  router.post("/mercury/books-pull", access("localOnly"), async (req, res) => {
    const { id } = companyOf(res);
    const body = parse(booksPullBody, req.body ?? {});
    const syncStart = (await getMercuryConnection(db, id)).syncStart;
    const today = localToday();
    const from = body.from ?? (syncStart ? addDays(syncStart, -14) : today);
    sendJson(res, await pullMercuryBooks(db, await clientFor(id), id, { from, to: body.to ?? today }));
  });
}

/**
 * `POST /mercury/statements/load` (Plan 5 Task 7): Mercury's closed statements back to `since` (default the books
 * start), stored for reconciliation. The mirror and a demo are refused before the token is looked up; a Mercury
 * failure maps as the sync's do (502 `MERCURY_*`, a fixed message).
 */
function statementRoutes(router: Router, db: BooksDb, clientFor: ClientFor) {
  router.post("/mercury/statements/load", requireRole("bookkeeper"), async (req, res) => {
    const company = companyOf(res);
    const body = parse(statementsLoadBody, req.body ?? {});
    await assertMercuryCompany(db, company.id);
    const client = await clientFor(company.id);
    const opts = { since: body.since ?? company.booksStartDate, today: localToday() };
    sendJson(res, await loadMercuryStatementHistory(db, client, company.id, opts, actorOf(res)));
  });
}

/** `POST /mercury/changes/:mercuryId/apply`. */
export interface MercuryChangeAppliedBody {
  applied: boolean;
}

/** The header's Sync, and applying a change Mercury made after posting. */
function syncRoutes(router: Router, db: BooksDb, deps: MercuryDeps) {
  router.post("/mercury/sync", requireRole("bookkeeper"), async (_req, res) => {
    sendJson(res, await deps.sync.runNow(companyOf(res).id));
  });
  router.post("/mercury/changes/:mercuryId/apply", requireRole("bookkeeper"), async (req, res) => {
    await applyMercuryChange(db, companyOf(res).id, req.params.mercuryId, actorOf(res), priorPeriodOption(res));
    const body: MercuryChangeAppliedBody = { applied: true };
    sendJson(res, body);
  });
}

/** The company's client, or null when no token is saved (nothing is sent to Mercury either way). */
const clientOrNull = (clientFor: ClientFor, companyId: string): Promise<MercuryClient | null> =>
  clientFor(companyId).catch((e: unknown) => {
    if (e instanceof MercuryError && e.code === "NOT_CONNECTED") return null;
    throw e;
  });

/** `POST /invoices/sync`: what the invoice sync did, or `notConnected` when no token is saved (ruling G4). */
export type InvoiceSyncBody = InvoiceSyncResult | { status: "notConnected" };

/**
 * The Invoices "Sync invoices" button (Task 5; the button itself is Task 11). Mounted here because this router holds
 * the Mercury client. The mirror and a demo are refused before the token is looked up.
 */
function invoiceSyncRoutes(router: Router, db: BooksDb, clientFor: ClientFor) {
  router.post("/invoices/sync", requireRole("bookkeeper"), async (_req, res) => {
    const { id } = companyOf(res);
    await assertMercuryCompany(db, id);
    const client = await clientOrNull(clientFor, id);
    const body: InvoiceSyncBody = client
      ? await syncMercuryInvoices(db, client, id, actorOf(res))
      : { status: "notConnected" };
    sendJson(res, body);
  });
}

/** `GET /entries/:entryId/mercury-attachments`. */
export type MercuryAttachmentsBody = MercuryAttachmentsResult;

/**
 * The entry panel's "Receipts in Mercury" (Task 17), mounted here (ruling G4) because this router holds the Mercury
 * client. A read: nothing is stored or audited, and any company may ask (the demo and the mirror have no token, so
 * they read `notConnected`). Each item's `url` is a time-limited file link: `no-store`, and never logged.
 */
function attachmentRoutes(router: Router, db: BooksDb, clientFor: ClientFor) {
  router.get("/entries/:entryId/mercury-attachments", requireRole("viewer"), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const { id } = companyOf(res);
    const client = await clientOrNull(clientFor, id);
    const body: MercuryAttachmentsBody = await mercuryAttachments(db, client, id, req.params.entryId);
    sendJson(res, body);
  });
}

/** The company's Mercury client (NOT_CONNECTED when no token is saved). */
const clientsOf =
  (deps: MercuryDeps): ClientFor =>
  (companyId) =>
    mercuryClientFor(deps.secrets, companyId, { baseUrl: deps.baseUrl, fetch: deps.fetch });

/** Answers with the connection as it stands now. */
const sendConnection = async (db: BooksDb, deps: Pick<MercuryDeps, "envFilePath">, res: Response): Promise<void> =>
  sendJson(res, await getMercuryConnection(db, companyOf(res).id, { envFilePath: deps.envFilePath }));

/** The connection, the accounts and the last sync, from the database alone: right with no token ("not connected"). */
export function mercuryReadRoutes(db: BooksDb, deps: Pick<MercuryDeps, "envFilePath"> = {}): Router {
  const router = Router({ mergeParams: true });
  router.get("/mercury/connection", requireRole("viewer"), async (_req, res) => sendConnection(db, deps, res));
  router.get("/mercury/accounts", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await listMercuryAccounts(db, companyOf(res).id));
  });
  router.get("/mercury/sync/status", requireRole("viewer"), async (_req, res) => {
    sendJson(res, await getSyncStatus(db, companyOf(res).id));
  });
  return router;
}

/** The token (stored only in the secret store), its test, and everything that asks Mercury or changes what a sync did. */
export function mercuryRoutes(db: BooksDb, deps: MercuryDeps): Router {
  const router = Router({ mergeParams: true });
  const clientFor = clientsOf(deps);
  router.put("/mercury/token", requireRole("owner"), async (req, res) => {
    const { token } = parse(mercuryTokenBody, req.body);
    await guardTokenWrite(() => saveMercuryToken(db, deps.secrets, companyOf(res).id, token, actorOf(res)));
    await sendConnection(db, deps, res);
  });
  router.delete("/mercury/token", requireRole("owner"), async (_req, res) => {
    await guardTokenWrite(() => removeMercuryToken(db, deps.secrets, companyOf(res).id, actorOf(res)));
    await sendConnection(db, deps, res);
  });
  router.post("/mercury/connection/test", requireRole("owner"), async (_req, res) => {
    const { id } = companyOf(res);
    await testMercuryConnection(db, deps.secrets, id, await clientFor(id));
    await sendConnection(db, deps, res);
  });
  profileRoutes(router, db, clientFor);
  accountRoutes(router, db, deps, clientFor);
  syncRoutes(router, db, deps);
  statementRoutes(router, db, clientFor);
  invoiceSyncRoutes(router, db, clientFor);
  attachmentRoutes(router, db, clientFor);
  return router;
}

/** The local app only: the token in this install's `.env.local`, and the comparison with Mercury Books. */
export function mercuryLocalRoutes(db: BooksDb, deps: MercuryDeps): Router {
  const router = Router({ mergeParams: true });
  router.post("/mercury/token/import-env", access("localOnly"), async (_req, res) => {
    const path = deps.envFilePath;
    if (!path) throw new MercuryError("ENV_TOKEN_NOT_FOUND", "No .env.local file is configured for this server");
    await guardTokenWrite(() => importTokenFromEnvFile(db, deps.secrets, companyOf(res).id, path, actorOf(res)));
    await sendConnection(db, deps, res);
  });
  comparisonRoutes(router, db, clientsOf(deps));
  return router;
}
