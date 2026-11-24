import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createClaudeCodeProvider } from "../src/ai/cli/claude-code.ts";
import { ENOENT, fakeRunner, fixture, type Reply } from "./ai-cli-helpers.ts";

const schema = z.object({ merchant: z.string(), total: z.string() });
const PROMPT = "Read this receipt.";
let dir: string;
let pdf: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-claude-"));
  pdf = join(dir, "Statement March.pdf");
  await writeFile(pdf, "%PDF-1.4 synthetic");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** Every variable that would send Claude Code (and the owner's files) somewhere other than the subscription. */
const REDIRECTING_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_BEDROCK_BASE_URL",
  "ANTHROPIC_BEDROCK_MANTLE_BASE_URL",
  "ANTHROPIC_VERTEX_BASE_URL",
  "ANTHROPIC_FOUNDRY_BASE_URL",
  "ANTHROPIC_FOUNDRY_API_KEY",
  "ANTHROPIC_CUSTOM_HEADERS",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_MANTLE",
];
/** The owner's network setup: it doesn't change where the request goes, so it stays. */
const KEPT_ENV = ["HTTPS_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"];

const req = (over: { model?: string } = {}) => ({
  task: "receipt" as const,
  file: { path: pdf, mediaType: "application/pdf" },
  prompt: PROMPT,
  schema,
  schemaName: "receipt",
  ...over,
});

async function runWith(reply: Reply | string) {
  const stdout = typeof reply === "string" ? await fixture(reply) : undefined;
  const runner = fakeRunner(() => (typeof reply === "string" ? { stdout } : reply));
  const result = await createClaudeCodeProvider({ run: runner.run }).run(req());
  return { result, calls: runner.calls };
}

describe("Claude Code provider", () => {
  it("claude args are exactly the locked-down set: no user settings, hooks or plugins (final review B I2)", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-should-not-pass");
    vi.stubEnv("CLAUDE_CODE_USE_BEDROCK", "1");
    const { calls } = await runWith("claude-code/ok.json");
    const [call] = calls;
    if (!call) throw new Error("claude was not run");
    expect(call.cmd).toBe("claude");
    const schemaArg = call.args[5] ?? "";
    expect(call.args).toEqual([
      "-p",
      `${PROMPT}\n\nFile: ./document.pdf`,
      "--output-format",
      "json",
      "--json-schema",
      schemaArg,
      "--tools",
      "Read",
      "--disallowedTools",
      "mcp__*",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--permission-mode",
      "dontAsk",
      "--permission-prompts",
      "none",
      "--setting-sources",
      "project,local",
      "--settings",
      '{"disableAllHooks":true}',
      "--max-turns",
      "4",
    ]);
    expect(call.args).not.toContain("--bare");
    expect(JSON.parse(schemaArg)).toMatchObject({ additionalProperties: false, required: ["merchant", "total"] });
    expect(call.files).toEqual(["document.pdf"]);
    expect(call.options.cwd).toBeDefined();
    expect(call.options.env?.ANTHROPIC_API_KEY).toBeUndefined();
    expect(call.options.env?.CLAUDE_CODE_USE_BEDROCK).toBeUndefined();
    expect(call.options.env?.PATH).toBe(process.env.PATH);
    expect(call.options.timeoutMs).toBe(120_000);
    expect(call.options.stdin).toBeUndefined();
  });

  it("the Claude Code --json-schema argument has no $schema key", async () => {
    const { calls } = await runWith("claude-code/ok.json");
    const args = calls[0]?.args ?? [];
    const schemaArg = args[args.indexOf("--json-schema") + 1] ?? "{}";
    const parsed = JSON.parse(schemaArg) as Record<string, unknown>;
    expect(Object.keys(parsed)).not.toContain("$schema");
    expect(parsed).toMatchObject({ type: "object", additionalProperties: false, required: ["merchant", "total"] });
  });

  it("Claude Code runs and auth status without ANTHROPIC_BASE_URL, the Bedrock, Vertex and Foundry base URLs, ANTHROPIC_CUSTOM_HEADERS or CLAUDE_CODE_USE_*", async () => {
    for (const name of REDIRECTING_ENV) vi.stubEnv(name, "https://gateway.example.test/");
    for (const name of KEPT_ENV) vi.stubEnv(name, "kept-value");
    const run = await runWith("claude-code/ok.json");
    const authJson = await fixture("claude-code/auth-claude-ai.json");
    const runner = fakeRunner((_cmd, args) => ({
      stdout: args[0] === "--version" ? "2.1.330 (Claude Code)\n" : authJson,
    }));
    await createClaudeCodeProvider({ run: runner.run }).status({ probe: true });
    const auth = runner.calls.find((c) => c.args.join(" ") === "auth status");
    for (const env of [run.calls[0]?.options.env, auth?.options.env]) {
      expect(env).toBeDefined();
      for (const name of REDIRECTING_ENV) expect(env?.[name], name).toBeUndefined();
      for (const name of KEPT_ENV) expect(env?.[name], name).toBe("kept-value");
      expect(env?.PATH).toBe(process.env.PATH);
    }
  });

  it("the model flag is added when a model is set", async () => {
    const runner = fakeRunner(async () => ({ stdout: await fixture("claude-code/ok.json") }));
    await createClaudeCodeProvider({ run: runner.run }).run(req({ model: "claude-sonnet-5-5" }));
    expect(runner.calls[0]?.args.slice(-2)).toEqual(["--model", "claude-sonnet-5-5"]);
  });

  it("claude structured output parses, with usage and an estimated cost", async () => {
    const { result } = await runWith("claude-code/ok.json");
    expect(result).toEqual({
      ok: true,
      value: { merchant: "Corner Supply Co", total: "10.71" },
      usage: { inputTokens: 4712, outputTokens: 410, costMicroUsd: 42_100n, costSource: "estimate" },
      model: "claude-opus-5-5",
    });
  });

  it("claude no structured output is NO_STRUCTURED_OUTPUT", async () => {
    expect((await runWith("claude-code/declined.json")).result).toMatchObject({
      ok: false,
      code: "NO_STRUCTURED_OUTPUT",
    });
  });

  it("claude invalid output is INVALID_OUTPUT; is_error is PROVIDER_ERROR", async () => {
    expect((await runWith("claude-code/invalid.json")).result).toMatchObject({ ok: false, code: "INVALID_OUTPUT" });
    const failed = (await runWith("claude-code/error.json")).result;
    expect(failed).toMatchObject({ ok: false, code: "PROVIDER_ERROR" });
    if (failed.ok) throw new Error("expected a failure");
    expect(failed.usage?.inputTokens).toBe(2000);
  });

  it("a timeout is TIMEOUT and the work dir is gone", async () => {
    const { result, calls } = await runWith({ code: null, timedOut: true });
    expect(result).toMatchObject({ ok: false, code: "TIMEOUT" });
    const cwd = calls[0]?.options.cwd;
    expect(cwd).toBeDefined();
    expect(existsSync(cwd ?? "")).toBe(false);
  });

  it("a missing claude is NOT_INSTALLED; non-JSON output is PROVIDER_ERROR", async () => {
    expect((await runWith(ENOENT)).result).toMatchObject({ ok: false, code: "NOT_INSTALLED" });
    expect((await runWith({ code: 1, stdout: "Error: something" })).result).toMatchObject({
      ok: false,
      code: "PROVIDER_ERROR",
    });
  });

  it("messages never carry the CLI's own output", async () => {
    const { result } = await runWith({ code: 1, stdout: "", stderr: "SECRET-STDERR-TEXT" });
    expect(JSON.stringify(result)).not.toContain("SECRET-STDERR-TEXT");
  });
});

