import { request } from "node:http";
import { inspect } from "node:util";
import {
  type BooksDb,
  bindInvites,
  closeDatabase,
  createCompany,
  inviteMember,
  listMembers,
  openDatabase,
  type Role,
  schema,
  withRole,
} from "@maslow/books-core";
import { type ErrorBody, type Reply, serve } from "@maslow/books-local/server/test/helpers.ts";
import type { RequestHandler } from "express";
import { vi } from "vitest";
import { createHostedApp, type HostedOptions } from "../hosted-app.ts";
import type { IdentitySource, Inviter, Profile } from "../identity.ts";

export type { ErrorBody, Reply };

export const ORIGIN = "https://books.example.com";

/** The people the fake sign-in service knows. `profile` reads them too, so a test changes it to change a person. */
export type People = Map<string, Profile>;

export const person = (userId: string, ...verifiedEmails: string[]): [string, Profile] => [
  userId,
  { verifiedEmails: verifiedEmails.length > 0 ? verifiedEmails : [emailOf(userId)], displayName: `Name of ${userId}` },
];

export const emailOf = (userId: string): string => `${userId}@example.com`;

/**
 * A sign-in service whose token is `test:<userId>`. Like Clerk it also takes the token from a cookie, so a test can show
 * that the guard never lets a cookie reach it.
 */
export function fakeIdentity(people: People) {
  const profile = vi.fn<IdentitySource["profile"]>(async (userId) => {
    const found = people.get(userId);
    if (!found) throw new Error(`no profile for ${userId}`);
    return found;
  });
  const tokenOf = (authorization?: string, cookie?: string) =>
    cookie?.replace("__session=", "") ?? authorization?.replace("Bearer ", "");
  const identity: IdentitySource = {
    middleware: [],
    resolve: (req) => {
      const userId = tokenOf(req.headers.authorization, req.headers.cookie)?.replace("test:", "") ?? "";
      return people.has(userId) ? { userId } : null;
    },
    profile,
  };
  return { identity, profile };
}

/** An inviter that records its calls; a test makes one fail with `mockRejectedValueOnce`. */
export function fakeInviter() {
  let sent = 0;
  return {
    send: vi.fn<Inviter["send"]>(async () => {
      sent += 1;
      return { invitationId: `inv_${sent}` };
    }),
    withdraw: vi.fn<Inviter["withdraw"]>(async () => {}),
    remove: vi.fn<Inviter["remove"]>(async () => {}),
  };
}

export interface Call {
  /** Signs in as this person. */
  as?: string;
  body?: unknown;
  /** Instead of the ones a browser on our own site sends; `undefined` leaves one out. */
  headers?: Record<string, string | undefined>;
}

const contentOf = (body: unknown): string | Uint8Array | undefined =>
  typeof body === "string" || body instanceof Uint8Array || body === undefined ? body : JSON.stringify(body);

/** The value when it is JSON, the bytes of a zip, else the text; null when there is none. */
function readBody(bytes: Buffer, contentType: string): unknown {
  if (bytes.length === 0) return null;
  if (contentType.startsWith("application/zip")) return bytes;
  return contentType.startsWith("application/json") ? JSON.parse(bytes.toString()) : bytes.toString();
}

/**
 * A raw request, as `fetch` won't set `Origin` or `Cookie`. A body given as a string or bytes goes out as it is. The
 * answer's is as `readBody` says.
 */
export function send<T>(base: string, method: string, path: string, c: Call = {}): Promise<Reply<T>> {
  const wanted = {
    origin: ORIGIN,
    authorization: c.as === undefined ? undefined : `Bearer test:${c.as}`,
    "content-type": c.body === undefined ? undefined : "application/json",
    ...c.headers,
  };
  const headers = Object.fromEntries(Object.entries(wanted).filter(([, v]) => v !== undefined));
  return new Promise((resolve, reject) => {
    const req = request(`${base}${path}`, { method, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (d: Buffer) => chunks.push(d));
      res.on("error", reject); // cut off half way
      res.on("end", () => {
        try {
          const body = readBody(Buffer.concat(chunks), res.headers["content-type"] ?? "") as T;
          resolve({ status: res.statusCode ?? 0, body });
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on("error", reject);
    req.end(contentOf(c.body));
  });
}

export interface Hosted {
  db: BooksDb;
  base: string;
  people: People;
  profile: ReturnType<typeof fakeIdentity>["profile"];
  inviter: ReturnType<typeof fakeInviter>;
  call<T = unknown>(method: string, path: string, c?: Call): Promise<Reply<T>>;
  close(): Promise<void>;
}

/** The hosted app over an empty in-memory database, on a random port, with the fake sign-in service and inviter. */
export async function startHosted(
  people: [string, Profile][],
  opts: Partial<Omit<HostedOptions, "identity" | "inviter">> = {},
  middleware: RequestHandler[] = [],
): Promise<Hosted> {
  const db = await openDatabase();
  const known: People = new Map(people);
  const { identity, profile } = fakeIdentity(known);
  const inviter = fakeInviter();
  const served = await serve(
    createHostedApp(db, { origins: [ORIGIN], identity: { ...identity, middleware }, inviter, ...opts }),
  );
  return {
    db,
    base: served.base,
    people: known,
    profile,
    inviter,
    call: (method, path, c) => send(served.base, method, path, c),
    close: async () => {
      await served.close();
      await closeDatabase(db);
    },
  };
}

/** A business owned by `userId`. */
export async function business(
  db: BooksDb,
  name: string,
  userId: string,
  opts: { kind?: "mirror"; isDemo?: true } = {},
): Promise<string> {
  const owner = { userId, email: emailOf(userId), displayName: null };
  const input = { name, booksStartDate: "2025-01-01", chart: "starter", owner, ...opts } as const;
  return (await createCompany(db, input, withRole(userId, "owner"))).id;
}

/** `userId` joins the business; returns their member id. */
export async function joins(db: BooksDb, companyId: string, userId: string, role: Role): Promise<string> {
  const { id } = await inviteMember(db, companyId, { email: emailOf(userId), role }, "test");
  await bindInvites(db, { userId, verifiedEmails: [emailOf(userId)], displayName: null });
  return id;
}

export async function memberIdOf(db: BooksDb, companyId: string, userId: string): Promise<string> {
  const found = (await listMembers(db, companyId)).find((m) => m.userId === userId);
  if (!found) throw new Error(`${userId} isn't a member`);
  return found.id;
}

/** The business's audit rows with this action, oldest first. */
export async function auditOf(db: BooksDb, companyId: string, action: string) {
  const rows = await db.select().from(schema.auditLog);
  return rows
    .filter((r) => r.companyId === companyId && r.action === action)
    .sort((x, y) => Number(x.id) - Number(y.id));
}

/** Silences the console and returns everything printed since, whichever method printed it. */
export function captureConsole(): () => string {
  const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
  const show = (value: unknown) => (typeof value === "string" ? value : inspect(value, { depth: Infinity }));
  return () => spies.flatMap((s) => s.mock.calls.flat().map(show)).join("\n");
}

export async function ledgerIdOf(db: BooksDb, companyId: string, sortCode: string): Promise<string> {
  const rows = await db.select().from(schema.ledgers);
  const found = rows.find((l) => l.companyId === companyId && l.sortCode === sortCode);
  if (!found) throw new Error(`no ledger ${sortCode}`);
  return found.id;
}
