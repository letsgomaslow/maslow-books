import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  aiKeyAccount,
  type CommandRunner,
  closeDatabase,
  createAiRegistry,
  createFakeAiProvider,
  createLocalModelProvider,
  createMemorySecretStore,
  DEFAULT_LOCAL_MODEL_SETTINGS,
  openDatabase,
  runAiTask,
  type SecretStore,
} from "@maslow/books-core";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  chatAnswer,
  guardedFetch,
  modelList,
  type OpenAiStyleMock,
  startOpenAiStyleMock,
} from "../../../../packages/books-core/test/support/mock-server.ts";
import { aiProvidersFromEnv, apiKeyProviders, createApp } from "../app.ts";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

const KEY = "sk-test-SECRET-123456";

let h: Harness;
let secrets: SecretStore;
const fake = createFakeAiProvider({ answers: () => ({ ok: "yes" }) });

beforeAll(async () => {
  secrets = createMemorySecretStore();
  h = await startHarness({ secrets, ai: { providers: [fake] } });
});
afterAll(async () => {
  await h.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Listing = {
  providers: {
    descriptor: { id: string };
    status: { state: string };
    checked: boolean;
    enabled: boolean;
    hasKey: boolean;
    keyLast4: string | null;
  }[];
  settings: { enabled: string[]; defaultProvider: string | null };
};

function captureConsole(): () => string {
  const lines: string[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))).join(" "));
    });
  }
  return () => lines.join("\n");
}