describe("Claude Code status", () => {
  async function statusWith(opts: { version?: Reply; auth?: Reply; pdftoppm?: Reply; probe?: boolean }) {
    const authJson = await fixture("claude-code/auth-claude-ai.json");
    const runner = fakeRunner((cmd, args) => {
      if (cmd === "pdftoppm") return opts.pdftoppm ?? { stderr: "pdftoppm version 25.01.0" };
      if (args[0] === "--version") return opts.version ?? { stdout: "2.1.330 (Claude Code)\n" };
      return opts.auth ?? { stdout: authJson };
    });
    const status = await createClaudeCodeProvider({ run: runner.run }).status({ probe: opts.probe ?? true });
    return { status, calls: runner.calls };
  }

  it("signed in with claude.ai on 2.1.330 is connected", async () => {
    const { status, calls } = await statusWith({});
    expect(status).toEqual({ state: "connected", version: "2.1.330", detail: expect.any(String), problems: [] });
    expect(calls.map((c) => [c.cmd, ...c.args].join(" "))).toEqual([
      "claude --version",
      "claude auth status",
      "pdftoppm -v",
    ]);
  });

  it("signed in with an API key is not the subscription", async () => {
    const { status } = await statusWith({ auth: { stdout: await fixture("claude-code/auth-api-key.json") } });
    expect(status.state).toBe("installedNotSignedIn");
    expect(status.problems).toContain(
      "Claude Code is signed in with an API key; this provider uses your Claude subscription. Use the Anthropic API provider for keys.",
    );
  });

  it("auth status exit 1 is installedNotSignedIn; ENOENT is notInstalled", async () => {
    expect((await statusWith({ auth: { code: 1, stdout: '{"loggedIn":false}' } })).status.state).toBe(
      "installedNotSignedIn",
    );
    const missing = await statusWith({ version: ENOENT });
    expect(missing.status).toMatchObject({ state: "notInstalled", version: null });
    expect(missing.calls).toHaveLength(1);
  });

  it("version 2.1.200 asks for an update; a missing pdftoppm asks for poppler", async () => {
    const old = await statusWith({ version: { stdout: "2.1.200 (Claude Code)\n" } });
    expect(old.status.problems).toContain("Update Claude Code: claude update");
    const noPoppler = await statusWith({ pdftoppm: ENOENT });
    expect(noPoppler.status.problems).toContain("PDFs over 10 pages need poppler (brew install poppler)");
  });

  it("without probe, the sign-in is not checked (no auth status call)", async () => {
    const { status, calls } = await statusWith({ probe: false });
    expect(calls.map((c) => c.args[0])).toEqual(["--version"]);
    expect(status).toMatchObject({ version: "2.1.330" });
    expect(status.state).not.toBe("connected");
  });

  it("refuses to exist under tests without an injected runner", () => {
    expect(() => createClaudeCodeProvider()).toThrow(/inject/i);
  });
});
