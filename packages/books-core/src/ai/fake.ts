import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AiProvider,
  type AiRequest,
  type AiRunResult,
  type AiUsage,
  aiFailure,
  type ProviderCapabilities,
  type ProviderId,
  type ProviderStatus,
} from "./types.ts";

export type FakeAnswers = Map<string, unknown> | ((req: AiRequest<unknown>) => unknown);

export interface FakeAiProviderOptions {
  /** Default `fake`; tests give fakes other ids to stand in for real providers. */
  id?: ProviderId;
  capabilities?: Partial<ProviderCapabilities>;
  status?: Partial<ProviderStatus>;
  /** By the sha256 of the request's file (e.g. `fakeAiResponses`), or computed from the request. */
  answers: FakeAnswers;
  usage?: AiUsage;
}

const sha256Of = async (path: string): Promise<string> =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");

async function answerFor(answers: FakeAnswers, req: AiRequest<unknown>): Promise<unknown> {
  if (typeof answers === "function") return answers(req);
  return req.file ? answers.get(await sha256Of(req.file.path)) : undefined;
}

/**
 * Answers read at run time (e2e's `BOOKS_AI_FAKE_DIR`): from `<dir>/<sha256 of the file>.json` for a request with a
 * file, else from `<dir>/<schemaName>.json` (e.g. `auto_categories.json`); none when that file doesn't exist.
 */
export function fakeAnswersFromDir(dir: string): FakeAnswers {
  return async (req) => {
    const name = req.file ? await sha256Of(req.file.path) : req.schemaName;
    const text = await readFile(join(dir, `${name}.json`), "utf8").catch(() => null);
    return text === null ? undefined : JSON.parse(text);
  };
}

/**
 * A provider that answers from fixed data and sends nothing anywhere (tests and e2e). An unknown file is
 * `NO_STRUCTURED_OUTPUT`; an answer the schema rejects is `INVALID_OUTPUT`, as for a real provider.
 */
export function createFakeAiProvider(opts: FakeAiProviderOptions): AiProvider {
  const status: ProviderStatus = { state: "connected", version: null, detail: "Test provider", problems: [] };
  return {
    descriptor: {
      id: opts.id ?? "fake",
      kind: "api",
      label: "Test provider",
      vendor: "Test",
      dataNote: "Files stay on this computer (test provider)",
      signInHint: "Nothing to sign in to",
      capabilities: {
        pdf: true,
        pdfText: false,
        image: true,
        structuredJson: true,
        reportsUsage: true,
        reportsCost: true,
        ...opts.capabilities,
      },
      models: null,
      defaultModel: null,
      personalUseOnly: false,
    },
    async status() {
      return { ...status, ...opts.status };
    },
    async run<T>(req: AiRequest<T>): Promise<AiRunResult<T>> {
      const usage = opts.usage ?? null;
      const model = req.model ?? null;
      const answer = await answerFor(opts.answers, req);
      if (answer === undefined) return aiFailure("NO_STRUCTURED_OUTPUT", { phrase: "test provider", usage, model });
      const parsed = req.schema.safeParse(answer);
      if (!parsed.success) return aiFailure("INVALID_OUTPUT", { phrase: "test provider", usage, model });
      return { ok: true, value: parsed.data, usage, model };
    },
  };
}
