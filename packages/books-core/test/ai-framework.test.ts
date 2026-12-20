import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createFakeAiProvider } from "../src/ai/fake.ts";
import { estimateCostMicroUsd } from "../src/ai/prices.ts";
import { createAiRegistry } from "../src/ai/registry.ts";
import { runAiTask, testProviderRun } from "../src/ai/run.ts";
import { toStrictJsonSchema } from "../src/ai/schema.ts";
import {
  type AiProvider,
  type AiRequest,
  type AiTask,
  aiErrorMessage,
  aiFailure,
  type ProviderStatus,
  refusedBeforeSending,
} from "../src/ai/types.ts";
import { aiUsageSummary } from "../src/ai/usage.ts";
import type { BooksDb } from "../src/db/client.ts";
import { statementJsonSchema } from "../src/import/ai/statement.ts";
import { categorySuggestionsSchema } from "../src/import/ai/suggest.ts";
import { createCompany } from "../src/ledger/company.ts";
import { createMemorySecretStore } from "../src/secret-store/memory.ts";
import { aiKeyAccount } from "../src/secret-store/store.ts";
import {
  AiSettingsError,
  getAiSettings,
  removeProviderKey,
  setProviderKey,
  updateAiSettings,
} from "../src/settings/app-settings.ts";
import { newTestDb } from "./helpers.ts";

let db: BooksDb;
let companyId: string;
let dir: string;
let pdf: string;
let png: string;

const PROMPT = "PROMPT-TEXT-never-stored-7f3a";
const ANSWER = { merchant: "OUTPUT-TEXT-never-stored-91bc", total: "12.34" };
const answerSchema = z.object({ merchant: z.string(), total: z.string() });
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

function request(over: Partial<Omit<AiRequest<z.infer<typeof answerSchema>>, "task">> & { task?: AiTask } = {}) {
  return { task: "receipt" as const, file: null, prompt: PROMPT, schema: answerSchema, schemaName: "receipt", ...over };
}

async function dumpAllTables(): Promise<string> {
  const tables = await db.execute<{ name: string }>(
    sql`select table_name as name from information_schema.tables where table_schema = 'public'`,
  );
  let out = "";
  for (const { name } of tables.rows) {
    const rows = await db.execute<{ j: string }>(sql.raw(`select row_to_json(t)::text as j from "${name}" t`));
    out += rows.rows.map((r) => r.j).join("\n");
  }
  return out;
}

