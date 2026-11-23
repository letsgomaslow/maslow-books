import {
  applyMercuryProfile,
  type BooksDb,
  EntryValidationError,
  getBusinessProfile,
  getMercuryConnection,
  importTokenFromEnvFile,
  type MercuryClient,
  MercuryError,
  type MercuryProfileSuggestion,
  maskEin,
  mercuryClientFor,
  mercuryProfileSuggestion,
  removeMercuryToken,
  type SecretStore,
  saveMercuryToken,
  testMercuryConnection,
} from "@maslow/books-core";
import { type Response, Router } from "express";
import { createEinTokens, type EinTokens } from "../ein-tokens.ts";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { mercuryApplyBody, mercuryTokenBody, parse } from "../schemas.ts";
import { ACTOR, companyOf } from "../scope.ts";

export interface MercuryDeps {
  secrets: SecretStore;
  /** `maslow-books/.env.local` on a real install; fixed by the server, never taken from a request. */
  envFilePath?: string;
  /** The Mercury banking API (`https://api.mercury.com/api/v1`, or a localhost mock). */
  baseUrl: string;
  fetch?: typeof fetch;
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

function profileRoutes(router: Router, db: BooksDb, clientFor: (companyId: string) => Promise<MercuryClient>) {
  const tokens = createEinTokens();
  router.get("/mercury/profile-suggestion", async (_req, res) => {
    const { id } = companyOf(res);
    sendJson(res, masked(await suggestionFor(db, await clientFor(id), id), id, tokens));
  });
  router.post("/mercury/profile-suggestion/apply", async (req, res) => {
    const { id } = companyOf(res);
    const body = parse(mercuryApplyBody, req.body);
    const ein = body.fields.includes("ein") ? tokens.redeem(id, body.einToken) : null;
    if (body.fields.includes("ein") && ein === null) {
      throw new MercuryError("EIN_TOKEN_EXPIRED", "The EIN from Mercury expired. Open Fill from Mercury again.");
    }
    const suggestion = await suggestionFor(db, await clientFor(id), id);
    sendJson(res, await applyMercuryProfile(db, id, suggestion, { ...body, ein }, ACTOR));
  });
}

/** The Mercury connection: the token (stored only in the secret store), its test, and what Mercury offers. */
export function mercuryRoutes(db: BooksDb, deps: MercuryDeps): Router {
  const router = Router({ mergeParams: true });
  const clientFor = (companyId: string) =>
    mercuryClientFor(deps.secrets, companyId, { baseUrl: deps.baseUrl, fetch: deps.fetch });
  const connection = async (res: Response) =>
    sendJson(res, await getMercuryConnection(db, companyOf(res).id, { envFilePath: deps.envFilePath }));
  router.get("/mercury/connection", async (_req, res) => connection(res));
  router.put("/mercury/token", async (req, res) => {
    const { token } = parse(mercuryTokenBody, req.body);
    await guardTokenWrite(() => saveMercuryToken(db, deps.secrets, companyOf(res).id, token, ACTOR));
    await connection(res);
  });
  router.post("/mercury/token/import-env", async (_req, res) => {
    const path = deps.envFilePath;
    if (!path) throw new MercuryError("ENV_TOKEN_NOT_FOUND", "No .env.local file is configured for this server");
    await guardTokenWrite(() => importTokenFromEnvFile(db, deps.secrets, companyOf(res).id, path, ACTOR));
    await connection(res);
  });
  router.delete("/mercury/token", async (_req, res) => {
    await guardTokenWrite(() => removeMercuryToken(db, deps.secrets, companyOf(res).id, ACTOR));
    await connection(res);
  });
  router.post("/mercury/connection/test", async (_req, res) => {
    const { id } = companyOf(res);
    await testMercuryConnection(db, deps.secrets, id, await clientFor(id));
    await connection(res);
  });
  profileRoutes(router, db, clientFor);
  return router;
}
