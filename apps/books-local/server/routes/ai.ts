import {
  type AiErrorCode,
  type AiProvider,
  type AiRegistry,
  AiSettingsError,
  aiSettingsPatchSchema,
  aiUsageSummary,
  type BooksDb,
  dbConflict,
  getAiSettings,
  isProviderId,
  listCompanies,
  removeProviderKey,
  type SecretStore,
  SecretStoreError,
  setProviderKey,
  testProviderRun,
  updateAiSettings,
} from "@maslow/books-core";
import { type Request, Router } from "express";
import { ApiError, busyError } from "../errors.ts";
import { sendJson } from "../json.ts";
import { aiKeyBody, aiTestRunBody, aiUsageQuery, parse } from "../schemas.ts";
import { access, actorOf } from "../scope.ts";

export interface AiDeps {
  registry: AiRegistry;
  /** The same store the API providers read their keys from. */
  secrets: SecretStore;
}

/** `GET /api/ai/providers`. */
export interface AiProvidersBody {
  providers: Awaited<ReturnType<AiRegistry["listProviders"]>>;
  settings: Awaited<ReturnType<typeof getAiSettings>>;
}

/**
 * `POST /api/ai/providers/:id/test`: the test run's outcome, with the fixed message for a failure (never the
 * provider's own text). A refusal (off, not signed in) is an outcome too: nothing was sent and nothing recorded.
 */
export type AiTestRunBody = { ok: true } | { ok: false; code: AiErrorCode; message: string };

/** The provider named by `:id`, if this server has it (and, for keys, if it takes one). */
function providerOf(deps: AiDeps, req: Request, opts: { takesKey?: boolean } = {}): AiProvider {
  const raw = String(req.params.id);
  const provider = isProviderId(raw) ? deps.registry.get(raw) : undefined;
  if (!provider || (opts.takesKey && provider.descriptor.kind !== "api")) {
    throw new ApiError(404, "NOT_FOUND", "No such AI provider");
  }
  return provider;
}

/**
 * A key write either fails for a reason the owner can act on (a refusal with a fixed message) or with a fixed 500:
 * nothing thrown below (a database or Keychain error) reaches the response or the log, in case it carries the key.
 */
async function guardKeyWrite(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (e) {
    if (e instanceof AiSettingsError || e instanceof SecretStoreError) throw e;
    if (dbConflict(e)) throw busyError();
    throw new ApiError(500, "KEY_SAVE_FAILED", "The key could not be saved.");
  }
}

/** "Test a run": one tiny request through the real path, recorded against the named business (404 when unknown). */
function testRunRoute(router: Router, db: BooksDb, deps: AiDeps): void {
  router.post("/providers/:id/test", access("localOnly"), async (req, res) => {
    const { id } = providerOf(deps, req).descriptor;
    const { companyId } = parse(aiTestRunBody, req.body);
    if (!(await listCompanies(db)).some((c) => c.id === companyId)) {
      throw new ApiError(404, "NOT_FOUND", `Company ${companyId} not found`);
    }
    const result = await testProviderRun({ db, registry: deps.registry, companyId, fileId: null }, id);
    const body: AiTestRunBody = result.ok ? { ok: true } : { ok: false, code: result.code, message: result.message };
    sendJson(res, body);
  });
}

function keyRoutes(router: Router, db: BooksDb, deps: AiDeps): void {
  router.put("/providers/:id/key", access("localOnly"), async (req, res) => {
    const { id } = providerOf(deps, req, { takesKey: true }).descriptor;
    const { key } = parse(aiKeyBody, req.body);
    await guardKeyWrite(() => setProviderKey(db, deps.secrets, id, key, actorOf(res)));
    // A "Check again" result was about the old key: the listing says "not checked" until the owner checks again.
    deps.registry.forgetCheck(id);
    res.status(204).end();
  });
  router.delete("/providers/:id/key", access("localOnly"), async (req, res) => {
    const { id } = providerOf(deps, req, { takesKey: true }).descriptor;
    await guardKeyWrite(() => removeProviderKey(db, deps.secrets, id, actorOf(res)));
    deps.registry.forgetCheck(id);
    res.status(204).end();
  });
}

/** AI providers (app-wide, not per business): their status, the owner's choices, API keys and usage. */
export function aiRoutes(db: BooksDb, deps: AiDeps): Router {
  const router = Router();
  router.get("/providers", access("localOnly"), async (_req, res) => {
    const body: AiProvidersBody = {
      providers: await deps.registry.listProviders(db),
      settings: await getAiSettings(db),
    };
    sendJson(res, body);
  });
  // The choices alone (no provider status): the import review reads it to offer "Suggest categories" without
  // probing a provider that is on (ruling P17).
  router.get("/settings", access("localOnly"), async (_req, res) => {
    sendJson(res, await getAiSettings(db));
  });
  router.put("/settings", access("localOnly"), async (req, res) => {
    sendJson(res, await updateAiSettings(db, parse(aiSettingsPatchSchema, req.body), actorOf(res)));
  });
  keyRoutes(router, db, deps);
  testRunRoute(router, db, deps);
  router.post("/providers/:id/check", access("localOnly"), async (req, res) => {
    sendJson(res, await deps.registry.check(providerOf(deps, req).descriptor.id));
  });
  router.get("/usage", access("localOnly"), async (req, res) => {
    sendJson(res, await aiUsageSummary(db, parse(aiUsageQuery, req.query)));
  });
  return router;
}
