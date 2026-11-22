import { type ChildProcess, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const MAIN = fileURLToPath(new URL("../main.ts", import.meta.url));

function start(dir: string): ChildProcess {
  return spawn("node", [MAIN], {
    env: { ...process.env, BOOKS_DATA_DIR: dir, BOOKS_PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const output = (child: ChildProcess, stream: "stdout" | "stderr", until: RegExp): Promise<string> =>
  new Promise((resolve, reject) => {
    let text = "";
    child[stream]?.on("data", (d: Buffer) => {
      text += d.toString();
      if (until.test(text)) resolve(text);
    });
    child.on("exit", () => reject(new Error(`exited before ${until}: ${text}`)));
  });

const exited = (child: ChildProcess): Promise<number | null> =>
  new Promise((resolve) => child.on("exit", (code) => resolve(code)));

describe("main", () => {
  const children: ChildProcess[] = [];
  const dirs: string[] = [];
  afterAll(async () => {
    for (const c of children) c.kill("SIGKILL");
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  it("refuses to start on a locked data dir and exits 1 with the lock message", async () => {
    const dir = await mkdtemp(join(tmpdir(), "books-local-"));
    dirs.push(dir);
    const first = start(dir);
    children.push(first);
    const banner = await output(first, "stdout", /listening on http:\/\/127\.0\.0\.1:\d+/);
    expect(banner).toContain("127.0.0.1");

    const second = start(dir);
    children.push(second);
    const stderr = output(second, "stderr", /in use by process/).catch((e: Error) => e.message);
    expect(await exited(second)).toBe(1);
    const message = await stderr;
    expect(message).toContain(`process ${first.pid}`);
    expect(message.trim().split("\n")).toHaveLength(1);

    first.kill("SIGTERM");
    expect(await exited(first)).toBe(0);
  });
});
