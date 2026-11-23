import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, mercuryConnections } from "../src/db/schema.ts";
import {
  createCompany,
  createMemorySecretStore,
  getMercuryConnection,
  importMercuryExport,
  importTokenFromEnvFile,
  MercuryError,
  mercuryTokenAccount,
  removeMercuryToken,
  type SecretStore,
  saveMercuryToken,
} from "../src/index.ts";
import { MINI_EXPORT, newTestDb } from "./helpers.ts";

let db: BooksDb;
let secrets: SecretStore;
let working: string;
let mirror: string;
let demo: string;
let dir: string;

async function imported(name: string, mode: "working" | "mirror"): Promise<string> {
  const { id } = await createCompany(db, { name, booksStartDate: "2025-01-01", kind: mode, mercuryRole: mode });
  await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId: id, mode, actor: "test" });
  return id;
}

beforeAll(async () => {
  db = await newTestDb();
  secrets = createMemorySecretStore();
  working = await imported("Working books", "working");
  mirror = await imported("Mercury mirror", "mirror");
  ({ id: demo } = await createCompany(db, { name: "Demo", booksStartDate: "2025-01-01", isDemo: true }));
  dir = await mkdtemp(join(tmpdir(), "books-token-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

const code = (e: unknown): string | undefined => (e as { code?: string }).code;
const audits = (companyId: string, action: string) =>
  db
    .select({ after: auditLog.after, before: auditLog.before })
    .from(auditLog)
    .where(and(eq(auditLog.companyId, companyId), eq(auditLog.action, action)))
    .orderBy(auditLog.id);

describe("Mercury token", () => {
  it("before any token: not connected, and nothing is read from Mercury", async () => {
    const c = await getMercuryConnection(db, working);
    expect(c).toMatchObject({ connected: false, tokenLast4: null, org: null, status: "notConnected" });
    expect(c.envFileExists).toBe(false);
  });

  it("save stores the token in the secret store and only its last 4 in the table and the audit", async () => {
    const { last4 } = await saveMercuryToken(db, secrets, working, "  secret-token:TEST-abcdef123456 \n", "test");
    expect(last4).toBe("3456");
    expect(await secrets.get(mercuryTokenAccount(working))).toBe("secret-token:TEST-abcdef123456");
    const [row] = await db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, working));
    expect(row?.tokenLast4).toBe("3456");
    expect(JSON.stringify(row)).not.toContain("abcdef");
    const rows = await audits(working, "mercury.token_set");
    expect(rows.at(-1)?.after).toEqual({ last4: "3456", source: "paste" });
    const c = await getMercuryConnection(db, working);
    expect(c).toMatchObject({ connected: true, tokenLast4: "3456", status: "untested" });
  });

  it("sync start is the day after the latest export entry, set once on the first save", async () => {
    // The mini export's last entry is E9 on 2026-03-01.
    expect((await getMercuryConnection(db, working)).syncStart).toBe("2026-03-02");
    await saveMercuryToken(db, secrets, working, "secret-token:TEST-rotated-7777", "test");
    expect((await getMercuryConnection(db, working)).syncStart).toBe("2026-03-02");
  });

  it.each([["short"], ["has spaces in the middle of it"], ['secret-token:has"quote']])(
    "refuses %j as INVALID_TOKEN without echoing it",
    async (token) => {
      const err = await saveMercuryToken(db, secrets, working, token, "test").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(MercuryError);
      expect(code(err)).toBe("INVALID_TOKEN");
      expect((err as Error).message).not.toContain(token);
    },
  );

  it("a long printable token without the prefix is accepted", async () => {
    const { last4 } = await saveMercuryToken(db, secrets, working, "abcdefghijklmnopqrstuvwxyz0123", "test");
    expect(last4).toBe("0123");
  });

  it("the mirror is READ_ONLY_COMPANY and a demo is NOT_A_WORKING_COMPANY", async () => {
    const token = "secret-token:TEST-abcdef123456";
    expect(code(await saveMercuryToken(db, secrets, mirror, token, "test").catch((e: unknown) => e))).toBe(
      "READ_ONLY_COMPANY",
    );
    expect(code(await saveMercuryToken(db, secrets, demo, token, "test").catch((e: unknown) => e))).toBe(
      "NOT_A_WORKING_COMPANY",
    );
    expect(await secrets.get(mercuryTokenAccount(mirror))).toBeNull();
    expect(await secrets.get(mercuryTokenAccount(demo))).toBeNull();
  });

  it("a secret store failure saves nothing in the table", async () => {
    const { id } = await createCompany(db, { name: "Fresh", booksStartDate: "2026-01-01" });
    const failing: SecretStore = {
      get: async () => null,
      set: async () => {
        throw new Error("keychain locked");
      },
      delete: async () => {},
    };
    await expect(saveMercuryToken(db, failing, id, "secret-token:TEST-abcdef123456", "test")).rejects.toThrow();
    expect(await db.select().from(mercuryConnections).where(eq(mercuryConnections.companyId, id))).toEqual([]);
    expect(await audits(id, "mercury.token_set")).toEqual([]);
  });

  it("remove deletes the secret and clears last 4, keeping the sync start", async () => {
    await saveMercuryToken(db, secrets, working, "secret-token:TEST-abcdef123456", "test");
    await removeMercuryToken(db, secrets, working, "test");
    expect(await secrets.get(mercuryTokenAccount(working))).toBeNull();
    const c = await getMercuryConnection(db, working);
    expect(c).toMatchObject({ connected: false, tokenLast4: null, status: "notConnected", syncStart: "2026-03-02" });
    expect((await audits(working, "mercury.token_removed")).at(-1)?.before).toEqual({ last4: "3456" });
  });
});

describe("import from env file", () => {
  it("reads only MERCURY_API_TOKEN from a file with other keys, quotes stripped", async () => {
    const path = join(dir, "token-fixture.env");
    await writeFile(
      path,
      [
        "# a comment",
        "OTHER_SECRET=do-not-read-this-value-0000",
        'MERCURY_API_TOKEN="secret-token:TEST-fromenv9876"',
        "MERCURY_API_TOKEN_OLD=secret-token:TEST-wrong-1111",
      ].join("\n"),
    );
    const { last4 } = await importTokenFromEnvFile(db, secrets, working, path, "test");
    expect(last4).toBe("9876");
    expect(await secrets.get(mercuryTokenAccount(working))).toBe("secret-token:TEST-fromenv9876");
    expect((await audits(working, "mercury.token_set")).at(-1)?.after).toEqual({ last4: "9876", source: "envFile" });
    expect((await getMercuryConnection(db, working, { envFilePath: path })).envFileExists).toBe(true);
  });

  it("a missing key is ENV_TOKEN_NOT_FOUND", async () => {
    const path = join(dir, "no-token.env");
    await writeFile(path, "OTHER=value-value-value\n");
    expect(code(await importTokenFromEnvFile(db, secrets, working, path, "test").catch((e: unknown) => e))).toBe(
      "ENV_TOKEN_NOT_FOUND",
    );
  });

  it("a missing file is ENV_TOKEN_NOT_FOUND, and the connection says the file is absent", async () => {
    const path = join(dir, "absent.env");
    expect(code(await importTokenFromEnvFile(db, secrets, working, path, "test").catch((e: unknown) => e))).toBe(
      "ENV_TOKEN_NOT_FOUND",
    );
    expect((await getMercuryConnection(db, working, { envFilePath: path })).envFileExists).toBe(false);
  });

  it("the mirror is READ_ONLY_COMPANY", async () => {
    const path = join(dir, "token-fixture.env");
    expect(code(await importTokenFromEnvFile(db, secrets, mirror, path, "test").catch((e: unknown) => e))).toBe(
      "READ_ONLY_COMPANY",
    );
  });
});
