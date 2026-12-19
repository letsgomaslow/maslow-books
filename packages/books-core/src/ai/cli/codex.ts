// Codex on the owner's ChatGPT plan, run headless (`codex exec`) in a read-only sandbox that keeps no session, and
// answering through `--output-schema`. Codex has no documented PDF input, so it reads images only.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { CommandRunner } from "../../secret-store/run-command.ts";
import { toStrictJsonSchema } from "../schema.ts";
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
import { cliRunner, detectCli } from "./detect.ts";
import { envWithout, notFound, runCli } from "./run-cli.ts";

/** Env that would move Codex off the ChatGPT plan onto an API key. */
const STRIP_ENV = ["CODEX_API_KEY", "OPENAI_API_KEY"];
const RUN_TIMEOUT_MS = 120_000;
const STATUS_TIMEOUT_MS = 15_000;
const LABEL = "Codex";
const SCHEMA_FILE = "schema.json";

const DESCRIPTOR: ProviderDescriptor = {
  id: "codex",
  kind: "cli",
  label: "Codex (your ChatGPT plan)",
  vendor: "OpenAI",
  dataNote: "Files are sent to OpenAI",
  signInHint: "Run `codex login` in Terminal",
  // No documented PDF input.
  capabilities: {
    pdf: false,
    pdfText: false,
    image: true,
    structuredJson: true,
    reportsUsage: true,
    reportsCost: false,
  },
  models: null,
  defaultModel: null,
  personalUseOnly: true,
};

/** The `codex exec --json` events this adapter reads (one JSON object per line). */
const eventSchema = z.object({
  type: z.string(),
  item: z.object({ type: z.string(), text: z.string().optional() }).optional(),
  usage: z
    .object({ input_tokens: z.number().int().nonnegative(), output_tokens: z.number().int().nonnegative() })
    .optional(),
});
type CodexEvent = z.infer<typeof eventSchema>;

function eventsOf(stdout: string): CodexEvent[] {
  return stdout.split(/\r?\n/).flatMap((line) => {
    if (line.trim() === "") return [];
    try {
      const parsed = eventSchema.safeParse(JSON.parse(line));
      return parsed.success ? [parsed.data] : [];
    } catch {
      return [];
    }
  });
}

/** The run's outcome from its events: a failure, the last agent message, and the turn's token counts. */
function summarize(events: CodexEvent[]): { failed: boolean; text: string | null; usage: AiUsage | null } {
  let failed = false;
  let text: string | null = null;
  let usage: AiUsage | null = null;
  for (const e of events) {
    if (e.type === "turn.failed" || e.type === "error") failed = true;
    if (e.type === "item.completed" && e.item?.type === "agent_message" && e.item.text !== undefined) {
      text = e.item.text;
    }
    if (e.type === "turn.completed" && e.usage) {
      const { input_tokens, output_tokens } = e.usage;
      usage = { inputTokens: input_tokens, outputTokens: output_tokens, costMicroUsd: null, costSource: null };
    }
  }
  return { failed, text, usage };
}

function parseEvents<T>(stdout: string, exitCode: number | null, req: AiRequest<T>): AiRunResult<T> {
  const { failed, text, usage } = summarize(eventsOf(stdout));
  const model = req.model ?? null;
  const fail = { phrase: LABEL, usage, model };
  if (failed || exitCode !== 0) return aiFailure("PROVIDER_ERROR", fail);
  if (text === null) return aiFailure("NO_STRUCTURED_OUTPUT", fail);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return aiFailure("INVALID_OUTPUT", fail);
  }
  const value = req.schema.safeParse(raw);
  return value.success ? { ok: true, value: value.data, usage, model } : aiFailure("INVALID_OUTPUT", fail);
}

/**
 * Exactly these flags; `-m` only when a model is set, `--image` only for an image.
 * - `--ignore-user-config` (in `codex exec --help` 0.145.0) keeps the owner's `~/.codex/config.toml` out: its model
 *   and MCP servers made every ChatGPT-plan run fail with 400 `model_not_found` (live check 2026-11-24); with the
 *   flag, 3 of 3 runs were right. The owner's skills still load (noted in the live check).
 * - The prompt comes before `--image` (ruling E-3, overriding the brief's prompt-last order): `-i, --image <FILE>...`
 *   takes every value up to the next flag, so a prompt right after it would be read as a second image. `exec --help`
 *   doesn't document `--`.
 */
