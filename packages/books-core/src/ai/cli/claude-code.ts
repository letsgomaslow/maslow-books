// Claude Code on the owner's Claude subscription, run headless and locked down: it may only read the one file it is
// given, in a fresh directory, with no MCP servers, skills or saved session, and answers through `--json-schema`.
import { z } from "zod";
import type { CommandRunner } from "../../secret-store/run-command.ts";
import { toStrictJsonSchema, withoutDialect } from "../schema.ts";
import {
  type AiProvider,
  type AiRequest,
  type AiRunResult,
  type AiUsage,
  aiFailure,
  type ProviderDescriptor,
  type ProviderStatus,
  type StatusOptions,
} from "../types.ts";
import { cliRunner, detectCli, versionAtLeast } from "./detect.ts";
import { envWithout, notFound, runCli } from "./run-cli.ts";

/** The first version with `--permission-prompts`. */
export const CLAUDE_CODE_MIN_VERSION = "2.1.259";
/** Env that would move Claude Code off the subscription (an API key, a token, or a cloud provider). */
const STRIP_ENV = new Set([
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "ANTHROPIC_CUSTOM_HEADERS",
]);
/**
 * Every Anthropic base URL, auth token or API key, by name pattern: `ANTHROPIC_BASE_URL` and the Bedrock, Bedrock
 * Mantle, Vertex, Google Cloud, AWS and Foundry `*_BASE_URL`s (code.claude.com/docs/en/env-vars), and every
 * `CLAUDE_CODE_USE_*` switch. A gateway URL in the owner's shell would otherwise receive the files (live check
 * 2026-11-24, row 5).
 */
const STRIP_PATTERNS = [
  /^ANTHROPIC_(.*_)?BASE_URL$/,
  /^ANTHROPIC_(.*_)?AUTH_TOKEN$/,
  /^ANTHROPIC_(.*_)?API_KEY$/,
  /^CLAUDE_CODE_USE_/,
];

/**
 * True for a variable Claude Code must not see: it could send the run (and the file) somewhere other than the
 * owner's subscription. Proxy and CA variables (`HTTPS_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`) are kept: they are
 * the owner's network setup and don't change the destination.
 */
export function stripEnv(name: string): boolean {
  return STRIP_ENV.has(name) || STRIP_PATTERNS.some((p) => p.test(name));
}

/** The names `stripEnv` drops from this process's env, read at call time. */
const strippedNames = (): string[] => Object.keys(process.env).filter(stripEnv);
const RUN_TIMEOUT_MS = 120_000;
const NO_HOOKS = JSON.stringify({ disableAllHooks: true });
const STATUS_TIMEOUT_MS = 15_000;
const LABEL = "Claude Code";

const DESCRIPTOR: ProviderDescriptor = {
  id: "claude-code",
  kind: "cli",
  label: "Claude Code (your Claude subscription)",
  vendor: "Anthropic",
  dataNote: "Files are sent to Anthropic",
  signInHint: "Run `claude` once in Terminal and sign in",
  capabilities: { pdf: true, pdfText: false, image: true, structuredJson: true, reportsUsage: true, reportsCost: true },
  models: null,
  defaultModel: null,
  personalUseOnly: true,
};

export const UPDATE_PROBLEM = "Update Claude Code: claude update";
export const API_KEY_PROBLEM =
  "Claude Code is signed in with an API key; this provider uses your Claude subscription. Use the Anthropic API provider for keys.";
export const POPPLER_PROBLEM = "PDFs over 10 pages need poppler (brew install poppler)";
const NOT_CHECKED = "Sign-in not checked yet. Choose Check again.";

/** The part of `claude -p --output-format json`'s result this adapter reads. */
const resultSchema = z.object({
  is_error: z.boolean().optional(),
  structured_output: z.unknown().optional(),
  total_cost_usd: z.number().nonnegative().optional(),
  usage: z
    .object({
      input_tokens: z.number().int().nonnegative(),
      cache_creation_input_tokens: z.number().int().nonnegative().optional(),
      cache_read_input_tokens: z.number().int().nonnegative().optional(),
      output_tokens: z.number().int().nonnegative(),
    })
    .optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});
type ClaudeResult = z.infer<typeof resultSchema>;

/** Input counts every token read (cached or not); the cost is Claude Code's own client-side estimate. */
function usageOf(r: ClaudeResult): AiUsage {
  const u = r.usage;
  const input = u ? u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) : null;
  const cost = r.total_cost_usd === undefined ? null : BigInt(Math.round(r.total_cost_usd * 1_000_000));
  return {
    inputTokens: input,
    outputTokens: u?.output_tokens ?? null,
    costMicroUsd: cost,
    costSource: cost === null ? null : "estimate",
  };
}

