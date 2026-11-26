import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CODEX_API_KEY_PROBLEM, CODEX_UNKNOWN_SIGN_IN, createCodexProvider } from "../src/ai/cli/codex.ts";
import { createAiRegistry } from "../src/ai/registry.ts";
import { runAiTask } from "../src/ai/run.ts";
import { createCompany } from "../src/ledger/company.ts";
import { updateAiSettings } from "../src/settings/app-settings.ts";
import { ENOENT, fakeRunner, fixture, type Reply } from "./ai-cli-helpers.ts";
import { newTestDb } from "./helpers.ts";

const schema = z.object({ merchant: z.string(), total: z.string() });
const PROMPT = "Read this receipt.";
let dir: string;
let png: string;
let pdf: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-codex-"));
  png = join(dir, "receipt.png");
  pdf = join(dir, "statement.pdf");
  await writeFile(png, "synthetic png bytes");
  await writeFile(pdf, "%PDF-1.4 synthetic");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const req = (over: { model?: string; file?: { path: string; mediaType: string } | null } = {}) => ({
  task: "receipt" as const,
  file: { path: png, mediaType: "image/png" },
  prompt: PROMPT,
  schema,
  schemaName: "receipt",
  ...over,
});

async function runWith(reply: Reply | string, over: Parameters<typeof req>[0] = {}) {
  const stdout = typeof reply === "string" ? await fixture(reply) : undefined;
  const runner = fakeRunner(() => (typeof reply === "string" ? { stdout } : reply));
  const result = await createCodexProvider({ run: runner.run }).run(req(over));
  return { result, calls: runner.calls };
}

describe("Codex provider", () => {
  it("codex args: read-only, ephemeral, a strict schema file, the image, no API keys", async () => {
    vi.stubEnv("CODEX_API_KEY", "should-not-pass");
    vi.stubEnv("OPENAI_API_KEY", "should-not-pass");
    const { calls } = await runWith("codex/ok.jsonl");
    const [call] = calls;
    if (!call) throw new Error("codex was not run");
    const workDir = call.options.cwd ?? "";
    expect(call.cmd).toBe("codex");
    expect(call.args).toEqual([
      "exec",
      "--ignore-user-config",
      "--json",
      "--output-schema",
      "schema.json",
      "--sandbox",
      "read-only",
      "--ephemeral",
      "--skip-git-repo-check",
      "-C",
      workDir,
      // Ruling E-3: the prompt comes before `--image`, whose `<FILE>...` would take a following prompt as a file.
      PROMPT,
      "--image",
      "image.png",
    ]);
    expect(call.files).toEqual(["image.png", "schema.json"]);
    expect(JSON.parse(call.schemaJson ?? "{}")).toMatchObject({
      additionalProperties: false,
      required: ["merchant", "total"],
    });
    expect(call.options.env?.CODEX_API_KEY).toBeUndefined();
    expect(call.options.env?.OPENAI_API_KEY).toBeUndefined();
  });

  it("codex exec argv carries --ignore-user-config once, before the prompt", async () => {
    for (const over of [{}, { model: "gpt-6.2-astra" }, { file: null }]) {
      const { calls } = await runWith("codex/ok.jsonl", over);
      const args = calls[0]?.args ?? [];
      expect(args.filter((a) => a === "--ignore-user-config")).toHaveLength(1);
      expect(args.indexOf("--ignore-user-config")).toBe(1);
      expect(args.indexOf("--ignore-user-config")).toBeLessThan(args.indexOf(PROMPT));
    }
  });

  it("for a PNG with no model, the argument after the image path is not the prompt (ruling E-3)", async () => {
    const { calls } = await runWith("codex/ok.jsonl");
    const args = calls[0]?.args ?? [];
    const image = args.indexOf("--image");
    expect(args[image + 1]).toBe("image.png");
    expect(args[image + 2]).toBeUndefined();
    expect(args.indexOf(PROMPT)).toBeLessThan(image);
  });

  it("the model goes before the prompt, and the prompt before the image", async () => {
    const { calls } = await runWith("codex/ok.jsonl", { model: "gpt-6.2-astra" });
    expect(calls[0]?.args.slice(-5)).toEqual(["-m", "gpt-6.2-astra", PROMPT, "--image", "image.png"]);
  });

  it("the model goes before the prompt; no file means no --image", async () => {
    const { calls } = await runWith("codex/ok.jsonl", { model: "gpt-6.2-astra", file: null });
    expect(calls[0]?.args.slice(-3)).toEqual(["-m", "gpt-6.2-astra", PROMPT]);
    expect(calls[0]?.args).not.toContain("--image");
  });

  it("codex JSONL parses the last agent message, with tokens from turn.completed", async () => {
    const { result } = await runWith("codex/ok.jsonl");
    expect(result).toEqual({
      ok: true,
      value: { merchant: "Corner Supply Co", total: "10.71" },
      usage: { inputTokens: 2400, outputTokens: 85, costMicroUsd: null, costSource: null },
      model: null,
    });
  });

  it("turn.failed is PROVIDER_ERROR; an answer that isn't JSON is INVALID_OUTPUT", async () => {
    expect((await runWith("codex/turn-failed.jsonl")).result).toMatchObject({ ok: false, code: "PROVIDER_ERROR" });
    expect((await runWith("codex/not-json.jsonl")).result).toMatchObject({ ok: false, code: "INVALID_OUTPUT" });
    expect((await runWith({ stdout: '{"type":"turn.started"}\n' })).result).toMatchObject({
      ok: false,
      code: "NO_STRUCTURED_OUTPUT",
    });
  });

  it("a timeout is TIMEOUT; a missing codex is NOT_INSTALLED", async () => {
    expect((await runWith({ code: null, timedOut: true })).result).toMatchObject({ ok: false, code: "TIMEOUT" });
    expect((await runWith(ENOENT)).result).toMatchObject({ ok: false, code: "NOT_INSTALLED" });
  });

  it("codex refuses PDFs through runAiTask, and the runner is not called", async () => {
    const db = await newTestDb();
    const { id: companyId } = await createCompany(db, { name: "Acme", booksStartDate: "2025-01-01" }, "test");
    await updateAiSettings(db, { enabled: ["codex"], defaultProvider: "codex" }, "test");
    const runner = fakeRunner(() => ({}));
    const registry = createAiRegistry([createCodexProvider({ run: runner.run })]);
    const file = { path: pdf, mediaType: "application/pdf" };
    const r = await runAiTask({ db, registry, companyId, fileId: null }, req({ file }));
    expect(r).toMatchObject({ ok: false, code: "UNSUPPORTED_INPUT" });
    expect(runner.calls).toHaveLength(0);
  });
});

