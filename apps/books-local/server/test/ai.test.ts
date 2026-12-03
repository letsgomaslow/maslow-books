import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  aiKeyAccount,
  closeDatabase,
  createAiRegistry,
  createFakeAiProvider,
  createMemorySecretStore,
  openDatabase,
  runAiTask,
  type SecretStore,
} from "@maslow/books-core";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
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

  it("a key save that lost to another writer is 409 BUSY, without the key", async () => {
    const output = captureConsole();
    const busy: SecretStore = {
      get: async () => null,
      set: async (_a, value) => {
        const driver = Object.assign(new Error("deadlock detected"), { code: "40P01" });
        throw new Error(`boom ${value}`, { cause: new Error("Failed query", { cause: driver }) });
      },
      delete: async () => {},
    };
    const h2 = await startHarness({ secrets: busy, ai: { providers: [fake] } });
    try {
      const r = await call<ErrorBody>(h2, "PUT", "/api/ai/providers/fake/key", { key: KEY });
      expect(r.status).toBe(409);
      expect(r.body.error).toEqual({ code: "BUSY", message: "Someone else is changing these books. Try again." });
      expect(output()).not.toContain("SECRET");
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
