import {
  type BooksDb,
  EntryValidationError,
  getMercuryConnection,
  importTokenFromEnvFile,
  MercuryError,
  removeMercuryToken,
  type SecretStore,
  saveMercuryToken,
} from "@maslow/books-core";
import { type Response, Router } from "express";
import { ApiError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { mercuryTokenBody, parse } from "../schemas.ts";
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

/** The Mercury connection: the token (stored only in the secret store), its test, and what Mercury offers. */
export function mercuryRoutes(db: BooksDb, deps: MercuryDeps): Router {
  const router = Router({ mergeParams: true });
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
  return router;
}
