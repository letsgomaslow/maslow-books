// `createApp` gained options for the hosted app. Given none, it is the local app as it was.
import { type BooksDb, closeDatabase, type FileStore, openDatabase } from "@maslow/books-core";
import { createApp, mercurySyncDeps } from "@maslow/books-local/server/app.ts";
import { serve } from "@maslow/books-local/server/test/helpers.ts";
import { ROUTE_RULES, walkRoutes } from "@maslow/books-local/server/test/route-rules.ts";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHostedApp } from "../hosted-app.ts";
import { noFiles } from "../no-files.ts";
import { fakeIdentity, fakeInviter, ORIGIN, send } from "./helpers.ts";

let db: BooksDb;
beforeAll(async () => {
  db = await openDatabase();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await closeDatabase(db);
});

describe("createApp with no options", () => {
  it("has exactly the 156 local routes", () => {
    const keys = walkRoutes(createApp(db)).map((r) => r.key);
    expect(keys.sort()).toEqual(Object.keys(ROUTE_RULES).sort());
    expect(keys).toHaveLength(156);
  });

  it("answers its own machine without a login, and refuses any other host", async () => {
    const served = await serve(createApp(db));
    const get = (headers: Record<string, string | undefined>) =>
      send(served.base, "GET", "/api/companies", { headers });
    expect(await get({ origin: undefined })).toEqual({ status: 200, body: [] });
    const refused = await get({ origin: undefined, host: "books.example.com" });
    expect(refused).toMatchObject({ status: 403, body: { error: { code: "FORBIDDEN_HOST" } } });
    expect(await get({})).toMatchObject({ status: 403, body: { error: { code: "FORBIDDEN_ORIGIN" } } });
    await served.close();
  });

  it("logs an unknown error as it is, and its answer has no request id", async () => {
    const error = new Error("as before");
    const broken = {
      select: () => {
        throw error;
      },
    } as unknown as BooksDb;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const served = await serve(createApp(broken));
    const r = await send(served.base, "GET", "/api/companies", { headers: { origin: undefined } });
    const body = { error: { code: "INTERNAL_ERROR", message: "Internal server error" } };
    expect(r).toEqual({ status: 500, body });
    expect(log.mock.calls).toEqual([[error]]);
    log.mockRestore();
    await served.close();
  });
});

describe("the disk store", () => {
  // The disk store refuses a folder inside the repository as soon as it is built.
  const inRepo = import.meta.dirname;
  const store: FileStore = noFiles;

  it("is never built when a store is given", () => {
    expect(() => createApp(db, { filesDir: inRepo })).toThrow(/git-tracked/);
    expect(() => createApp(db, { filesDir: inRepo, store })).not.toThrow();
    expect(() => mercurySyncDeps(db, { filesDir: inRepo })).toThrow(/git-tracked/);
    expect(mercurySyncDeps(db, { filesDir: inRepo, store }).store).toBe(store);
  });

  it("is never built by the hosted app, which refuses every file until it has a store", async () => {
    vi.stubEnv("BOOKS_FILES_DIR", inRepo);
    expect(() => createApp(db)).toThrow(/git-tracked/);
    const hosted = { origins: [ORIGIN], identity: fakeIdentity(new Map()).identity, inviter: fakeInviter() };
    const mercury = { baseUrl: "http://127.0.0.1:1" };
    const groups = new Set(["core", "files", "mercury"] as const);
    expect(() => createHostedApp(db, hosted)).not.toThrow();
    expect(() => createHostedApp(db, { ...hosted, groups, mercury })).not.toThrow();
    const refused = { status: 503, code: "FILES_NOT_AVAILABLE" };
    await expect(store.put("c", new Uint8Array(), { fileName: "a", mediaType: "b" })).rejects.toMatchObject(refused);
    await expect(store.read("c", "f")).rejects.toMatchObject(refused);
    await expect(store.pathFor("c", "f")).rejects.toMatchObject(refused);
  });
});
