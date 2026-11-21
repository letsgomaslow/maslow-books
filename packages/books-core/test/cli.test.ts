import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";

const run = promisify(execFile);
const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));
const KINDS = [
  "cardPaymentToCardPayable",
  "clearingBalanceNonZero",
  "uncategorizedBalance",
  "debtWithoutOrigination",
  "automatedEquityCategorization",
];

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

async function books(...args: string[]): Promise<Result> {
  try {
    const { stdout, stderr } = await run("node", [CLI, ...args]);
    return { code: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string; stderr?: string };
    return { code: err.code ?? -1, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

describe("books CLI", () => {
  const dirs: string[] = [];
  afterAll(async () => {
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });
  async function tmp(): Promise<string> {
    const d = await mkdtemp(join(tmpdir(), "books-cli-"));
    dirs.push(d);
    return d;
  }

  it("parity on the fixture exits 0 and reports 0 mismatches", async () => {
    const r = await books("parity", "--export", FIXTURE);
    expect(r.stderr).toBe("");
    expect(r.stdout).toContain("0 mismatches");
    expect(r.code).toBe(0);
  }, 60_000);

  it("import (working) then tasks lists all 5 task kinds", async () => {
    const dir = join(await tmp(), "books.db");
    const imp = await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", dir);
    expect(imp.code).toBe(0);
    expect(imp.stdout).toContain("entries");
    const again = await books("import", "--mode", "working", "--export", FIXTURE, "--data-dir", dir);
    expect(again.code).toBe(0);
    const t = await books("tasks", "--data-dir", dir, "--as-of", "2026-03-31");
    expect(t.code).toBe(0);
    for (const kind of KINDS) expect(t.stdout).toContain(kind);
  }, 120_000);

  it("tasks without a working company fails with a one-line error", async () => {
    const dir = join(await tmp(), "books.db");
    const r = await books("tasks", "--data-dir", dir);
    expect(r.code).toBe(1);
    expect(r.stderr.trim().split("\n")).toHaveLength(1);
    expect(r.stderr).toContain("Working books");
  }, 60_000);

  it("rejects unknown commands and bad modes", async () => {
    expect((await books("bogus")).code).toBe(1);
    expect((await books("import", "--mode", "x", "--export", FIXTURE)).code).toBe(1);
  }, 60_000);
});
