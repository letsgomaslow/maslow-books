// The local model adapter (Ollama, LM Studio) against the OpenAI-style mock only: never a real model server.
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createLocalModelProvider, type LocalModelProvider } from "../src/ai/api/local-openai.ts";
import { createFakeAiProvider } from "../src/ai/fake.ts";
import { createAiRegistry } from "../src/ai/registry.ts";
import { runAiTask } from "../src/ai/run.ts";
import type { AiErrorCode } from "../src/ai/types.ts";
import { autoCategorizePrompt, autoCategorySchema } from "../src/categorize/categorize.ts";
import type { WaitingGroup } from "../src/categorize/waiting.ts";
import type { BooksDb } from "../src/db/client.ts";
import { aiRuns, appSettings } from "../src/db/schema.ts";
import { createCompany } from "../src/ledger/company.ts";
import { createMemorySecretStore } from "../src/secret-store/memory.ts";
import { aiKeyAccount, type SecretStore } from "../src/secret-store/store.ts";
import { getAiSettings, updateAiSettings } from "../src/settings/app-settings.ts";
import {
  DEFAULT_LOCAL_MODEL_SETTINGS,
  type LocalModelSettings,
  loadLocalModelSettings,
  updateLocalModelSettings,
} from "../src/settings/local-model.ts";
import { newTestDb } from "./helpers.ts";
import {
  chatAnswer,
  closedLocalPort,
  modelList,
  type OpenAiStyleMock,
  type OpenAiStyleReply,
  startOpenAiStyleMock,
} from "./support/mock-server.ts";

const TEXT_MODEL = "qwen2.5:7b";
const okSchema = z.object({ ok: z.boolean() });

let mock: OpenAiStyleMock;
let db: BooksDb;
let companyId: string;

beforeAll(async () => {
  mock = await startOpenAiStyleMock();
  db = await newTestDb();
  companyId = (await createCompany(db, { name: "Acme", booksStartDate: "2025-01-01" }, "test")).id;
});
afterAll(async () => {
  await mock.close();
});
beforeEach(async () => {
  mock.reset();
  await db.execute(sql`delete from app_settings where key in ('ai', 'ai.local')`);
  await db.delete(aiRuns);
});

/** The provider on the mock's address with a text model, unless `settings` says otherwise. */
function localOn(settings: Partial<LocalModelSettings> = {}, secrets: SecretStore = createMemorySecretStore()) {
  const p = createLocalModelProvider({ secrets, fetch: globalThis.fetch });
  p.configure({
    ...DEFAULT_LOCAL_MODEL_SETTINGS,
    preset: "custom",
    address: mock.baseUrl,
    textModel: TEXT_MODEL,
    ...settings,
  });
  return p;
}

const textRequest = (extra: { model?: string; timeoutMs?: number } = {}) => ({
  task: "categorySuggestion" as const,
  file: null,
  prompt: 'Answer with {"ok": true}.',
  schema: okSchema,
  schemaName: "ok_answer",
  ...extra,
});

/** The recorded chat completions requests' bodies. */
const chatBodies = () =>
  mock.requests
    .filter((r) => r.method === "POST" && r.path === "/v1/chat/completions")
    .map((r) => JSON.parse(r.body) as Record<string, unknown>);

/** A fetch that records each address and contacts nobody (it always fails), for "no request was made". */
function countingFetch(): { fetch: typeof globalThis.fetch; calls: string[] } {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    calls.push(String(input));
    throw new TypeError("fetch failed");
  };
  return { fetch, calls };
}

type Message = { role: string; content: { type: string; text?: string }[] };

/** The first message of a recorded chat completions body. */
const messageOf = (body: Record<string, unknown> | undefined): Message | undefined =>
  (body?.messages as Message[] | undefined)?.[0];

const localhostOf = (address: string) => address.replace("127.0.0.1", "localhost");

