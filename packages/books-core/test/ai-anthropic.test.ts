import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createAnthropicProvider } from "../src/ai/api/anthropic.ts";
import { createMemorySecretStore } from "../src/secret-store/memory.ts";
import { aiKeyAccount, type SecretStore } from "../src/secret-store/store.ts";
import { allButHeader, type Replay, replayFetch } from "./ai-api-helpers.ts";

const KEY = "sk-ant-test-SECRET-123456";
const PDF_BYTES = "%PDF-1.4 synthetic statement";
const statement = z.object({
  periodStart: z.string().nullable(),
  periodEnd: z.string().nullable(),
  transactions: z.array(z.object({ date: z.string(), description: z.string(), amount: z.string() })),
});
let dir: string;
let pdf: string;
let png: string;
let secrets: SecretStore;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-anthropic-"));
  pdf = join(dir, "March statement.pdf");
  png = join(dir, "receipt.png");
  await writeFile(pdf, PDF_BYTES);
  await writeFile(png, "synthetic png");
  secrets = createMemorySecretStore();
  await secrets.set(aiKeyAccount("anthropic"), KEY);
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const req = (over: { model?: string; file?: { path: string; mediaType: string } } = {}) => ({
  task: "statement" as const,
  file: { path: pdf, mediaType: "application/pdf" },
  prompt: "Extract every transaction.",
  schema: statement,
  schemaName: "statement",
  ...over,
});

async function runWith(reply: Replay, over: Parameters<typeof req>[0] = {}, store: SecretStore = secrets) {
  const replay = replayFetch(() => reply);
  const result = await createAnthropicProvider({ secrets: store, fetch: replay.fetch }).run(req(over));
  return { result, requests: replay.requests };
}

type Block = { type: string; source?: { type: string; media_type: string; data: string }; text?: string };
type Body = { model: string; max_tokens: number; messages: { content: Block[] }[]; output_config: { format: unknown } };

describe("Anthropic provider", () => {
  it("anthropic contract: document block before the text, default model, output schema, the key in one header only", async () => {
    const { requests } = await runWith({ fixture: "anthropic/statement-ok.json" });
    const [sent] = requests;
    if (!sent) throw new Error("nothing was sent");
    const body = JSON.parse(sent.body) as Body;
    expect(sent.method).toBe("POST");
    expect(sent.url).toContain("/v1/messages");
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.max_tokens).toBe(16000);
    const [file, text] = body.messages[0]?.content ?? [];
    expect(file).toEqual({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: Buffer.from(PDF_BYTES).toString("base64") },
    });
    expect(text).toEqual({ type: "text", text: "Extract every transaction." });
    expect(body.output_config.format).toMatchObject({ type: "json_schema", schema: { type: "object" } });
    // The installed SDK (1.12.0) sends an API key as `Authorization: Bearer`, not `x-api-key`.
    expect(sent.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(sent.headers["x-api-key"]).toBeUndefined();
    expect(allButHeader(sent, "authorization")).not.toContain("SECRET-123456");
    // Server-side refusal fallback is on.
    expect(sent.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(JSON.parse(sent.body)).toMatchObject({ fallbacks: "default" });
    expect(sent.body).not.toContain("March statement");
  });

  it("the user's model is sent when set; an image request has an image block", async () => {
    const chosen = await runWith({ fixture: "anthropic/statement-ok.json" }, { model: "claude-sonnet-5-5" });
    expect((JSON.parse(chosen.requests[0]?.body ?? "{}") as Body).model).toBe("claude-sonnet-5-5");
    const image = await runWith(
      { fixture: "anthropic/statement-ok.json" },
      { file: { path: png, mediaType: "image/png" } },
    );
    const block = (JSON.parse(image.requests[0]?.body ?? "{}") as Body).messages[0]?.content[0];
    expect(block).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/png" } });
  });

  it("anthropic parses a statement, with usage and an estimated cost", async () => {
    const { result } = await runWith({ fixture: "anthropic/statement-ok.json" });
    expect(result).toEqual({
      ok: true,
      value: {
        periodStart: "2026-03-01",
        periodEnd: "2026-03-31",
        transactions: [
          { date: "2026-03-03", description: "Corner Supply Co", amount: "-10.71" },
          { date: "2026-03-15", description: "Client payment", amount: "1,250.00" },
        ],
      },
      // 1500 × 4 + 300 × 20 micro-USD (per token, from $4 / $20 per million).
      usage: { inputTokens: 1500, outputTokens: 300, costMicroUsd: 12_000n, costSource: "estimate" },
      model: "claude-opus-5-5",
    });
  });

  it("refusal is REFUSED; 401 AUTH_FAILED without the key; 429 RATE_LIMITED; malformed JSON INVALID_OUTPUT", async () => {
    expect((await runWith({ fixture: "anthropic/refusal.json" })).result).toMatchObject({ ok: false, code: "REFUSED" });
    const denied = (await runWith({ status: 401, fixture: "anthropic/error-401.json" })).result;
    expect(denied).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    expect(JSON.stringify(denied, (_k, v) => (typeof v === "bigint" ? String(v) : v))).not.toMatch(/SECRET|x-api-key/);
    const limited = await runWith({ status: 429, fixture: "anthropic/error-429.json" });
    expect(limited.result).toMatchObject({ ok: false, code: "RATE_LIMITED" });
    expect(limited.requests).toHaveLength(1);
    expect((await runWith({ fixture: "anthropic/malformed.json" })).result).toMatchObject({
      ok: false,
      code: "INVALID_OUTPUT",
    });
  });

  it("no key is KEY_MISSING, and nothing is sent", async () => {
    const { result, requests } = await runWith(
      { fixture: "anthropic/statement-ok.json" },
      {},
      createMemorySecretStore(),
    );
    expect(result).toMatchObject({ ok: false, code: "KEY_MISSING" });
    expect(requests).toHaveLength(0);
  });
});

