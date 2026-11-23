import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CommandOptions, CommandResult, CommandRunner } from "../src/secret-store/run-command.ts";

/** Hand-written CLI outputs in the documented formats (no real data). */
export const AI_FIXTURES = fileURLToPath(new URL("./fixtures/ai", import.meta.url));
export const fixture = (path: string): Promise<string> => readFile(join(AI_FIXTURES, path), "utf8");

export type Reply = Partial<CommandResult>;

/** What one call to the injected runner saw, including its working directory's files at that moment. */
export interface RunnerCall {
  cmd: string;
  args: string[];
  options: CommandOptions;
  files: string[];
  schemaJson: string | null;
}

export const ENOENT: Reply = { code: null, stdout: "", stderr: "", timedOut: false };

/** A `CommandRunner` that never runs anything: it answers from `respond` and records each call. */
export function fakeRunner(respond: (cmd: string, args: string[]) => Reply | Promise<Reply>) {
  const calls: RunnerCall[] = [];
  const run: CommandRunner = async (cmd, args, options) => {
    const cwd = options.cwd;
    const files = cwd && existsSync(cwd) ? (await readdir(cwd)).sort() : [];
    const schemaJson = cwd && files.includes("schema.json") ? await readFile(join(cwd, "schema.json"), "utf8") : null;
    calls.push({ cmd, args, options, files, schemaJson });
    return { code: 0, stdout: "", stderr: "", timedOut: false, ...(await respond(cmd, args)) };
  };
  return { run, calls };
}
