import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMemorySecretStore, mercuryTokenAccount, type SecretStore } from "@maslow/books-core";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

const TOKEN = "secret-token:TEST-abcdef123456";

let h: Harness;
let secrets: SecretStore;
let dir: string;
let envFile: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "books-local-token-"));
  envFile = join(dir, "token-fixture.env");
  secrets = createMemorySecretStore();
  h = await startHarness({ secrets, mercury: { envFilePath: envFile } });
});
afterAll(async () => {
  await h.close();
  await rm(dir, { recursive: true, force: true });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;
type Connection = { connected: boolean; tokenLast4: string | null; status: string; envFileExists: boolean };

/** Every row of every table, as JSON text. */
async function dumpAllTables(): Promise<string> {
  const tables = await h.db.execute<{ name: string }>(
    sql`select table_name as name from information_schema.tables where table_schema = 'public'`,
  );
  let out = "";
  for (const { name } of tables.rows) {
    const rows = await h.db.execute<{ j: string }>(sql.raw(`select row_to_json(t)::text as j from "${name}" t`));
    out += rows.rows.map((r) => r.j).join("\n");
  }
  return out;
}

function captureConsole(): () => string {
  const lines: string[] = [];
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : String(a))).join(" "));
    });
  }
  return () => lines.join("\n");
}

describe("Mercury token routes", () => {
  it("GET /mercury/connection before a token: not connected, and the env file is reported absent", async () => {
    const r = await call<Connection>(h, "GET", w("/mercury/connection"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ connected: false, tokenLast4: null, status: "notConnected", envFileExists: false });
  });

  it("tokens never leak: tables, audit rows, console output and the PUT response hold only the last 4", async () => {
    const output = captureConsole();
    const r = await call<Connection>(h, "PUT", w("/mercury/token"), { token: TOKEN });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ connected: true, tokenLast4: "3456" });
    expect(await secrets.get(mercuryTokenAccount(h.workingId))).toBe(TOKEN);
    // A refused and a failed save, too: neither may echo what was sent.
    const bad = await call<ErrorBody>(h, "PUT", w("/mercury/token"), { token: "TEST-abcdef123456 with spaces" });
    expect(bad.status).toBe(422);
    const dump = await dumpAllTables();
    const texts = [JSON.stringify(r.body), JSON.stringify(bad.body), dump, output()];
    for (const text of texts) {
      expect(text).not.toContain("abcdef123456");
      expect(text).not.toContain("abcdef");
    }
    expect(dump).toMatch(/"last4": ?"3456"/);
  });

  it("a secret store failure answers a fixed message and logs nothing of the token", async () => {
    const output = captureConsole();
    const failing: SecretStore = {
      get: async () => null,
      set: async (_a, value) => {
        throw new Error(`boom ${value}`);
      },
      delete: async () => {},
    };
    const h2 = await startHarness({ secrets: failing });
    try {
      const r = await call<ErrorBody>(h2, "PUT", `/api/companies/${h2.workingId}/mercury/token`, { token: TOKEN });
      expect(r.status).toBe(500);
      expect(r.body.error).toEqual({ code: "TOKEN_SAVE_FAILED", message: "The token could not be saved." });
      expect(output()).not.toContain("abcdef");
    } finally {
      await h2.close();
    }
  });

  it("a save that lost to another writer is 409 BUSY, and logs nothing of the token", async () => {
    const output = captureConsole();
    const busy: SecretStore = {
      get: async () => null,
      set: async (_a, value) => {
        const driver = Object.assign(new Error("deadlock detected"), { code: "40P01" });
        throw new Error(`boom ${value}`, { cause: new Error("Failed query", { cause: driver }) });
      },
      delete: async () => {},
    };
    const h2 = await startHarness({ secrets: busy });
    try {
      const r = await call<ErrorBody>(h2, "PUT", `/api/companies/${h2.workingId}/mercury/token`, { token: TOKEN });
      expect(r.status).toBe(409);
      expect(r.body.error).toEqual({ code: "BUSY", message: "Someone else is changing these books. Try again." });
      expect(output()).not.toContain("abcdef");
    } finally {
      await h2.close();
    }
  });

  it("PUT on the mirror is 409 READ_ONLY_COMPANY", async () => {
    const r = await call<ErrorBody>(h, "PUT", m("/mercury/token"), { token: TOKEN });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });

  it("POST /mercury/token/import-env reads the server's fixed env file; a missing key is 404", async () => {
    await writeFile(envFile, "OTHER=1\n");
    const missing = await call<ErrorBody>(h, "POST", w("/mercury/token/import-env"), { path: "/etc/passwd" });
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe("ENV_TOKEN_NOT_FOUND");
    await writeFile(envFile, "OTHER=1\nMERCURY_API_TOKEN='secret-token:TEST-fromenv9876'\n");
    const r = await call<Connection>(h, "POST", w("/mercury/token/import-env"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ connected: true, tokenLast4: "9876", envFileExists: true });
  });

  it("DELETE /mercury/token disconnects", async () => {
    const r = await call<Connection>(h, "DELETE", w("/mercury/token"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ connected: false, tokenLast4: null, status: "notConnected" });
    expect(await secrets.get(mercuryTokenAccount(h.workingId))).toBeNull();
  });
});