describe("status", () => {
  it("without probe, contacts nobody", async () => {
    expect(await localOn().status()).toMatchObject({ state: "connected", detail: "Not checked yet" });
    // With no `configure`, the Ollama preset's address is held: a counting fetch proves it is never contacted.
    const spy = countingFetch();
    const unconfigured = createLocalModelProvider({ secrets: createMemorySecretStore(), fetch: spy.fetch });
    expect(await unconfigured.status()).toMatchObject({ state: "connected", detail: "Not checked yet" });
    expect(unconfigured.descriptor.defaultModel).toBeNull();
    expect(spy.calls).toEqual([]);
    expect(mock.requests).toEqual([]);
  });

  it("with probe, lists the models and remembers them", async () => {
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b", "llama3.1:8b"]) });
    const p = localOn();
    expect(p.descriptor.models).toBeNull();
    expect(await p.status({ probe: true })).toMatchObject({ state: "connected", problems: [] });
    expect(p.descriptor.models).toEqual(["llama3.1:8b", "qwen2.5:7b"]);
    expect(mock.requests.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /v1/models"]);
  });

  it("the descriptor says files stay on this computer and costs nothing", () => {
    const d = localOn().descriptor;
    expect(d).toMatchObject({
      id: "local",
      kind: "local",
      vendor: "Local",
      label: "Local model (Ollama or LM Studio)",
      dataNote: "Files stay on this computer",
      defaultModel: TEXT_MODEL,
      personalUseOnly: false,
    });
    expect(d.capabilities).toEqual({
      pdf: false,
      pdfText: true,
      image: false,
      structuredJson: true,
      reportsUsage: true,
      reportsCost: true,
    });
    expect(localOn({ photoModel: "qwen2.5vl:7b" }).descriptor.capabilities.image).toBe(true);
  });

  it("a new address forgets the remembered models", async () => {
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b"]) });
    const p = localOn();
    await p.status({ probe: true });
    p.configure({ ...DEFAULT_LOCAL_MODEL_SETTINGS, address: mock.baseUrl, textModel: "llama3.1:8b" });
    expect(p.descriptor.models).toEqual(["qwen2.5:7b"]);
    p.configure({ ...DEFAULT_LOCAL_MODEL_SETTINGS, textModel: "llama3.1:8b" });
    expect(p.descriptor.models).toBeNull();
  });

  it("a refused connection is serverNotRunning", async () => {
    const p = localOn({ address: await closedLocalPort() });
    expect((await p.status({ probe: true })).state).toBe("serverNotRunning");
    const r = await p.run(textRequest());
    expect(r).toMatchObject({ ok: false, code: "SERVER_NOT_RUNNING" });
  });

  it("a refused connection on localhost is serverNotRunning too", async () => {
    const p = localOn({ address: localhostOf(await closedLocalPort()) });
    expect((await p.status({ probe: true })).state).toBe("serverNotRunning");
    expect(await p.run(textRequest())).toMatchObject({ ok: false, code: "SERVER_NOT_RUNNING" });
  });

  it("the model list keeps only sane ids", async () => {
    const data = [{ id: "b" }, { id: "x".repeat(201) }, { id: 42 }, { id: "a" }, { id: "b" }, { id: "" }, { no: 1 }];
    mock.on("GET", "/v1/models", { body: { object: "list", data } });
    const p = localOn();
    await p.status({ probe: true });
    expect(p.descriptor.models).toEqual(["a", "b"]);
  });

  it("a /models answer over 2 MB is cut off", async () => {
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b"]) });
    const p = localOn();
    await p.status({ probe: true });
    mock.on("GET", "/v1/models", { body: `{"data":["${"x".repeat(3 * 1024 * 1024)}"]}`, chunked: true });
    expect(await p.status({ probe: true })).toMatchObject({
      state: "connected",
      problems: ["Couldn't list the models right now. Check again."],
    });
    expect(p.descriptor.models).toEqual(["qwen2.5:7b"]);
  });

  it("401 is keyInvalid; a saved key is sent as a bearer token; none is sent without one", async () => {
    mock.on("GET", "/v1/models", { body: modelList([TEXT_MODEL]) });
    await localOn().status({ probe: true });
    expect(mock.requests.at(-1)?.authorization).toBeUndefined();
    const secrets = createMemorySecretStore();
    await secrets.set(aiKeyAccount("local"), "lmstudio-key-1");
    const keyed = localOn({}, secrets);
    await keyed.status({ probe: true });
    expect(mock.requests.at(-1)?.authorization).toBe("Bearer lmstudio-key-1");
    mock.on("GET", "/v1/models", { status: 401, body: { error: { message: "bad key" } } });
    expect((await keyed.status({ probe: true })).state).toBe("keyInvalid");
    mock.on("POST", "/v1/chat/completions", { status: 401, body: { error: { message: "bad key" } } });
    expect(await keyed.run(textRequest())).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    expect(mock.requests.at(-1)?.authorization).toBe("Bearer lmstudio-key-1");
  });

  it("no text model: connected, with 'Choose a model below.'", async () => {
    mock.on("GET", "/v1/models", { body: modelList([TEXT_MODEL]) });
    const p = localOn({ textModel: null });
    expect(await p.status()).toMatchObject({ state: "connected", problems: ["Choose a model below."] });
    expect(await p.status({ probe: true })).toMatchObject({ state: "connected", problems: ["Choose a model below."] });
    expect(await p.run(textRequest())).toMatchObject({
      ok: false,
      code: "UNSUPPORTED_INPUT",
      message: "Choose a model for the local model in Settings → AI providers.",
    });
    expect(chatBodies()).toEqual([]);
  });
});

describe("text runs", () => {
  it("a text run sends chat completions with a strict json_schema and parses the content", async () => {
    mock.on("POST", "/v1/chat/completions", {
      body: chatAnswer('{"ok":true}', { usage: { prompt_tokens: 12, completion_tokens: 3 } }),
    });
    const r = await localOn().run(textRequest());
    expect(r).toEqual({
      ok: true,
      value: { ok: true },
      usage: { inputTokens: 12, outputTokens: 3, costMicroUsd: 0n, costSource: "provider" },
      model: TEXT_MODEL,
    });
    const [body] = chatBodies();
    const format = body?.response_format as { type: string; json_schema: { strict: boolean; schema: object } };
    expect(body?.model).toBe(TEXT_MODEL);
    expect(body?.stream).toBe(false);
    expect(format.type).toBe("json_schema");
    expect(format.json_schema.strict).toBe(true);
    expect(format.json_schema.schema).not.toHaveProperty("$schema");
    const message = messageOf(body);
    expect(message?.role).toBe("user");
    expect(message?.content.at(-1)).toEqual({ type: "text", text: textRequest().prompt });
  });

  it("unwraps a fenced json answer", async () => {
    mock.on("POST", "/v1/chat/completions", { body: chatAnswer('```json\n{"ok":true}\n```') });
    expect(await localOn().run(textRequest())).toMatchObject({ ok: true, value: { ok: true } });
  });

  const BIG = `leaky ${"x".repeat(3 * 1024 * 1024)}`;
  const cases: [string, OpenAiStyleReply, AiErrorCode][] = [
    ["broken JSON", { body: chatAnswer('{"ok": tru leaky') }, "INVALID_OUTPUT"],
    ["schema mismatch", { body: chatAnswer('{"ok":"leaky"}') }, "INVALID_OUTPUT"],
    ["empty content", { body: chatAnswer("") }, "NO_STRUCTURED_OUTPUT"],
    ["cut short", { body: chatAnswer('{"ok": leaky', { finishReason: "length" }) }, "NO_STRUCTURED_OUTPUT"],
    ["a refusal", { body: chatAnswer("", { refusal: "leaky: I won't" }) }, "REFUSED"],
    ["404", { status: 404, body: { error: { message: "leaky model not found" } } }, "PROVIDER_ERROR"],
    ["429", { status: 429, body: { error: { message: "leaky busy" } } }, "RATE_LIMITED"],
    ["503", { status: 503, body: { error: { message: "leaky loading" } } }, "RATE_LIMITED"],
    ["500", { status: 500, body: { error: { message: "leaky crash" } } }, "PROVIDER_ERROR"],
    ["a 3 MB body with a content-length", { body: BIG }, "PROVIDER_ERROR"],
    ["a 3 MB chunked body", { body: BIG, chunked: true }, "PROVIDER_ERROR"],
    ["an answer with no choices", { body: { leaky: true } }, "PROVIDER_ERROR"],
  ];
  it.each(cases)("%s → its code, with none of the server's words", async (_name, reply, code) => {
    mock.on("POST", "/v1/chat/completions", reply);
    const r = await localOn().run(textRequest());
    expect(r).toMatchObject({ ok: false, code, model: TEXT_MODEL });
    // Every server text above carries "leaky"; none may reach the message.
    if (!r.ok) expect(r.message).not.toContain("leaky");
  });

  it("404 says the model isn't on this computer", async () => {
    mock.on("POST", "/v1/chat/completions", { status: 404, body: {} });
    const r = await localOn().run(textRequest());
    expect(r.ok ? "" : r.message).toContain("Local model: that model isn't on this computer");
  });

  it("runs on its own text model, whatever req.model or models.local say", async () => {
    mock.on("GET", "/v1/models", { body: modelList([TEXT_MODEL]) });
    mock.on("POST", "/v1/chat/completions", { body: chatAnswer('{"ok":true}') });
    const p = localOn();
    expect(await p.run(textRequest({ model: "other" }))).toMatchObject({ ok: true, model: TEXT_MODEL });
    expect(chatBodies().at(-1)?.model).toBe(TEXT_MODEL);

    const stored = { enabled: ["local"], defaultProvider: "local", overrides: {}, models: { local: "stray" } };
    await db.insert(appSettings).values({ key: "ai", value: { ...stored, autoCategorize: true } });
    expect((await getAiSettings(db)).models.local).toBe("stray");
    const ctx = { db, registry: createAiRegistry([p]), companyId, fileId: null };
    expect(await runAiTask(ctx, textRequest())).toMatchObject({ ok: true, model: TEXT_MODEL });
    expect(chatBodies().at(-1)?.model).toBe(TEXT_MODEL);
    const runs = await db.select().from(aiRuns).where(eq(aiRuns.companyId, companyId));
    expect(runs.map((r) => [r.providerId, r.model])).toEqual([["local", TEXT_MODEL]]);
  });

  it("a slow answer times out", async () => {
    mock.on("POST", "/v1/chat/completions", { body: chatAnswer('{"ok":true}'), delayMs: 500 });
    expect(await localOn().run(textRequest({ timeoutMs: 100 }))).toMatchObject({ ok: false, code: "TIMEOUT" });
  });

  it("a redirect is never followed", async () => {
    // The target is the mock itself, so a followed redirect would show as a second recorded request.
    mock.on("POST", "/v1/chat/completions", { redirectTo: `${mock.baseUrl}/elsewhere` });
    expect((await localOn().run(textRequest())).ok).toBe(false);
    expect(mock.requests).toHaveLength(1);
  });

  it("an address edited to another machine is refused before any request", async () => {
    const spy = countingFetch();
    const p = createLocalModelProvider({ secrets: createMemorySecretStore(), fetch: spy.fetch });
    p.configure({ preset: "custom", address: "http://192.168.1.5:11434/v1", textModel: TEXT_MODEL, photoModel: null });
    expect(await p.run(textRequest())).toMatchObject({ ok: false, code: "UNSUPPORTED_INPUT" });
    expect((await p.status({ probe: true })).state).toBe("serverNotRunning");
    expect(spy.calls).toEqual([]);
  });

  it("refuses to exist under tests without an injected fetch", () => {
    expect(() => createLocalModelProvider({ secrets: createMemorySecretStore() })).toThrow(/inject/);
  });
});

describe("loading the settings and running a task", () => {
  it("loadLocalModelSettings configures the registry's local provider", async () => {
    const p: LocalModelProvider = createLocalModelProvider({
      secrets: createMemorySecretStore(),
      fetch: globalThis.fetch,
    });
    await updateLocalModelSettings(db, { address: mock.baseUrl, textModel: "llama3.1:8b" }, "test");
    await loadLocalModelSettings(db, createAiRegistry([p]));
    expect(p.descriptor.defaultModel).toBe("llama3.1:8b");
    const fakeOnly = createAiRegistry([createFakeAiProvider({ answers: () => undefined })]);
    await expect(loadLocalModelSettings(db, fakeOnly)).resolves.toBeUndefined();
  });

  it("a category suggestion runs on the local provider", async () => {
    const p = createLocalModelProvider({ secrets: createMemorySecretStore(), fetch: globalThis.fetch });
    const registry = createAiRegistry([p]);
    await updateAiSettings(db, { enabled: ["local"], defaultProvider: "local" }, "test");
    await updateLocalModelSettings(db, { address: mock.baseUrl, textModel: TEXT_MODEL }, "test");
    await loadLocalModelSettings(db, registry);
    const names = ["Software & Apps", "Travel", "Meals & Entertainment"];
    const group: WaitingGroup = {
      key: "FIGMA (out)",
      groupKey: "FIGMA",
      direction: "out",
      count: 2,
      totalCents: -3000n,
      entryIds: [],
    };
    const suggestions = [{ group: "FIGMA (out)", ledgerName: "Software & Apps", sure: true, why: "Design app" }];
    mock.on("GET", "/v1/models", { body: modelList([TEXT_MODEL]) });
    mock.on("POST", "/v1/chat/completions", { body: chatAnswer(JSON.stringify({ suggestions })) });
    const r = await runAiTask(
      { db, registry, companyId, fileId: null },
      {
        task: "categorySuggestion",
        file: null,
        prompt: autoCategorizePrompt([group], names),
        schema: autoCategorySchema,
        schemaName: "auto_categories",
      },
    );
    expect(r).toMatchObject({ ok: true, value: { suggestions } });
    const runs = await db.select().from(aiRuns).where(eq(aiRuns.companyId, companyId));
    expect(runs.map((x) => [x.providerId, x.ok, x.costMicroUsd])).toEqual([["local", true, 0n]]);
    const [body] = chatBodies();
    const message = messageOf(body);
    const text = message?.content.map((c) => c.text ?? "").join("\n") ?? "";
    for (const name of names) expect(text).toContain(name);
    const format = JSON.stringify(body?.response_format);
    for (const name of names) expect(format).not.toContain(name);
  });
});