function codexArgs(req: AiRequest<unknown>, workDir: string, base: string | null): string[] {
  return [
    ...["exec", "--ignore-user-config", "--json", "--output-schema", SCHEMA_FILE, "--sandbox", "read-only"],
    "--ephemeral",
    ...["--skip-git-repo-check", "-C", workDir],
    ...(req.model ? ["-m", req.model] : []),
    req.prompt,
    ...(base ? ["--image", base] : []),
  ];
}

export const CODEX_API_KEY_PROBLEM =
  "Codex is signed in with an API key or token; this provider uses your ChatGPT plan. Run `codex login` and choose ChatGPT, or use the OpenAI API provider for keys.";
export const CODEX_UNKNOWN_SIGN_IN =
  "Codex didn't say it is signed in with ChatGPT; this provider uses your ChatGPT plan. Run `codex login` and choose ChatGPT.";

/**
 * `codex login status`, read from stdout and stderr together and mapped to fixed text (final review B I3): only a
 * ChatGPT sign-in is connected; an API key, token or Bedrock key would bill the API, and the CLI's own words (which
 * can show part of a key) never reach the client.
 */
function signInStatus(
  r: { code: number | null; stdout: string; stderr: string },
  version: string | null,
): ProviderStatus {
  if (r.code !== 0) return { state: "installedNotSignedIn", version, detail: DESCRIPTOR.signInHint, problems: [] };
  const text = `${r.stdout}\n${r.stderr}`;
  if (/Logged in using ChatGPT/i.test(text)) {
    return { state: "connected", version, detail: "Signed in with your ChatGPT plan", problems: [] };
  }
  if (/API key|access token|Bedrock/i.test(text)) {
    const detail = "Signed in with an API key or token";
    return { state: "installedNotSignedIn", version, detail, problems: [CODEX_API_KEY_PROBLEM] };
  }
  return { state: "installedNotSignedIn", version, detail: "Signed in", problems: [CODEX_UNKNOWN_SIGN_IN] };
}

async function status(run: CommandRunner, opts: StatusOptions = {}): Promise<ProviderStatus> {
  const { installed, version } = await detectCli(run, "codex");
  if (!installed) return { state: "notInstalled", version: null, detail: "Codex isn't installed.", problems: [] };
  if (!opts.probe) {
    return {
      state: "installedNotSignedIn",
      version,
      detail: "Sign-in not checked yet. Choose Check again.",
      problems: [],
    };
  }
  const r = await run("codex", ["login", "status"], { env: envWithout(STRIP_ENV), timeoutMs: STATUS_TIMEOUT_MS });
  return signInStatus(r, version);
}

/** Codex (`codex exec`). Under tests it refuses to exist unless a fake `run` is injected. */
export function createCodexProvider(opts: { run?: CommandRunner } = {}): AiProvider {
  const run = cliRunner(opts.run, LABEL);
  return {
    descriptor: DESCRIPTOR,
    status: (o) => status(run, o),
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const model = req.model ?? null;
      if (req.file && !req.file.mediaType.toLowerCase().startsWith("image/")) {
        return aiFailure("UNSUPPORTED_INPUT", { phrase: LABEL, model });
      }
      const schemaJson = JSON.stringify(toStrictJsonSchema(req.schema));
      const { result } = await runCli(run, "codex", ({ workDir, base }) => codexArgs(req, workDir, base), {
        file: req.file,
        timeoutMs: req.timeoutMs ?? RUN_TIMEOUT_MS,
        stripEnv: STRIP_ENV,
        prepare: (workDir) => writeFile(join(workDir, SCHEMA_FILE), schemaJson),
      });
      if (result.timedOut) return aiFailure("TIMEOUT", { phrase: LABEL, model });
      if (notFound(result)) return aiFailure("NOT_INSTALLED", { phrase: LABEL, model });
      return parseEvents(result.stdout, result.code, req);
    },
  };
}
