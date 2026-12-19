import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createGeminiProvider } from "../src/ai/api/gemini.ts";
import { parseStatementJson, STATEMENT_PROMPT, statementJsonSchema } from "../src/import/ai/statement.ts";
import { tieOut } from "../src/import/gate.ts";
import { createMemorySecretStore } from "../src/secret-store/memory.ts";
import { aiKeyAccount, type SecretStore } from "../src/secret-store/store.ts";
import { allButHeader, type Replay, replayFetch } from "./ai-api-helpers.ts";

const KEY = "AIza-test-SECRET-987654";
const receipt = z.object({ merchant: z.string(), total: z.string() });
let dir: string;
let pdf: string;
let png: string;
let secrets: SecretStore;

beforeAll(async () => {
  // Leak guard: only the injected replay ever answers. Anything reaching the real `fetch` fails the test.
  vi.stubGlobal("fetch", () => {
    throw new Error("real network: the Gemini tests must never call Google");
  });
  dir = await mkdtemp(join(tmpdir(), "books-gemini-"));
  pdf = join(dir, "Statement scan.pdf");
  png = join(dir, "receipt.png");
  await writeFile(pdf, "%PDF-1.4 synthetic statement");
  await writeFile(png, "synthetic png");
  secrets = createMemorySecretStore();
  await secrets.set(aiKeyAccount("gemini"), KEY);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

const req = (over: { model?: string; file?: { path: string; mediaType: string } } = {}) => ({
  task: "receipt" as const,
  file: { path: png, mediaType: "image/png" },
  prompt: "Read this receipt.",
  schema: receipt,
  schemaName: "receipt",
  ...over,
});

async function runWith(reply: Replay, over: Parameters<typeof req>[0] = {}, store: SecretStore = secrets) {
  const replay = replayFetch(() => reply);
  const result = await createGeminiProvider({ secrets: store, fetch: replay.fetch }).run(req(over));
  return { result, requests: replay.requests };
}

type Block = { type: string; data?: string; mime_type?: string; text?: string };
type Body = { model: string; input: Block[]; response_format: Record<string, unknown> };
const bodyOf = (r: { body: string } | undefined): Body => JSON.parse(r?.body ?? "{}") as Body;

describe("Gemini API provider", () => {
  it("gemini contract: a PDF as a document block, an image as an image block, a JSON schema, the key header", async () => {
    const pdfRun = await runWith(
      { fixture: "gemini/receipt-ok.json" },
      { file: { path: pdf, mediaType: "application/pdf" } },
    );
    const [sent] = pdfRun.requests;
    if (!sent) throw new Error("nothing was sent");
    const body = bodyOf(sent);
    expect(sent.method).toBe("POST");
    expect(sent.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(body.model).toBe("gemini-4-hydrogen");
    const [file, text] = body.input;
    expect(file).toEqual({
      type: "document",
      data: Buffer.from("%PDF-1.4 synthetic statement").toString("base64"),
      mime_type: "application/pdf",
    });
    expect(text).toEqual({ type: "text", text: "Read this receipt." });
    expect(body.response_format).toMatchObject({
      type: "text",
      mime_type: "application/json",
      schema: { type: "object", required: ["merchant", "total"] },
    });
    expect(sent.headers["x-goog-api-key"]).toBe(KEY);
    expect(allButHeader(sent, "x-goog-api-key")).not.toContain("SECRET-987654");
    // The owner's file name never leaves this computer.
    expect(sent.body).not.toContain("Statement scan");

    const image = bodyOf((await runWith({ fixture: "gemini/receipt-ok.json" })).requests[0]).input[0];
    expect(image).toEqual({
      type: "image",
      data: Buffer.from("synthetic png").toString("base64"),
      mime_type: "image/png",
    });
  });

  it("the Gemini response schema still has no $schema key", async () => {
    const { requests } = await runWith({ fixture: "gemini/receipt-ok.json" });
    const schema = bodyOf(requests[0]).response_format.schema as Record<string, unknown>;
    expect(Object.keys(schema)).not.toContain("$schema");
    expect(schema).toMatchObject({ type: "object", additionalProperties: false });
  });

  it("gemini parses a receipt with usage; no cost", async () => {
    const { result } = await runWith({ fixture: "gemini/receipt-ok.json" });
    expect(result).toEqual({
      ok: true,
      value: { merchant: "Corner Supply Co", total: "10.71" },
      usage: { inputTokens: 1500, outputTokens: 30, costMicroUsd: null, costSource: null },
      model: "gemini-4-hydrogen",
    });
  });

  it.each(["gemini/truncated.json", "gemini/wrong-shape.json"])(
    "%s is INVALID_OUTPUT, with no raw output or key in the message",
    async (fixture) => {
      const { result } = await runWith({ fixture });
      expect(result).toMatchObject({ ok: false, code: "INVALID_OUTPUT", model: "gemini-4-hydrogen" });
      if (result.ok) throw new Error("expected a failure");
      expect(result.message).toBe("The AI provider's answer didn't match the expected format. (Gemini API)");
      expect(result.message).not.toMatch(/RAW-OUTPUT|SECRET/);
    },
  );

  it("an incomplete interaction is NO_STRUCTURED_OUTPUT; 401 is AUTH_FAILED with no key or Google text", async () => {
    expect((await runWith({ fixture: "gemini/incomplete.json" })).result).toMatchObject({
      ok: false,
      code: "NO_STRUCTURED_OUTPUT",
    });
    const denied = await runWith({ status: 401, fixture: "gemini/error-401.json" });
    expect(denied.result).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    expect(JSON.stringify(denied.result)).not.toMatch(/SECRET|invalid, or expired/);
    expect(denied.requests).toHaveLength(1);
  });

  it("a card statement fixture parses through the statement schema: lines, signs and balances, tied out", async () => {
    const replay = replayFetch(() => ({ fixture: "gemini/statement-ok.json" }));
    const result = await createGeminiProvider({ secrets, fetch: replay.fetch }).run({
      task: "statement",
      file: { path: pdf, mediaType: "application/pdf" },
      prompt: STATEMENT_PROMPT,
      schema: statementJsonSchema,
      schemaName: "statement",
    });
    if (!result.ok) throw new Error(`expected the statement to parse: ${result.message}`);
    expect(result.usage).toMatchObject({ inputTokens: 5120, outputTokens: 410 });
    // The nested schema went out strict: every transaction field required, no extra keys.
    const sent = bodyOf(replay.requests[0]).response_format.schema as Record<string, unknown>;
    expect(sent).not.toHaveProperty("$schema");
    expect(sent).toMatchObject({
      properties: {
        transactions: {
          type: "array",
          items: {
            additionalProperties: false,
            required: ["date", "description", "amount", "section", "runningBalance"],
          },
        },
      },
    });
    const { rows, balances } = parseStatementJson(result.value, "card");
    expect(rows.map((r) => [r.date, r.description, r.amountCents])).toEqual([
      ["2026-01-05", "PAYMENT - THANK YOU", 20_000n],
      ["2026-01-07", "Bluebird Office Supply", -4_510n],
      ["2026-01-14", "Corner Bistro", -1_234n],
      ["2026-01-22", "Granite Peak Software Online", -125_000n],
    ]);
    expect(balances).toMatchObject({
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      beginningCents: 54_321n,
      endingCents: 165_065n,
    });
    expect(tieOut(rows, balances, "card").status).toBe("tiesOut");
  });

  it("with no key saved it is KEY_MISSING and sends nothing", async () => {
    const { result, requests } = await runWith({ fixture: "gemini/receipt-ok.json" }, {}, createMemorySecretStore());
    expect(result).toMatchObject({ ok: false, code: "KEY_MISSING" });
    expect(requests).toHaveLength(0);
  });
});

describe("Gemini status and descriptor", () => {
  const statusWith = async (reply: Replay, store: SecretStore = secrets) => {
    const replay = replayFetch(() => reply);
    const provider = createGeminiProvider({ secrets: store, fetch: replay.fetch });
    return { provider, status: await provider.status({ probe: true }), requests: replay.requests };
  };

  it("no key is keyMissing; a 401 from the models list is keyInvalid; a 200 is connected", async () => {
    const none = await statusWith({ fixture: "gemini/models.json" }, createMemorySecretStore());
    expect(none.status.state).toBe("keyMissing");
    expect(none.requests).toHaveLength(0);
    expect((await statusWith({ status: 401, fixture: "gemini/error-401.json" })).status.state).toBe("keyInvalid");
    const ok = await statusWith({ fixture: "gemini/models.json" });
    expect(ok.status.state).toBe("connected");
    expect(ok.requests[0]?.url).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models/);
    expect(ok.requests[0]?.method).toBe("GET");
  });

  it("without a probe, a saved key is not checked and nothing is sent", async () => {
    const replay = replayFetch(() => ({ fixture: "gemini/models.json" }));
    const status = await createGeminiProvider({ secrets, fetch: replay.fetch }).status();
    expect(status.state).toBe("connected");
    expect(replay.requests).toHaveLength(0);
  });

  it("the descriptor: Gemini API (your key), Google, files sent to Google, PDFs and images, not personal use only", () => {
    const { fetch } = replayFetch(() => ({ fixture: "gemini/models.json" }));
    expect(createGeminiProvider({ secrets, fetch }).descriptor).toMatchObject({
      id: "gemini",
      kind: "api",
      label: "Gemini API (your key)",
      vendor: "Google",
      dataNote: "Files are sent to Google",
      signInHint: "Create a key in Google AI Studio, then paste it here",
      capabilities: {
        pdf: true,
        pdfText: false,
        image: true,
        structuredJson: true,
        reportsUsage: true,
        reportsCost: false,
      },
      defaultModel: "gemini-4-hydrogen",
      personalUseOnly: false,
    });
  });

  it("api providers refuse to construct under tests without an injected fetch", () => {
    expect(() => createGeminiProvider({ secrets })).toThrow(/inject/i);
  });
});

describe("Gemini host (final review B I1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("GOOGLE_GEMINI_BASE_URL and GOOGLE_GENAI_USE_VERTEXAI can't move the call off the Gemini API", async () => {
    vi.stubEnv("GOOGLE_GEMINI_BASE_URL", "https://gateway.example.test/");
    vi.stubEnv("GOOGLE_GENAI_USE_VERTEXAI", "true");
    vi.stubEnv("GOOGLE_VERTEX_BASE_URL", "https://vertex.example.test/");
    const { result, requests } = await runWith({ fixture: "gemini/receipt-ok.json" });
    expect(result.ok).toBe(true);
    expect(requests[0]?.url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    const replay = replayFetch(() => ({ fixture: "gemini/models.json" }));
    await createGeminiProvider({ secrets, fetch: replay.fetch }).status({ probe: true });
    expect(new URL(replay.requests[0]?.url ?? "").origin).toBe("https://generativelanguage.googleapis.com");
  });
});

