// `npm run approve` as a process of its own. Every value is made up, and no database is reached.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../scripts/approve-creator.ts", import.meta.url));
/** Nothing listens on port 1. */
const URL_PARTS = ["madeupuser", "madeuppassword", "127.0.0.1", "madeupdb"];
const [user, password, host, database] = URL_PARTS;
const UNREACHABLE = `postgres://${user}:${password}@${host}:1/${database}`;

function approve(args: string[], url?: string): { status: number | null; output: string } {
  const { DATABASE_URL_DIRECT: _ours, ...env } = process.env;
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: "utf8",
    env: url === undefined ? env : { ...env, DATABASE_URL_DIRECT: url },
  });
  return { status: run.status, output: run.stdout + run.stderr };
}

const expectNoUrl = (output: string) => {
  for (const part of URL_PARTS) expect(output).not.toContain(part);
};

describe("the approve script", () => {
  it.each([undefined, ""])("without a database URL (%j) approves nobody", (url) => {
    const { status, output } = approve(["new@example.com"], url);
    expect(status).toBe(1);
    expect(output).toContain("DATABASE_URL_DIRECT is not set; nobody was approved.");
  });

  it.each([
    "postgres://someone:hunter2@db.example/books",
    "someone:hunter2@db.example",
    "someone@db.example/books",
    "hunter2",
    "hunter2@",
    "hunter2 someone@db.example",
  ])("refuses %s as an address, without repeating it", (given) => {
    const { status, output } = approve([given], UNREACHABLE);
    expect(status).toBe(1);
    expect(output).toContain("give one email address");
    for (const part of ["someone", "hunter2", "db.example"]) expect(output).not.toContain(part);
    expectNoUrl(output);
  });

  it("with a database it can't reach says so, and never prints the URL", () => {
    const { status, output } = approve(["new@example.com"], UNREACHABLE);
    expect(status).toBe(1);
    expect(output).toContain("approving failed (ECONNREFUSED)");
    expectNoUrl(output);
  });
});