function parseResult<T>(stdout: string, req: AiRequest<T>): AiRunResult<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    return aiFailure("PROVIDER_ERROR", { phrase: LABEL, model: req.model ?? null });
  }
  const parsed = resultSchema.safeParse(raw);
  if (!parsed.success) return aiFailure("PROVIDER_ERROR", { phrase: LABEL, model: req.model ?? null });
  const usage = usageOf(parsed.data);
  const model = req.model ?? Object.keys(parsed.data.modelUsage ?? {})[0] ?? null;
  const fail = { phrase: LABEL, usage, model };
  if (parsed.data.is_error) return aiFailure("PROVIDER_ERROR", fail);
  const output = parsed.data.structured_output;
  if (output === undefined || output === null) return aiFailure("NO_STRUCTURED_OUTPUT", fail);
  const value = req.schema.safeParse(output);
  return value.success ? { ok: true, value: value.data, usage, model } : aiFailure("INVALID_OUTPUT", fail);
}

/**
 * Exactly these flags: read-only tools, no MCP, no skills, nothing saved, nobody to ask, a few turns at most. The
 * owner's user settings (their hooks and enabled plugins) never load, and no hook runs (final review B I2):
 * `--setting-sources project,local` reads only the empty work directory's sources, and `disableAllHooks` stops any
 * other hook. Both flags are in `claude --help` 2.1.323; `disableAllHooks` is confirmed in the owner's live run.
 */
function claudeArgs(req: AiRequest<unknown>, schemaJson: string, base: string | null): string[] {
  const prompt = base ? `${req.prompt}\n\nFile: ./${base}` : req.prompt;
  return [
    ...["-p", prompt, "--output-format", "json", "--json-schema", schemaJson],
    ...["--tools", "Read", "--disallowedTools", "mcp__*", "--strict-mcp-config", "--disable-slash-commands"],
    ...["--no-session-persistence", "--permission-mode", "dontAsk", "--permission-prompts", "none"],
    ...["--setting-sources", "project,local", "--settings", NO_HOOKS],
    ...["--max-turns", "4"],
    ...(req.model ? ["--model", req.model] : []),
  ];
}

type AuthState = "subscription" | "apiKey" | "signedOut";

/** `claude auth status` (JSON by default): exit 0 is signed in; `authMethod` says with what. */
async function authState(run: CommandRunner): Promise<AuthState> {
  const r = await run("claude", ["auth", "status"], { env: envWithout(strippedNames()), timeoutMs: STATUS_TIMEOUT_MS });
  if (r.code !== 0) return "signedOut";
  let raw: unknown;
  try {
    raw = JSON.parse(r.stdout);
  } catch {
    return "signedOut";
  }
  const parsed = z.object({ authMethod: z.string() }).safeParse(raw);
  if (!parsed.success) return "signedOut";
  return parsed.data.authMethod === "claude.ai" ? "subscription" : "apiKey";
}

async function status(run: CommandRunner, opts: StatusOptions = {}): Promise<ProviderStatus> {
  const { installed, version } = await detectCli(run, "claude");
  if (!installed) return { state: "notInstalled", version: null, detail: "Claude Code isn't installed.", problems: [] };
  const problems = version && !versionAtLeast(version, CLAUDE_CODE_MIN_VERSION) ? [UPDATE_PROBLEM] : [];
  if (!opts.probe) return { state: "installedNotSignedIn", version, detail: NOT_CHECKED, problems };
  const auth = await authState(run);
  const poppler = await run("pdftoppm", ["-v"], { timeoutMs: STATUS_TIMEOUT_MS });
  if (notFound(poppler)) problems.push(POPPLER_PROBLEM);
  if (auth === "signedOut") return { state: "installedNotSignedIn", version, detail: DESCRIPTOR.signInHint, problems };
  if (auth === "apiKey") {
    return {
      state: "installedNotSignedIn",
      version,
      detail: "Signed in with an API key",
      problems: [API_KEY_PROBLEM, ...problems],
    };
  }
  return { state: "connected", version, detail: "Signed in with your Claude subscription", problems };
}

/** Claude Code (`claude -p`). Under tests it refuses to exist unless a fake `run` is injected. */
export function createClaudeCodeProvider(opts: { run?: CommandRunner } = {}): AiProvider {
  const run = cliRunner(opts.run, LABEL);
  return {
    descriptor: DESCRIPTOR,
    status: (o) => status(run, o),
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const schemaJson = JSON.stringify(withoutDialect(toStrictJsonSchema(req.schema)));
      const { result } = await runCli(run, "claude", ({ base }) => claudeArgs(req, schemaJson, base), {
        file: req.file,
        timeoutMs: req.timeoutMs ?? RUN_TIMEOUT_MS,
        stripEnv: strippedNames(),
      });
      if (result.timedOut) return aiFailure("TIMEOUT", { phrase: LABEL, model: req.model ?? null });
      if (notFound(result)) return aiFailure("NOT_INSTALLED", { phrase: LABEL, model: req.model ?? null });
      return parseResult(result.stdout, req);
    },
  };
}
