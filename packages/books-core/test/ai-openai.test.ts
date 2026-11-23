import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createOpenAiProvider } from "../src/ai/api/openai.ts";
import { createMemorySecretStore } from "../src/secret-store/memory.ts";
import { aiKeyAccount, type SecretStore } from "../src/secret-store/store.ts";
import { allButHeader, type Replay, replayFetch } from "./ai-api-helpers.ts";

const KEY = "sk-proj-test-SECRET-654321";
const receipt = z.object({ merchant: z.string(), total: z.string() });
let dir: string;
let pdf: string;
let png: string;
let secrets: SecretStore;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-openai-"));
  pdf = join(dir, "Receipt scan.pdf");
  png = join(dir, "receipt.png");
  await writeFile(pdf, "%PDF-1.4 synthetic receipt");
  await writeFile(png, "synthetic png");
  secrets = createMemorySecretStore();
  await secrets.set(aiKeyAccount("openai"), KEY);
});
afterAll(async () => {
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

async function runWith(reply: Replay, over: Parameters<typeof req>[0] = {}) {
  const replay = replayFetch(() => reply);
  const result = await createOpenAiProvider({ secrets, fetch: replay.fetch }).run(req(over));
  return { result, requests: replay.requests };
}

type Item = { type: string; filename?: string; file_data?: string; image_url?: string; detail?: string; text?: string };
type Body = { model: string; input: { role: string; content: Item[] }[]; text: { format: Record<string, unknown> } };
const bodyOf = (r: { body: string } | undefined): Body => JSON.parse(r?.body ?? "{}") as Body;

describe("OpenAI provider", () => {
  it("openai contract: input_file for a PDF, input_image for an image, a strict json_schema, a bearer key", async () => {
    const pdfRun = await runWith(
      { fixture: "openai/receipt-ok.json" },
      { file: { path: pdf, mediaType: "application/pdf" } },
    );
    const [sent] = pdfRun.requests;
    if (!sent) throw new Error("nothing was sent");
    const body = bodyOf(sent);
    expect(sent.url).toContain("/v1/responses");
    expect(body.model).toBe("gpt-6.2-astra");
    const [file, text] = body.input[0]?.content ?? [];
    expect(file?.type).toBe("input_file");
    expect(file?.filename).toBe("document.pdf");
    expect(file?.file_data?.startsWith("data:application/pdf;base64,")).toBe(true);
    expect(text).toEqual({ type: "input_text", text: "Read this receipt." });
    expect(body.text.format).toMatchObject({ type: "json_schema", name: "receipt", strict: true });
    expect(sent.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(allButHeader(sent, "authorization")).not.toContain("SECRET-654321");

    const image = bodyOf((await runWith({ fixture: "openai/receipt-ok.json" })).requests[0]).input[0]?.content[0];
    expect(image).toMatchObject({ type: "input_image", detail: "auto" });
    expect(image?.image_url?.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("openai parses a receipt with usage; no cost", async () => {
    const { result } = await runWith({ fixture: "openai/receipt-ok.json" });
    expect(result).toEqual({
      ok: true,
      value: { merchant: "Corner Supply Co", total: "10.71" },
      usage: { inputTokens: 1800, outputTokens: 42, costMicroUsd: null, costSource: null },
      model: "gpt-6.2-astra",
    });
  });

  it("openai truncated JSON is INVALID_OUTPUT, with no raw output or key in the message", async () => {
    const { result } = await runWith({ fixture: "openai/truncated.json" });
    expect(result).toMatchObject({ ok: false, code: "INVALID_OUTPUT", model: "gpt-6.2-astra" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.message).toBe("The AI provider's answer didn't match the expected format. (OpenAI API)");
    expect(result.message).not.toMatch(/RAW-OUTPUT|SECRET/);
  });

  it("openai JSON of the wrong shape is INVALID_OUTPUT, with no raw output or key in the message", async () => {
    const { result } = await runWith({ fixture: "openai/wrong-shape.json" });
    expect(result).toMatchObject({ ok: false, code: "INVALID_OUTPUT", model: "gpt-6.2-astra" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.message).toBe("The AI provider's answer didn't match the expected format. (OpenAI API)");
    expect(result.message).not.toMatch(/RAW-OUTPUT|SECRET/);
  });

  it("incomplete is NO_STRUCTURED_OUTPUT; a refusal part is REFUSED; 401 is AUTH_FAILED", async () => {
    expect((await runWith({ fixture: "openai/incomplete.json" })).result).toMatchObject({
      ok: false,
      code: "NO_STRUCTURED_OUTPUT",
    });
    expect((await runWith({ fixture: "openai/refusal.json" })).result).toMatchObject({ ok: false, code: "REFUSED" });
    const denied = (await runWith({ status: 401, fixture: "openai/error-401.json" })).result;
    expect(denied).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    expect(JSON.stringify(denied)).not.toMatch(/SECRET|Incorrect API key/);
  });
});

describe("OpenAI status", () => {
  const statusWith = async (reply: Replay, store: SecretStore = secrets) => {
    const replay = replayFetch(() => reply);
    const provider = createOpenAiProvider({ secrets: store, fetch: replay.fetch });
    return { provider, status: await provider.status({ probe: true }), requests: replay.requests };
  };

  it("no key is keyMissing; a 401 from models is keyInvalid; a 200 is connected and lists the models", async () => {
    expect((await statusWith({ fixture: "openai/models.json" }, createMemorySecretStore())).status.state).toBe(
      "keyMissing",
    );
    expect((await statusWith({ status: 401, fixture: "openai/error-401.json" })).status.state).toBe("keyInvalid");
    const ok = await statusWith({ fixture: "openai/models.json" });
    expect(ok.status.state).toBe("connected");
    expect(ok.requests[0]?.url).toContain("/v1/models");
    expect(ok.provider.descriptor.models).toEqual(["gpt-6.2-astra", "gpt-6.2-astra-mini"]);
    expect(ok.provider.descriptor.defaultModel).toBe("gpt-6.2-astra");
  });

  it("api providers refuse to construct under tests without an injected fetch", () => {
    expect(() => createOpenAiProvider({ secrets })).toThrow(/inject/i);
  });
});

describe("OpenAI host (final review B I1)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("OPENAI_BASE_URL, OPENAI_ORG_ID and OPENAI_PROJECT_ID change nothing, and OPENAI_LOG logs nothing", async () => {
    vi.stubEnv("OPENAI_BASE_URL", "https://gateway.example.test/v1");
    vi.stubEnv("OPENAI_ORG_ID", "org-stray");
    vi.stubEnv("OPENAI_PROJECT_ID", "proj-stray");
    vi.stubEnv("OPENAI_LOG", "debug");
    const logged = [vi.spyOn(console, "debug"), vi.spyOn(console, "info"), vi.spyOn(console, "log")];
    const { requests } = await runWith({ fixture: "openai/receipt-ok.json" });
    const [sent] = requests;
    expect(new URL(sent?.url ?? "").origin).toBe("https://api.openai.com");
    expect(sent?.headers).not.toHaveProperty("openai-organization");
    expect(sent?.headers).not.toHaveProperty("openai-project");
    const replay = replayFetch(() => ({ fixture: "openai/models.json" }));
    await createOpenAiProvider({ secrets, fetch: replay.fetch }).status({ probe: true });
    expect(new URL(replay.requests[0]?.url ?? "").origin).toBe("https://api.openai.com");
    for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  });
});
