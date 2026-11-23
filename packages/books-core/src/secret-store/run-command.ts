import { execFile } from "node:child_process";

export interface CommandOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Written to the child's stdin, then stdin is closed. Secrets go here, never in argv. */
  stdin?: string;
  timeoutMs: number;
}

export interface CommandResult {
  /** The exit code; null when the command could not start or was killed. */
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Runs a program directly (no shell). Never rejects: failures come back as a result. */
export type CommandRunner = (cmd: string, args: string[], o: CommandOptions) => Promise<CommandResult>;

const MAX_BUFFER = 10 * 1024 * 1024;

function exitCode(err: unknown): number | null {
  if (err === null) return 0;
  const code = typeof err === "object" && err !== null && "code" in err ? err.code : undefined;
  return typeof code === "number" ? code : null;
}

const wasKilled = (err: unknown): boolean =>
  typeof err === "object" && err !== null && "killed" in err && err.killed === true;

/** The default `CommandRunner`, over `execFile`. */
export const runCommand: CommandRunner = (cmd, args, o) =>
  new Promise((resolve) => {
    const child = execFile(
      cmd,
      args,
      { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, maxBuffer: MAX_BUFFER, encoding: "utf8" },
      (err, stdout, stderr) => {
        resolve({ code: exitCode(err), stdout, stderr, timedOut: wasKilled(err) && exitCode(err) === null });
      },
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(o.stdin ?? "");
  });