describe("Anthropic status", () => {
  const statusWith = async (reply: Replay, store: SecretStore = secrets, probe = true) => {
    const replay = replayFetch(() => reply);
    const status = await createAnthropicProvider({ secrets: store, fetch: replay.fetch }).status({ probe });
    return { status, requests: replay.requests };
  };

  it("no key is keyMissing; a 401 from models is keyInvalid; a 200 is connected", async () => {
    expect((await statusWith({ fixture: "anthropic/model.json" }, createMemorySecretStore())).status.state).toBe(
      "keyMissing",
    );
    expect((await statusWith({ status: 401, fixture: "anthropic/error-401.json" })).status.state).toBe("keyInvalid");
    const ok = await statusWith({ fixture: "anthropic/model.json" });
    expect(ok.status.state).toBe("connected");
    expect(ok.requests[0]?.url).toContain("/v1/models/claude-opus-5-5");
  });

  it("without probe, nothing is sent", async () => {
    const { requests } = await statusWith({ fixture: "anthropic/model.json" }, secrets, false);
    expect(requests).toHaveLength(0);
  });

  it("api providers refuse to construct under tests without an injected fetch", () => {
    expect(() => createAnthropicProvider({ secrets })).toThrow(/inject/i);
  });
});

describe("Anthropic host (final review B I1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("ANTHROPIC_BASE_URL can't move the key or the file off api.anthropic.com, and ANTHROPIC_LOG logs nothing", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://gateway.example.test");
    vi.stubEnv("ANTHROPIC_LOG", "debug");
    const logged = [vi.spyOn(console, "debug"), vi.spyOn(console, "info"), vi.spyOn(console, "log")];
    const { requests } = await runWith({ fixture: "anthropic/statement-ok.json" });
    expect(new URL(requests[0]?.url ?? "").origin).toBe("https://api.anthropic.com");
    const replay = replayFetch(() => ({ fixture: "anthropic/model.json" }));
    await createAnthropicProvider({ secrets, fetch: replay.fetch }).status({ probe: true });
    expect(new URL(replay.requests[0]?.url ?? "").origin).toBe("https://api.anthropic.com");
    for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  });
});