beforeAll(async () => {
  db = await newTestDb();
  ({ id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2025-01-01" }, "test"));
  await createCompany(db, { name: "Mirror", booksStartDate: "2025-01-01", kind: "mirror" }, "test");
  dir = await mkdtemp(join(tmpdir(), "books-ai-"));
  pdf = join(dir, "statement.pdf");
  png = join(dir, "receipt.png");
  await writeFile(pdf, "%PDF-1.4 fake statement bytes");
  await writeFile(png, "fake png bytes");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("AI framework", () => {
  it("override beats default", async () => {
    const used: string[] = [];
    const answering = (name: string) => () => {
      used.push(name);
      return ANSWER;
    };
    // ProviderId is a closed set, so two fakes stand in under real ids.
    const a = createFakeAiProvider({ id: "claude-code", answers: answering("a") });
    const b = createFakeAiProvider({ id: "codex", answers: answering("b") });
    const registry = createAiRegistry([a, b]);
    await updateAiSettings(
      db,
      { enabled: ["claude-code", "codex"], defaultProvider: "claude-code", overrides: { receipt: "codex" } },
      "test",
    );
    const r = await runAiTask({ db, registry, companyId, fileId: null }, request());
    expect(r.ok).toBe(true);
    await runAiTask({ db, registry, companyId, fileId: null }, request({ task: "categorySuggestion" }));
    expect(used).toEqual(["b", "a"]);
  });

  it("no chosen provider is NO_PROVIDER", async () => {
    const registry = createAiRegistry([createFakeAiProvider({ answers: () => ANSWER })]);
    await updateAiSettings(db, { enabled: [], defaultProvider: null, overrides: {} }, "test");
    const r = await runAiTask({ db, registry, companyId, fileId: null }, request());
    expect(r).toMatchObject({ ok: false, code: "NO_PROVIDER" });
  });

  it("disabled provider is refused, and its run is not called", async () => {
    const fake = createFakeAiProvider({ answers: () => ANSWER });
    const run = vi.spyOn(fake, "run");
    await updateAiSettings(db, { enabled: [], defaultProvider: "fake", overrides: {} }, "test");
    const r = await runAiTask({ db, registry: createAiRegistry([fake]), companyId, fileId: null }, request());
    expect(r).toMatchObject({ ok: false, code: "DISABLED" });
    expect(run).not.toHaveBeenCalled();
  });

  it("unsupported input is refused, not faked", async () => {
    const fake = createFakeAiProvider({ capabilities: { pdf: false }, answers: () => ANSWER });
    const run = vi.spyOn(fake, "run");
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    const file = { path: pdf, mediaType: "application/pdf" };
    const r = await runAiTask(
      { db, registry: createAiRegistry([fake]), companyId, fileId: null },
      request({ task: "statement", file }),
    );
    expect(r).toMatchObject({ ok: false, code: "UNSUPPORTED_INPUT" });
    if (r.ok) throw new Error("expected a refusal");
    expect(r.message).toBe(
      "Test provider can't read PDFs. Choose another provider for statements in Settings → AI providers.",
    );
    expect(run).not.toHaveBeenCalled();
  });

  it("a provider that isn't connected is refused with its state's code", async () => {
    const states: [ProviderStatus["state"], string][] = [
      ["notInstalled", "NOT_INSTALLED"],
      ["installedNotSignedIn", "NOT_SIGNED_IN"],
      ["keyMissing", "KEY_MISSING"],
    ];
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    for (const [state, code] of states) {
      const fake = createFakeAiProvider({ status: { state }, answers: () => ANSWER });
      const r = await runAiTask({ db, registry: createAiRegistry([fake]), companyId, fileId: null }, request());
      expect(r).toMatchObject({ ok: false, code });
    }
  });

  it("the fake answers by the file's sha256; an unknown file is NO_STRUCTURED_OUTPUT", async () => {
    const answers = new Map<string, unknown>([[sha("fake png bytes"), ANSWER]]);
    const fake = createFakeAiProvider({ answers });
    const image = { path: png, mediaType: "image/png" };
    expect(await fake.run(request({ file: image }))).toMatchObject({ ok: true, value: ANSWER });
    const other = { path: pdf, mediaType: "application/pdf" };
    expect(await fake.run(request({ file: other }))).toMatchObject({ ok: false, code: "NO_STRUCTURED_OUTPUT" });
    const bad = createFakeAiProvider({ answers: () => ({ merchant: 7 }) });
    expect(await bad.run(request())).toMatchObject({ ok: false, code: "INVALID_OUTPUT" });
  });

  it("every run is recorded without content", async () => {
    await db.execute(sql`delete from ai_runs`);
    const usage = { inputTokens: 1200, outputTokens: 300, costMicroUsd: 10_800n, costSource: "estimate" as const };
    const fake = createFakeAiProvider({ answers: () => ANSWER, usage });
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    const r = await runAiTask(
      { db, registry: createAiRegistry([fake]), companyId, fileId: null },
      request({ file: { path: png, mediaType: "image/png" } }),
    );
    expect(r).toMatchObject({ ok: true, value: ANSWER });
    const rows = await db.execute<Record<string, unknown>>(sql`select * from ai_runs`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({
      company_id: companyId,
      provider_id: "fake",
      task: "receipt",
      ok: true,
      error_code: null,
      input_tokens: 1200,
      output_tokens: 300,
      cost_source: "estimate",
    });
    expect(String(rows.rows[0]?.cost_micro_usd)).toBe("10800");
    const dump = await dumpAllTables();
    for (const secret of [PROMPT, ANSWER.merchant, "receipt.png"]) expect(dump).not.toContain(secret);
  });

  it("usage summary per provider sums runs, failures, tokens and known cost", async () => {
    await db.execute(sql`delete from ai_runs`);
    const priced = { inputTokens: 100, outputTokens: 10, costMicroUsd: 500n, costSource: "provider" as const };
    const unpriced = { inputTokens: 50, outputTokens: 5, costMicroUsd: null, costSource: null };
    const estimated = { inputTokens: 10, outputTokens: 1, costMicroUsd: 7n, costSource: "estimate" as const };
    const ctx = (p: AiProvider) => ({ db, registry: createAiRegistry([p]), companyId, fileId: null });
    await updateAiSettings(db, { enabled: ["fake", "codex"], defaultProvider: "fake", overrides: {} }, "test");
    await runAiTask(ctx(createFakeAiProvider({ answers: () => ANSWER, usage: priced })), request());
    await runAiTask(ctx(createFakeAiProvider({ answers: () => ANSWER, usage: priced })), request());
    await runAiTask(ctx(createFakeAiProvider({ answers: () => ({}), usage: unpriced })), request());
    await runAiTask(ctx(createFakeAiProvider({ answers: () => ANSWER, usage: estimated })), request());
    await updateAiSettings(db, { defaultProvider: "codex" }, "test");
    await runAiTask(ctx(createFakeAiProvider({ id: "codex", answers: () => ANSWER, usage: unpriced })), request());
    const summary = await aiUsageSummary(db, {});
    expect(summary.find((s) => s.providerId === "fake")).toEqual({
      providerId: "fake",
      runs: 4,
      failures: 1,
      inputTokens: 260,
      outputTokens: 26,
      knownCostMicroUsd: 1007n,
      runsWithoutCost: 1,
      estimatedCostRuns: 1,
    });
    expect(summary.find((s) => s.providerId === "codex")).toMatchObject({
      runs: 1,
      runsWithoutCost: 1,
      estimatedCostRuns: 0,
    });
    expect(await aiUsageSummary(db, { since: "2999-01-01" })).toEqual([]);
  });

  it("strict schemas: an optional field fails; the statement and receipt schemas pass", () => {
    expect(() => toStrictJsonSchema(z.object({ a: z.string(), b: z.string().optional() }))).toThrow(/b/);
    expect(() => toStrictJsonSchema(z.object({ a: z.object({ b: z.number() }).loose() }))).toThrow();
    // Task 21's StatementJson as shipped; the shape Task 24 (ReceiptJson) will use. Optional fields are nullable.
    const receipt = z.object({
      merchant: z.string(),
      date: z.string(),
      total: z.string(),
      tax: z.string().nullable(),
      currency: z.string(),
      lineItems: z.array(z.object({ description: z.string(), amount: z.string() })),
      suggestedCategory: z.string().nullable(),
    });
    for (const schema of [statementJsonSchema, categorySuggestionsSchema, receipt]) {
      const json = toStrictJsonSchema(schema) as { additionalProperties: unknown; required: string[] };
      expect(json.additionalProperties).toBe(false);
      expect(json.required.length).toBeGreaterThan(0);
    }
  });

  it("prices: estimates from the dated table; an unknown model is null", () => {
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, costMicroUsd: null, costSource: null };
    expect(estimateCostMicroUsd("anthropic", "claude-opus-5-5", usage)).toBe(24_000_000n);
    expect(estimateCostMicroUsd("anthropic", "claude-sonnet-5-5", usage)).toBe(12_000_000n);
    expect(estimateCostMicroUsd("anthropic", "claude-haiku-5-5", usage)).toBe(600_000n);
    expect(estimateCostMicroUsd("anthropic", "claude-unknown", usage)).toBeNull();
    expect(estimateCostMicroUsd("openai", "claude-opus-5-5", usage)).toBeNull();
  });
});

describe("AI settings and keys", () => {
  it("settings changes are audited as settings.ai in every non-mirror company, never the mirror", async () => {
    const before = await getAiSettings(db);
    const after = await updateAiSettings(db, { models: { anthropic: "claude-haiku-5-5" } }, "test");
    expect(after).toEqual({ ...before, models: { anthropic: "claude-haiku-5-5" } });
    const rows = await db.execute<{ company_id: string; kind: string; after: unknown }>(
      sql`select a.company_id, c.kind, a.after from audit_log a join companies c on c.id = a.company_id
          where a.action = 'settings.ai' order by a.id desc limit 1`,
    );
    expect(rows.rows[0]).toMatchObject({ company_id: companyId, kind: "working" });
    const mirrorRows = await db.execute(
      sql`select 1 from audit_log a join companies c on c.id = a.company_id
          where a.action like 'settings.ai%' and c.kind = 'mirror'`,
    );
    expect(mirrorRows.rows).toHaveLength(0);
  });

  it("an unknown provider id is refused", async () => {
    await expect(updateAiSettings(db, { enabled: ["gpt-nine" as "fake"] }, "test")).rejects.toThrow();
  });

  it("keys never leak", async () => {
    const lines: string[] = [];
    for (const m of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, m).mockImplementation((...args: unknown[]) => {
        lines.push(args.map(String).join(" "));
      });
    }
    const secrets = createMemorySecretStore();
    await setProviderKey(db, secrets, "anthropic", "sk-test-SECRET-123456", "test");
    expect(await secrets.get(aiKeyAccount("anthropic"))).toBe("sk-test-SECRET-123456");
    const keys = await db.execute<{ provider_id: string; last4: string }>(sql`select * from ai_provider_keys`);
    expect(keys.rows).toEqual([expect.objectContaining({ provider_id: "anthropic", last4: "3456" })]);
    const audits = await db.execute<{ after: unknown }>(
      sql`select after from audit_log where action = 'settings.ai_key_set'`,
    );
    expect(audits.rows.at(-1)?.after).toEqual({ providerId: "anthropic", last4: "3456" });
    for (const text of [await dumpAllTables(), lines.join("\n")]) expect(text).not.toContain("SECRET-123456");
    await removeProviderKey(db, secrets, "anthropic", "test");
    expect(await secrets.get(aiKeyAccount("anthropic"))).toBeNull();
    expect((await db.execute(sql`select * from ai_provider_keys`)).rows).toHaveLength(0);
  });

  it("a secret store failure rolls back the key row and its audit", async () => {
    const failing = { ...createMemorySecretStore(), set: async () => Promise.reject(new Error("store down")) };
    await expect(setProviderKey(db, failing, "openai", "sk-test-OTHER-987654", "test")).rejects.toThrow();
    expect((await db.execute(sql`select * from ai_provider_keys where provider_id = 'openai'`)).rows).toHaveLength(0);
  });

  it("with no business yet, settings and keys are refused (NO_BUSINESS)", async () => {
    const empty = await newTestDb();
    const secrets = createMemorySecretStore();
    await expect(updateAiSettings(empty, { enabled: ["fake"] }, "test")).rejects.toBeInstanceOf(AiSettingsError);
    await expect(setProviderKey(empty, secrets, "anthropic", "sk-test-NOBIZ-1111", "test")).rejects.toMatchObject({
      code: "NO_BUSINESS",
    });
    expect(await secrets.get(aiKeyAccount("anthropic"))).toBeNull();
    expect(await getAiSettings(empty)).toEqual({
      enabled: [],
      defaultProvider: null,
      overrides: {},
      models: {},
      autoCategorize: true,
    });
  });
});

describe("AI registry", () => {
  it("lists providers with settings, key and usage; never probes a provider that is off", async () => {
    const off = createFakeAiProvider({ id: "anthropic", answers: () => ANSWER });
    const on = createFakeAiProvider({ id: "claude-code", answers: () => ANSWER });
    const offStatus = vi.spyOn(off, "status");
    const onStatus = vi.spyOn(on, "status");
    await updateAiSettings(db, { enabled: ["claude-code"] }, "test");
    await setProviderKey(db, createMemorySecretStore(), "anthropic", "sk-test-LIST-424242", "test");
    const registry = createAiRegistry([off, on]);
    const list = await registry.listProviders(db);
    expect(list.map((p) => [p.descriptor.id, p.enabled, p.hasKey, p.keyLast4])).toEqual([
      ["anthropic", false, true, "4242"],
      ["claude-code", true, false, null],
    ]);
    expect(list[0]?.status.state).toBe("connected");
    expect(list[0]?.usage).toMatchObject({ providerId: "anthropic", runs: 0 });
    expect(offStatus).toHaveBeenCalledWith({ probe: false });
    expect(onStatus).toHaveBeenCalledWith({ probe: true });
    offStatus.mockClear();
    await registry.check("anthropic");
    expect(offStatus).toHaveBeenCalledWith({ probe: true });
  });

  it("checked tells a probed status from one built without contacting anyone; forgetCheck drops the result", async () => {
    const off = createFakeAiProvider({ id: "anthropic", answers: () => ANSWER });
    const on = createFakeAiProvider({ id: "claude-code", answers: () => ANSWER });
    await updateAiSettings(db, { enabled: ["claude-code"] }, "test");
    const registry = createAiRegistry([off, on]);
    const checkedOf = async () => (await registry.listProviders(db)).map((p) => [p.descriptor.id, p.checked]);
    expect(await checkedOf()).toEqual([
      ["anthropic", false],
      ["claude-code", true],
    ]);
    await registry.check("anthropic");
    expect(await checkedOf()).toEqual([
      ["anthropic", true],
      ["claude-code", true],
    ]);
    const status = vi.spyOn(off, "status");
    registry.forgetCheck("anthropic");
    expect(await checkedOf()).toEqual([
      ["anthropic", false],
      ["claude-code", true],
    ]);
    expect(status).toHaveBeenCalledWith({ probe: false });
  });
});

describe("Last run and Test a run (P5-16)", () => {
  it("listProviders shows the last run's failure", async () => {
    await db.execute(sql`delete from ai_runs`);
    const failing = createFakeAiProvider({ id: "claude-code", answers: () => undefined });
    const fine = createFakeAiProvider({ id: "anthropic", answers: () => ANSWER });
    await updateAiSettings(db, { enabled: ["claude-code", "anthropic"], defaultProvider: "anthropic" }, "test");
    const registry = createAiRegistry([failing, fine]);
    const ctx = { db, registry, companyId, fileId: null };
    expect((await registry.listProviders(db)).map((p) => p.lastRun)).toEqual([null, null]);
    await runAiTask(ctx, request());
    await updateAiSettings(db, { defaultProvider: "claude-code" }, "test");
    await runAiTask(ctx, request());
    await runAiTask(ctx, request());
    const [claude, anthropic] = await registry.listProviders(db);
    expect(claude?.lastRun).toEqual({ ok: false, errorCode: "NO_STRUCTURED_OUTPUT", at: expect.any(String) });
    expect(anthropic?.lastRun).toEqual({ ok: true, errorCode: null, at: expect.any(String) });
    expect(new Date(claude?.lastRun?.at ?? "").toISOString()).toBe(claude?.lastRun?.at);
    expect(claude?.status.state).toBe("connected");
  });

  it("Test a run records a connectionTest run and returns its outcome", async () => {
    await db.execute(sql`delete from ai_runs`);
    const seen: AiRequest<unknown>[] = [];
    const fake = createFakeAiProvider({
      id: "claude-code",
      answers: (req) => {
        seen.push(req);
        return { ok: true };
      },
    });
    await updateAiSettings(db, { enabled: ["claude-code"], defaultProvider: null, overrides: {} }, "test");
    const registry = createAiRegistry([fake]);
    const r = await testProviderRun({ db, registry, companyId, fileId: null }, "claude-code");
    expect(r).toMatchObject({ ok: true, value: { ok: true } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ task: "connectionTest", file: null });
    expect(toStrictJsonSchema(seen[0]?.schema ?? z.never())).toMatchObject({ additionalProperties: false });
    const rows = await db.execute<Record<string, unknown>>(sql`select * from ai_runs`);
    expect(rows.rows).toEqual([
      expect.objectContaining({ company_id: companyId, provider_id: "claude-code", task: "connectionTest", ok: true }),
    ]);
    const [usage] = await aiUsageSummary(db);
    expect(usage).toMatchObject({ providerId: "claude-code", runs: 1 });
    expect((await registry.listProviders(db))[0]?.lastRun).toMatchObject({ ok: true, errorCode: null });
  });

  it("Test a run refuses a provider that is off, or isn't connected, and records nothing", async () => {
    await db.execute(sql`delete from ai_runs`);
    const off = createFakeAiProvider({ id: "anthropic", answers: () => ({ ok: true }) });
    const signedOut = createFakeAiProvider({
      id: "claude-code",
      answers: () => ({ ok: true }),
      status: { state: "installedNotSignedIn" },
    });
    const offRun = vi.spyOn(off, "run");
    await updateAiSettings(db, { enabled: ["claude-code"] }, "test");
    const ctx = { db, registry: createAiRegistry([off, signedOut]), companyId, fileId: null };
    expect(await testProviderRun(ctx, "anthropic")).toMatchObject({ ok: false, code: "DISABLED" });
    expect(await testProviderRun(ctx, "claude-code")).toMatchObject({ ok: false, code: "NOT_SIGNED_IN" });
    expect(await testProviderRun(ctx, "openai")).toMatchObject({ ok: false, code: "NO_PROVIDER" });
    expect(offRun).not.toHaveBeenCalled();
    expect((await db.execute(sql`select * from ai_runs`)).rows).toHaveLength(0);
  });

  it("Test a run on the Mercury mirror is refused (READ_ONLY_COMPANY) and sends nothing", async () => {
    await db.execute(sql`delete from ai_runs`);
    const mirror = await db.execute<{ id: string }>(sql`select id from companies where kind = 'mirror'`);
    const fake = createFakeAiProvider({ id: "claude-code", answers: () => ({ ok: true }) });
    const run = vi.spyOn(fake, "run");
    await updateAiSettings(db, { enabled: ["claude-code"] }, "test");
    const ctx = { db, registry: createAiRegistry([fake]), companyId: mirror.rows[0]?.id ?? "", fileId: null };
    await expect(testProviderRun(ctx, "claude-code")).rejects.toMatchObject({ code: "READ_ONLY_COMPANY" });
    expect(run).not.toHaveBeenCalled();
    expect((await db.execute(sql`select * from ai_runs`)).rows).toHaveLength(0);
  });

  it("a failed test run is recorded with its code and shows as the last run", async () => {
    await db.execute(sql`delete from ai_runs`);
    const wrong = createFakeAiProvider({ id: "codex", answers: () => ({ ok: "yes" }) });
    await updateAiSettings(db, { enabled: ["codex"] }, "test");
    const registry = createAiRegistry([wrong]);
    const r = await testProviderRun({ db, registry, companyId, fileId: null }, "codex");
    expect(r).toMatchObject({ ok: false, code: "INVALID_OUTPUT" });
    expect((await registry.listProviders(db))[0]?.lastRun).toMatchObject({ ok: false, errorCode: "INVALID_OUTPUT" });
  });
});

describe("local-model groundwork", () => {
  const ctxFor = (p: AiProvider) => ({ db, registry: createAiRegistry([p]), companyId, fileId: null });
  const aiRunCount = async () => (await db.execute(sql`select * from ai_runs`)).rows.length;

  it("a provider with pdfText takes a PDF", async () => {
    const seen: AiRequest<unknown>[] = [];
    const fake = createFakeAiProvider({
      capabilities: { pdf: false, pdfText: true, image: false },
      answers: (req) => {
        seen.push(req);
        return ANSWER;
      },
    });
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    const file = { path: pdf, mediaType: "application/pdf" };
    const r = await runAiTask(ctxFor(fake), request({ task: "statement", file }));
    expect(r).toMatchObject({ ok: true, value: ANSWER });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.file).toEqual(file);
  });

  it("a provider with neither pdf nor pdfText is still refused a PDF", async () => {
    const fake = createFakeAiProvider({ capabilities: { pdf: false, pdfText: false }, answers: () => ANSWER });
    const run = vi.spyOn(fake, "run");
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    const file = { path: pdf, mediaType: "application/pdf" };
    const r = await runAiTask(ctxFor(fake), request({ task: "statement", file }));
    expect(r).toMatchObject({ ok: false, code: "UNSUPPORTED_INPUT" });
    expect(run).not.toHaveBeenCalled();
  });

  it("serverNotRunning refuses with SERVER_NOT_RUNNING before sending", async () => {
    await db.execute(sql`delete from ai_runs`);
    const fake = createFakeAiProvider({ status: { state: "serverNotRunning" }, answers: () => ANSWER });
    const run = vi.spyOn(fake, "run");
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    const r = await runAiTask(ctxFor(fake), request());
    expect(r).toMatchObject({ ok: false, code: "SERVER_NOT_RUNNING" });
    expect(refusedBeforeSending("SERVER_NOT_RUNNING")).toBe(true);
    expect(aiErrorMessage("SERVER_NOT_RUNNING")).toBe(
      "The local model isn't running. Start Ollama or LM Studio, then try again.",
    );
    expect(run).not.toHaveBeenCalled();
    expect(await aiRunCount()).toBe(0);
  });

  it("a run() that refuses before sending is not recorded", async () => {
    await db.execute(sql`delete from ai_runs`);
    const fake = createFakeAiProvider({ answers: () => ANSWER });
    vi.spyOn(fake, "run").mockResolvedValue(aiFailure("UNSUPPORTED_INPUT", { message: "a scan" }));
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    const r = await runAiTask(ctxFor(fake), request());
    expect(r).toMatchObject({ ok: false, code: "UNSUPPORTED_INPUT", message: "a scan" });
    expect(await aiRunCount()).toBe(0);
  });

  it("a run() that fails after sending is still recorded", async () => {
    await db.execute(sql`delete from ai_runs`);
    const fake = createFakeAiProvider({ answers: () => ({ merchant: 7 }) });
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake", overrides: {} }, "test");
    const r = await runAiTask(ctxFor(fake), request());
    expect(r).toMatchObject({ ok: false, code: "INVALID_OUTPUT" });
    const rows = await db.execute<Record<string, unknown>>(sql`select * from ai_runs`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ ok: false, error_code: "INVALID_OUTPUT" });
  });
});