describe("Codex status", () => {
  async function statusWith(login: Reply, probe = true) {
    const runner = fakeRunner((_cmd, args) => (args[0] === "--version" ? { stdout: "codex-cli 0.145.0\n" } : login));
    const status = await createCodexProvider({ run: runner.run }).status({ probe });
    return { status, calls: runner.calls };
  }

  it("signed in with ChatGPT is connected, with fixed text (final review B I3)", async () => {
    const { status, calls } = await statusWith({ stdout: "Logged in using ChatGPT\nPlan: plus\n" });
    expect(status).toEqual({
      state: "connected",
      version: "0.145.0",
      detail: "Signed in with your ChatGPT plan",
      problems: [],
    });
    expect(calls.map((c) => c.args.join(" "))).toEqual(["--version", "login status"]);
  });

  it.each([
    ["an API key on stderr", { stderr: "Logged in using an API key - sk-proj-***ABCDE\n" }],
    ["an API key on stdout", { stdout: "Logged in using an API key - sk-proj-***ABCDE\n" }],
    ["an access token", { stdout: "Logged in using access token\n" }],
    ["a Bedrock key", { stderr: "Logged in using Amazon Bedrock API key\n" }],
  ])("signed in with %s is not connected, and no CLI text reaches the client", async (_what, reply) => {
    const { status } = await statusWith(reply);
    expect(status).toEqual({
      state: "installedNotSignedIn",
      version: "0.145.0",
      detail: "Signed in with an API key or token",
      problems: [CODEX_API_KEY_PROBLEM],
    });
    expect(JSON.stringify(status)).not.toMatch(/sk-proj|ABCDE|Logged in/);
  });

  it("an exit-0 answer that doesn't name ChatGPT is not connected, in fixed words", async () => {
    const { status } = await statusWith({ stdout: "Some new mode: secret-thing-123\n" });
    expect(status).toEqual({
      state: "installedNotSignedIn",
      version: "0.145.0",
      detail: "Signed in",
      problems: [CODEX_UNKNOWN_SIGN_IN],
    });
  });

  it("login status non-zero is installedNotSignedIn; without probe it isn't asked", async () => {
    expect((await statusWith({ code: 1, stdout: "Not logged in\n" })).status.state).toBe("installedNotSignedIn");
    const unprobed = await statusWith({ stdout: "Logged in using ChatGPT\n" }, false);
    expect(unprobed.calls.map((c) => c.args[0])).toEqual(["--version"]);
    expect(unprobed.status.state).not.toBe("connected");
  });

  it("refuses to exist under tests without an injected runner", () => {
    expect(() => createCodexProvider()).toThrow(/inject/i);
  });
});