describe("AI routes", () => {
  it("GET /api/ai/providers lists the fake as connected and off", async () => {
    const r = await call<Listing>(h, "GET", "/api/ai/providers");
    expect(r.status).toBe(200);
    expect(r.body.providers).toEqual([
      expect.objectContaining({
        descriptor: expect.objectContaining({ id: "fake" }),
        status: expect.objectContaining({ state: "connected" }),
        enabled: false,
        hasKey: false,
        keyLast4: null,
      }),
    ]);
    expect(r.body.settings).toEqual({
      enabled: [],
      defaultProvider: null,
      overrides: {},
      models: {},
      autoCategorize: true,
    });
  });

  it("PUT /api/ai/settings turns the fake on; unknown provider ids are refused", async () => {
    const r = await call(h, "PUT", "/api/ai/settings", { enabled: ["fake"], defaultProvider: "fake" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: ["fake"], defaultProvider: "fake" });
    const list = await call<Listing>(h, "GET", "/api/ai/providers");
    expect(list.body.providers[0]?.enabled).toBe(true);
    const bad = await call<ErrorBody>(h, "PUT", "/api/ai/settings", { enabled: ["gpt-nine"] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("PUT /api/ai/settings refuses models.local: the local model's settings live under /api/ai/local", async () => {
    const r = await call<ErrorBody>(h, "PUT", "/api/ai/settings", { models: { local: "x" } });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("GET /api/ai/settings answers the owner's choices without contacting any provider", async () => {
    const status = vi.spyOn(fake, "status");
    const r = await call(h, "GET", "/api/ai/settings");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ enabled: ["fake"], defaultProvider: "fake" });
    expect(status).not.toHaveBeenCalled();
  });

  it("PUT …/key stores the key; GET shows only that there is one and its last 4", async () => {
    const output = captureConsole();
    const r = await call(h, "PUT", "/api/ai/providers/fake/key", { key: KEY });
    expect(r.status).toBe(204);
    expect(await secrets.get(aiKeyAccount("fake"))).toBe(KEY);
    const list = await call<Listing>(h, "GET", "/api/ai/providers");
    expect(list.body.providers[0]).toMatchObject({ hasKey: true, keyLast4: "3456" });
    const bad = await call<ErrorBody>(h, "PUT", "/api/ai/providers/fake/key", { key: "has a space-SECRET-123456" });
    expect(bad.status).toBe(422);
    for (const text of [JSON.stringify(list.body), JSON.stringify(bad.body), output()]) {
      expect(text).not.toContain("SECRET-123456");
    }
    const removed = await call(h, "DELETE", "/api/ai/providers/fake/key");
    expect(removed.status).toBe(204);
    expect(await secrets.get(aiKeyAccount("fake"))).toBeNull();
  });

  it("an unknown provider is 404", async () => {
    const r = await call<ErrorBody>(h, "PUT", "/api/ai/providers/gpt-nine/key", { key: KEY });
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toContain("SECRET");
  });

  it("a 500 inside the key route answers a fixed body without the key, and logs nothing of it", async () => {
    const output = captureConsole();
    const failing: SecretStore = {
      get: async () => null,
      set: async (_a, value) => {
        throw new Error(`boom ${value}`);
      },
      delete: async () => {},
    };
    const h2 = await startHarness({ secrets: failing, ai: { providers: [fake] } });
    try {
      const r = await call<ErrorBody>(h2, "PUT", "/api/ai/providers/fake/key", { key: KEY });
      expect(r.status).toBe(500);
      expect(r.body.error).toEqual({ code: "KEY_SAVE_FAILED", message: "The key could not be saved." });
      expect(JSON.stringify(r.body)).not.toContain("SECRET");
      expect(output()).not.toContain("SECRET");
      const rows = await h2.db.execute(sql`select * from ai_provider_keys`);
      expect(rows.rows).toHaveLength(0);
    } finally {
      await h2.close();
    }
  });

  it("POST …/check answers a fresh status", async () => {
    const r = await call<{ state: string }>(h, "POST", "/api/ai/providers/fake/check");
    expect(r.status).toBe(200);
    expect(r.body.state).toBe("connected");
  });

  it("saving or removing a key forgets that provider's Check again result", async () => {
    await call(h, "PUT", "/api/ai/settings", { enabled: [] });
    const checked = async () => (await call<Listing>(h, "GET", "/api/ai/providers")).body.providers[0]?.checked;
    await call(h, "POST", "/api/ai/providers/fake/check");
    expect(await checked()).toBe(true);
    await call(h, "PUT", "/api/ai/providers/fake/key", { key: KEY });
    expect(await checked()).toBe(false);
    await call(h, "POST", "/api/ai/providers/fake/check");
    await call(h, "DELETE", "/api/ai/providers/fake/key");
    expect(await checked()).toBe(false);
    await call(h, "PUT", "/api/ai/settings", { enabled: ["fake"] });
  });

  it("GET /api/ai/usage sums the runs, cost as a string", async () => {
    const registry = createAiRegistry([fake]);
    const req = {
      task: "receipt" as const,
      file: null,
      prompt: "p",
      schema: z.object({ ok: z.string() }),
      schemaName: "r",
    };
    await runAiTask({ db: h.db, registry, companyId: h.workingId, fileId: null }, req);
    const r = await call<{ providerId: string; runs: number; knownCostMicroUsd: string }[]>(h, "GET", "/api/ai/usage");
    expect(r.status).toBe(200);
    expect(r.body).toEqual([expect.objectContaining({ providerId: "fake", runs: 1, knownCostMicroUsd: "0" })]);
    const later = await call<unknown[]>(h, "GET", "/api/ai/usage?since=2999-01-01");
    expect(later.body).toEqual([]);
    const bad = await call<ErrorBody>(h, "GET", "/api/ai/usage?since=yesterday");
    expect(bad.status).toBe(400);
  });

  it("with no business yet, settings and keys are 409 NO_BUSINESS", async () => {
    const db = await openDatabase();
    const server: Server = await new Promise((resolve) => {
      const s = createApp(db, { secrets, ai: { providers: [fake] } }).listen(0, "127.0.0.1", () => resolve(s));
    });
    const empty = { ...h, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
    try {
      const settings = await call<ErrorBody>(empty, "PUT", "/api/ai/settings", { enabled: ["fake"] });
      expect(settings.status).toBe(409);
      expect(settings.body.error.code).toBe("NO_BUSINESS");
      const key = await call<ErrorBody>(empty, "PUT", "/api/ai/providers/fake/key", { key: KEY });
      expect(key.status).toBe(409);
      expect(key.body.error.code).toBe("NO_BUSINESS");
      const local = await call<ErrorBody>(empty, "PUT", "/api/ai/local", { preset: "lmStudio" });
      expect(local.status).toBe(409);
      expect(local.body.error.code).toBe("NO_BUSINESS");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await closeDatabase(db);
    }
  });

  it("BOOKS_AI_PROVIDERS=fake registers only the fake; the real adapters refuse to exist under tests", () => {
    expect(aiProvidersFromEnv({ BOOKS_AI_PROVIDERS: "fake" }, secrets).map((p) => p.descriptor.id)).toEqual(["fake"]);
    expect(() => aiProvidersFromEnv({}, secrets)).toThrow(/inject/);
    expect(() => aiProvidersFromEnv({ BOOKS_AI_PROVIDERS: "real" }, secrets)).toThrow(/BOOKS_AI_PROVIDERS/);
  });

  it("unset, the app the owner runs offers every real provider, the local model last", () => {
    const never: typeof fetch = () => Promise.reject(new Error("no network in tests"));
    const noCli: CommandRunner = () => Promise.reject(new Error("no CLI in tests"));
    const providers = aiProvidersFromEnv({}, secrets, never, noCli);
    expect(providers.map((p) => [p.descriptor.id, p.descriptor.kind])).toEqual([
      ["claude-code", "cli"],
      ["codex", "cli"],
      ["gemini-cli", "cli"],
      ["anthropic", "api"],
      ["openai", "api"],
      ["gemini", "api"],
      ["local", "local"],
    ]);
  });

  it("BOOKS_AI_LOCAL=on adds the local provider to the fake; any other value throws", () => {
    const never: typeof fetch = () => Promise.reject(new Error("no network in tests"));
    const ids = (env: NodeJS.ProcessEnv) => aiProvidersFromEnv(env, secrets, never).map((p) => p.descriptor.id);
    expect(ids({ BOOKS_AI_PROVIDERS: "fake", BOOKS_AI_LOCAL: "on" })).toEqual(["fake", "local"]);
    expect(ids({ BOOKS_AI_PROVIDERS: "fake", BOOKS_AI_LOCAL: "" })).toEqual(["fake"]);
    expect(() => ids({ BOOKS_AI_PROVIDERS: "fake", BOOKS_AI_LOCAL: "yes" })).toThrow(/BOOKS_AI_LOCAL/);
    expect(() => ids({ BOOKS_AI_LOCAL: "off" })).toThrow(/BOOKS_AI_LOCAL/);
  });

  it("the API-key providers (with a fetch that never answers) are Anthropic, OpenAI and Gemini, in that order", () => {
    const never: typeof fetch = () => Promise.reject(new Error("no network in tests"));
    const providers = apiKeyProviders(secrets, never);
    expect(providers.map((p) => [p.descriptor.kind, p.descriptor.label])).toEqual([
      ["api", "Anthropic API (your key)"],
      ["api", "OpenAI API (your key)"],
      ["api", "Gemini API (your key)"],
    ]);
  });
});

describe("Test a run (P5-16)", () => {
  let t: Harness;
  /** Stands in for Claude Code: answers the test run, and `wrong` makes it answer in the wrong shape. */
  let wrong = false;
  const claude = createFakeAiProvider({
    id: "claude-code",
    answers: (req) => (req.task === "connectionTest" ? { ok: wrong ? "yes" : true } : undefined),
  });
  const codex = createFakeAiProvider({ id: "codex", answers: () => ({ ok: true }) });
  type TestListing = { providers: { descriptor: { id: string }; lastRun: unknown }[] };
  const lastRunOf = async (id: string) =>
    (await call<TestListing>(t, "GET", "/api/ai/providers")).body.providers.find((p) => p.descriptor.id === id)
      ?.lastRun;

  beforeAll(async () => {
    t = await startHarness({ secrets: createMemorySecretStore(), ai: { providers: [claude, codex] } });
    await call(t, "PUT", "/api/ai/settings", { enabled: ["claude-code"] });
  });
  afterAll(async () => {
    await t.close();
  });

  it("POST …/test records a connectionTest run against the business and answers its outcome", async () => {
    expect(await lastRunOf("claude-code")).toBeNull();
    const r = await call(t, "POST", "/api/ai/providers/claude-code/test", { companyId: t.workingId });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    const rows = await t.db.execute<Record<string, unknown>>(sql`select * from ai_runs`);
    expect(rows.rows).toEqual([
      expect.objectContaining({
        company_id: t.workingId,
        provider_id: "claude-code",
        task: "connectionTest",
        ok: true,
      }),
    ]);
    expect(await lastRunOf("claude-code")).toEqual({ ok: true, errorCode: null, at: expect.any(String) });
    const usage = await call<{ providerId: string; runs: number }[]>(t, "GET", "/api/ai/usage");
    expect(usage.body).toEqual([expect.objectContaining({ providerId: "claude-code", runs: 1 })]);
  });

  it("a failed test run answers its code and plain message, and shows as the last run", async () => {
    wrong = true;
    try {
      const r = await call(t, "POST", "/api/ai/providers/claude-code/test", { companyId: t.workingId });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({
        ok: false,
        code: "INVALID_OUTPUT",
        message: "The AI provider's answer didn't match the expected format. (test provider)",
      });
      expect(await lastRunOf("claude-code")).toEqual({
        ok: false,
        errorCode: "INVALID_OUTPUT",
        at: expect.any(String),
      });
    } finally {
      wrong = false;
    }
  });

  it("a provider that is off is refused, sends nothing and records nothing", async () => {
    const run = vi.spyOn(codex, "run");
    const r = await call(t, "POST", "/api/ai/providers/codex/test", { companyId: t.workingId });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ ok: false, code: "DISABLED" });
    expect(run).not.toHaveBeenCalled();
    expect(await lastRunOf("codex")).toBeNull();
  });

  it("the mirror is READ_ONLY_COMPANY; an unknown business or provider is 404; no business is 400", async () => {
    const mirror = await call<ErrorBody>(t, "POST", "/api/ai/providers/claude-code/test", { companyId: t.mirrorId });
    expect(mirror.status).toBe(409);
    expect(mirror.body.error.code).toBe("READ_ONLY_COMPANY");
    const unknown = await call<ErrorBody>(t, "POST", "/api/ai/providers/claude-code/test", { companyId: "nope" });
    expect(unknown.status).toBe(404);
    const provider = await call<ErrorBody>(t, "POST", "/api/ai/providers/gpt-nine/test", { companyId: t.workingId });
    expect(provider.status).toBe(404);
    const missing = await call<ErrorBody>(t, "POST", "/api/ai/providers/claude-code/test", {});
    expect(missing.status).toBe(400);
  });
});

describe("The local model (Ollama, LM Studio), against the mock only", () => {
  let l: Harness;
  let mock: OpenAiStyleMock;
  const localSecrets = createMemorySecretStore();
  /** Stands in for a CLI provider, which takes no key. */
  const cliFake = createFakeAiProvider({ id: "claude-code", answers: () => ({ ok: true }) });
  const cli = { ...cliFake, descriptor: { ...cliFake.descriptor, kind: "cli" as const } };
  const PRESETS = { ollama: "http://localhost:11434/v1", lmStudio: "http://localhost:1234/v1" };
  type LocalBody = {
    preset: string;
    address: string;
    textModel: string | null;
    photoModel: string | null;
    presets: Record<string, string>;
  };
  type LocalListing = {
    providers: {
      descriptor: { id: string; kind: string; models: string[] | null; defaultModel: string | null };
      checked: boolean;
    }[];
  };
  const localOf = async () =>
    (await call<LocalListing>(l, "GET", "/api/ai/providers")).body.providers.find((p) => p.descriptor.id === "local");

  /** Refuses (and records) Ollama's and LM Studio's own ports: the lmStudio preset is saved here for a moment. */
  const net = guardedFetch();
  const local = createLocalModelProvider({ secrets: localSecrets, fetch: net });

  beforeAll(async () => {
    mock = await startOpenAiStyleMock();
    l = await startHarness({ secrets: localSecrets, ai: { providers: [cli, local] } });
  });
  afterAll(async () => {
    await l.close();
    await mock.close();
  });
  // Each test starts from no saved row, set straight on the provider: a PUT of the Ollama preset would make a real
  // port the live address.
  beforeEach(async () => {
    await l.db.execute(sql`delete from app_settings where key = 'ai.local'`);
    local.configure(DEFAULT_LOCAL_MODEL_SETTINGS);
  });
  afterEach(() => {
    mock.reset();
    expect(net.strays).toEqual([]);
  });

  it("GET /api/ai/local answers the Ollama preset, no models and both presets, contacting nobody", async () => {
    const r = await call<LocalBody>(l, "GET", "/api/ai/local");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      preset: "ollama",
      address: PRESETS.ollama,
      textModel: null,
      photoModel: null,
      presets: PRESETS,
    });
    expect(mock.requests).toEqual([]);
  });

  it("PUT /api/ai/local saves a preset, and the provider uses it at once", async () => {
    const lm = await call<LocalBody>(l, "PUT", "/api/ai/local", { preset: "lmStudio" });
    expect(lm.status).toBe(200);
    expect(lm.body).toMatchObject({ preset: "lmStudio", address: PRESETS.lmStudio, presets: PRESETS });
    const r = await call<LocalBody>(l, "PUT", "/api/ai/local", { address: mock.baseUrl, textModel: "qwen2.5:7b" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ preset: "custom", address: mock.baseUrl, textModel: "qwen2.5:7b" });
    expect((await localOf())?.descriptor).toMatchObject({ kind: "local", defaultModel: "qwen2.5:7b" });
    expect((await call<LocalBody>(l, "GET", "/api/ai/local")).body).toMatchObject({ textModel: "qwen2.5:7b" });
    expect(mock.requests).toEqual([]);
  });

  it("PUT /api/ai/local refuses an address off this computer; nothing is saved", async () => {
    const before = (await call<LocalBody>(l, "GET", "/api/ai/local")).body;
    const r = await call<ErrorBody>(l, "PUT", "/api/ai/local", { address: "http://10.0.0.2:11434/v1" });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toContain("localhost");
    expect((await call<LocalBody>(l, "GET", "/api/ai/local")).body).toEqual(before);
    const bad = await call<ErrorBody>(l, "PUT", "/api/ai/local", { preset: "cloud" });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("POST /api/ai/providers/local/check probes the address and lists the models", async () => {
    await call(l, "PUT", "/api/ai/local", { address: mock.baseUrl, textModel: "qwen2.5:7b" });
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b", "gemma3:4b"]) });
    const r = await call<{ state: string }>(l, "POST", "/api/ai/providers/local/check");
    expect(r.status).toBe(200);
    expect(r.body.state).toBe("connected");
    expect(mock.requests.map((q) => `${q.method} ${q.path}`)).toEqual(["GET /v1/models"]);
    expect((await localOf())?.descriptor.models).toEqual(["gemma3:4b", "qwen2.5:7b"]);
  });

  it("saving the local settings forgets the local Check again result", async () => {
    await call(l, "PUT", "/api/ai/local", { address: mock.baseUrl, textModel: "qwen2.5:7b" });
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b"]) });
    await call(l, "POST", "/api/ai/providers/local/check");
    expect((await localOf())?.checked).toBe(true);
    await call(l, "PUT", "/api/ai/local", { textModel: "llama3.1:8b" });
    expect((await localOf())?.checked).toBe(false);
  });

  it("PUT and DELETE /api/ai/providers/local/key work; a CLI's is still 404", async () => {
    const put = await call(l, "PUT", "/api/ai/providers/local/key", { key: KEY });
    expect(put.status).toBe(204);
    expect(await localSecrets.get(aiKeyAccount("local"))).toBe(KEY);
    const removed = await call(l, "DELETE", "/api/ai/providers/local/key");
    expect(removed.status).toBe(204);
    expect(await localSecrets.get(aiKeyAccount("local"))).toBeNull();
    const cliKey = await call<ErrorBody>(l, "PUT", "/api/ai/providers/claude-code/key", { key: KEY });
    expect(cliKey.status).toBe(404);
  });

  it("Test a run works on the local provider", async () => {
    await call(l, "PUT", "/api/ai/local", { address: mock.baseUrl, textModel: "qwen2.5:7b" });
    await call(l, "PUT", "/api/ai/settings", { enabled: ["local"] });
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b"]) });
    mock.on("POST", "/v1/chat/completions", { body: chatAnswer('{"ok":true}') });
    try {
      const r = await call(l, "POST", "/api/ai/providers/local/test", { companyId: l.workingId });
      expect(r.status).toBe(200);
      expect(r.body).toEqual({ ok: true });
      const sent = mock.requests.find((q) => q.path === "/v1/chat/completions");
      expect(JSON.parse(sent?.body ?? "{}")).toMatchObject({ model: "qwen2.5:7b" });
    } finally {
      await call(l, "PUT", "/api/ai/settings", { enabled: [] });
    }
  });
});
