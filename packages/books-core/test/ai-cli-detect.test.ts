import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { detectCli } from "../src/ai/cli/detect.ts";
import { createGeminiCliProvider } from "../src/ai/cli/gemini-cli.ts";
import { runCli } from "../src/ai/cli/run-cli.ts";
import { ENOENT, fakeRunner } from "./ai-cli-helpers.ts";

let dir: string;
let jpeg: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-cli-"));
  jpeg = join(dir, "my receipt (1).jpg");
  await writeFile(jpeg, "synthetic jpeg bytes");
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("CLI detection", () => {
  it("detectCli reads the version; ENOENT is not installed", async () => {
    const claude = fakeRunner(() => ({ stdout: "2.1.323 (Claude Code)\n" }));
    expect(await detectCli(claude.run, "claude")).toEqual({ installed: true, version: "2.1.323" });
    expect(claude.calls.map((c) => [c.cmd, ...c.args])).toEqual([["claude", "--version"]]);
    expect(await detectCli(fakeRunner(() => ({ stdout: "codex-cli 0.145.0\n" })).run, "codex")).toEqual({
      installed: true,
      version: "0.145.0",
    });
    expect(await detectCli(fakeRunner(() => ENOENT).run, "gemini")).toEqual({ installed: false, version: null });
  });

  it("gemini CLI is listed, not used", async () => {
    const installed = createGeminiCliProvider({ run: fakeRunner(() => ({ stdout: "0.40.1\n" })).run });
    expect(await installed.status()).toEqual({
      state: "unsupported",
      version: "0.40.1",
      detail: "Detected. Gemini CLI can't take files headlessly in a way this app can verify yet.",
      problems: [],
    });
    expect(Object.values(installed.descriptor.capabilities).every((c) => c === false)).toBe(true);
    const missing = createGeminiCliProvider({ run: fakeRunner(() => ENOENT).run });
    expect((await missing.status()).state).toBe("notInstalled");
    const r = await installed.run({ task: "receipt", file: null, prompt: "p", schema: z.object({}), schemaName: "x" });
    expect(r).toMatchObject({ ok: false, code: "UNSUPPORTED_INPUT" });
  });
});

describe("runCli", () => {
  it("copies only the file into a fresh work dir, strips env, and always removes the dir", async () => {
    vi.stubEnv("SOME_KEY", "strip-me");
    const runner = fakeRunner(() => ({ stdout: "done" }));
    const file = { path: jpeg, mediaType: "image/jpeg" };
    const { result, workDir } = await runCli(runner.run, "tool", ({ base }) => ["--file", base ?? ""], {
      file,
      timeoutMs: 5_000,
      stripEnv: ["SOME_KEY"],
    });
    expect(result.stdout).toBe("done");
    const [call] = runner.calls;
    expect(call?.args).toEqual(["--file", "image.jpg"]);
    expect(call?.files).toEqual(["image.jpg"]);
    expect(call?.options.cwd).toBe(workDir);
    expect(call?.options.env?.SOME_KEY).toBeUndefined();
    expect(existsSync(workDir)).toBe(false);
  });

  it("removes the work dir when the runner throws", async () => {
    let seen = "";
    const throwing = async (_c: string, _a: string[], o: { cwd?: string }) => {
      seen = o.cwd ?? "";
      throw new Error("boom");
    };
    await expect(runCli(throwing, "tool", () => [], { file: null, timeoutMs: 5_000, stripEnv: [] })).rejects.toThrow(
      "boom",
    );
    expect(seen).not.toBe("");
    expect(existsSync(seen)).toBe(false);
  });
});
