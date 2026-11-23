import { type CommandRunner, runCommand } from "../../secret-store/run-command.ts";
import { notFound } from "./run-cli.ts";

const DETECT_TIMEOUT_MS = 10_000;

/** The first `x.y.z` in a `--version` line (`2.1.323 (Claude Code)`, `codex-cli 0.145.0`). */
export const parseVersion = (text: string): string | null => /\d+\.\d+\.\d+/.exec(text)?.[0] ?? null;

/** Whether `<cmd> --version` runs at all, and the version it prints. Runs only the version flag. */
export async function detectCli(
  run: CommandRunner,
  cmd: "claude" | "codex" | "gemini",
): Promise<{ installed: boolean; version: string | null }> {
  const r = await run(cmd, ["--version"], { timeoutMs: DETECT_TIMEOUT_MS });
  if (notFound(r)) return { installed: false, version: null };
  return { installed: true, version: r.code === 0 ? parseVersion(r.stdout) : null };
}

/** The runner a CLI provider uses: the real one, except that tests must inject theirs (no real CLI ever runs). */
export function cliRunner(run: CommandRunner | undefined, label: string): CommandRunner {
  if (!run && process.env.VITEST) throw new Error(`${label} never runs under tests: inject a CommandRunner`);
  return run ?? runCommand;
}

/** `a >= b` for `x.y.z` versions. */
export function versionAtLeast(a: string, b: string): boolean {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}
