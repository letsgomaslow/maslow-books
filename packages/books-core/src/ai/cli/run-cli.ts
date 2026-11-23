import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandResult, CommandRunner } from "../../secret-store/run-command.ts";

export type CliFile = { path: string; mediaType: string };

export interface RunCliOptions {
  file: CliFile | null;
  timeoutMs: number;
  /** Env variables the child must not see (API keys that would switch a CLI off the owner's subscription). */
  stripEnv: string[];
  /** Writes anything else the CLI needs into the work dir (Codex's `schema.json`) before it runs. */
  prepare?: (workDir: string) => Promise<void>;
}

/** The work dir and the copied file's name in it (null without a file). */
export type CliArgsContext = { workDir: string; base: string | null };

const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** A fixed name from the media type (`document.pdf`, `image.png`): the owner's file name never reaches the CLI. */
export function workFileName(mediaType: string): string {
  const ext = EXTENSIONS[mediaType.toLowerCase()];
  if (!ext) return "file";
  return ext === "pdf" ? "document.pdf" : `image.${ext}`;
}

/** `process.env` without the named variables. */
export function envWithout(names: string[]): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of names) delete env[name];
  return env;
}

/**
 * Runs a CLI (no shell) in a fresh temporary work dir holding only a copy of the file (plus what `prepare` writes),
 * with `process.env` minus `stripEnv`. The dir is always removed afterwards, on a timeout or a throw too. `args` is
 * built once the dir exists, so it can name the dir and the copied file.
 */
export async function runCli(
  run: CommandRunner,
  cmd: string,
  args: (ctx: CliArgsContext) => string[],
  opts: RunCliOptions,
): Promise<{ result: CommandResult; workDir: string }> {
  const workDir = await mkdtemp(join(tmpdir(), "books-ai-"));
  try {
    const base = opts.file ? workFileName(opts.file.mediaType) : null;
    if (opts.file && base) await copyFile(opts.file.path, join(workDir, base));
    await opts.prepare?.(workDir);
    const env = envWithout(opts.stripEnv);
    const result = await run(cmd, args({ workDir, base }), { cwd: workDir, env, timeoutMs: opts.timeoutMs });
    return { result, workDir };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/** The command could not start (not on the PATH): no exit code, and not killed by the timeout. */
export const notFound = (r: CommandResult): boolean => r.code === null && !r.timedOut;