describe("Gemini key errors (final review B M3, G2-m3, G2-m4)", () => {
  const statusOf = async (reply: Replay) => {
    const replay = replayFetch(() => reply);
    return (await createGeminiProvider({ secrets, fetch: replay.fetch }).status({ probe: true })).state;
  };

  it.each([
    [401, "gemini/error-401.json", "AUTH_FAILED", "keyInvalid"],
    [403, "gemini/error-403.json", "AUTH_FAILED", "keyInvalid"],
    [400, "gemini/error-400-key.json", "AUTH_FAILED", "keyInvalid"],
    [400, "gemini/error-400.json", "PROVIDER_ERROR", "connected"],
    [429, "gemini/error-429.json", "RATE_LIMITED", "connected"],
  ])("HTTP %i (%s): a run is %s, the key check %s", async (status, fixture, code, state) => {
    const { result } = await runWith({ status, fixture });
    expect(result).toMatchObject({ ok: false, code });
    expect(JSON.stringify(result)).not.toMatch(/SECRET|API_KEY_INVALID/);
    expect(await statusOf({ status, fixture })).toBe(state);
  });

  /** A run answered 400 with a JSON array body (the SDK keeps neither its reason nor its text), then the key check. */
  const arrayBodyRun = async (keyCheck: Replay) => {
    const replay = replayFetch((url) =>
      url.includes("/interactions") ? { status: 400, fixture: "gemini/error-400-key-array.json" } : keyCheck,
    );
    const result = await createGeminiProvider({ secrets, fetch: replay.fetch }).run(req());
    return { result, urls: replay.requests.map((r) => `${r.method} ${new URL(r.url).pathname}`) };
  };

  it("a Gemini run answered 400 with an array body maps to AUTH_FAILED when the key check says API_KEY_INVALID", async () => {
    const { result, urls } = await arrayBodyRun({ status: 400, fixture: "gemini/error-400-key.json" });
    expect(result).toMatchObject({ ok: false, code: "AUTH_FAILED", model: "gemini-4-hydrogen" });
    expect(urls).toEqual(["POST /v1beta/interactions", "GET /v1beta/models"]);
    expect(JSON.stringify(result)).not.toMatch(/SECRET|API_KEY_INVALID|not valid/);
  });

  it("…and to PROVIDER_ERROR when the key check passes", async () => {
    const { result, urls } = await arrayBodyRun({ fixture: "gemini/models.json" });
    expect(result).toMatchObject({ ok: false, code: "PROVIDER_ERROR" });
    expect(urls).toEqual(["POST /v1beta/interactions", "GET /v1beta/models"]);
  });

  it("a 400 that names the bad key is AUTH_FAILED without a key check", async () => {
    const { result, requests } = await runWith({ status: 400, fixture: "gemini/error-400-key.json" });
    expect(result).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    expect(requests).toHaveLength(1);
  });

  it("a timeout is TIMEOUT", async () => {
    const timedOut: typeof fetch = async () => {
      throw new DOMException("The operation timed out", "TimeoutError");
    };
    const result = await createGeminiProvider({ secrets, fetch: timedOut }).run(req());
    expect(result).toMatchObject({ ok: false, code: "TIMEOUT" });
  });
});
