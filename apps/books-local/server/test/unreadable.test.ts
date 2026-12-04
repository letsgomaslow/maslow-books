// Requests that Express, its body parser or its file server can't meet, as the running app answers them: always the same
// 400, and never logged. body-parser's `request.aborted` and `request.size.invalid` aren't here: the caller is gone by then.
import fs from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BooksDb, closeDatabase, openDatabase } from "@maslow/books-core";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { serve } from "./helpers.ts";

const PAGE = "<p>app</p>";

let db: BooksDb;
let staticDir: string;
let served: Awaited<ReturnType<typeof serve>>;
beforeAll(async () => {
  db = await openDatabase();
  staticDir = await mkdtemp(join(tmpdir(), "books-local-client-"));
  await writeFile(join(staticDir, "index.html"), PAGE);
  await mkdir(join(staticDir, "assets"));
  await writeFile(join(staticDir, "assets", "a.js"), "let a;");
  served = await serve(createApp(db, { staticDir, filesDir: join(staticDir, "files") }));
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await served.close();
  await closeDatabase(db);
  await rm(staticDir, { recursive: true, force: true });
});

const UNREADABLE = JSON.stringify({ error: { code: "VALIDATION_ERROR", message: "Request body could not be read" } });

/** A raw request, as `fetch` changes a path and headers. */
function raw(method: string, path: string, headers: Record<string, string> = {}, body?: string, base = served.base) {
  return new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const req = request(`${base}/`, { method, path, headers }, (res) => {
      let text = "";
      res.on("data", (d: Buffer) => {
        text += d.toString();
      });
      res.on("end", () => resolve({ status: res.statusCode, body: text }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

const json = { "content-type": "application/json" };

it.each([
  ["malformed JSON", json, '{"name": '],
  ["a body over 1 MB", json, JSON.stringify({ name: "x".repeat(1_100_000) })],
  ["an unknown charset", { "content-type": "application/json; charset=latin1" }, "{}"],
  ["an unknown encoding", { ...json, "content-encoding": "rot13" }, "{}"],
  ["a body that isn't gzip", { ...json, "content-encoding": "gzip" }, '{"name":"not gzip at all"}'],
  ["a body that isn't deflate", { ...json, "content-encoding": "deflate" }, '{"name":"not deflate at all"}'],
  ["a body that isn't brotli", { ...json, "content-encoding": "br" }, '{"name":"not brotli at all"}'],
  ["a body that isn't zstd", { ...json, "content-encoding": "zstd" }, '{"name":"not zstd at all"}'],
])("%s is 400, and isn't logged", async (_what, headers, body) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await raw("POST", "/api/companies", headers, body)).toEqual({ status: 400, body: UNREADABLE });
  expect(log).not.toHaveBeenCalled();
});

const RANGE = { range: "bytes=99999-" };
const MATCH = { "if-match": '"z"' };

it.each([
  ["GET", "/api/companies/%E0%A4%A/ledgers", {}],
  // A file that is there: `express.static` passes these on.
  ["GET", "/assets/a.js", RANGE],
  ["GET", "/", RANGE],
  ["GET", "/index.html", RANGE],
  ["GET", "/assets/a.js", MATCH],
  ["GET", "/", MATCH],
  ["GET", "/index.html", MATCH],
  ["GET", "/assets/a.js", { "if-unmodified-since": "Thu, 01 Jan 1970 00:00:00 GMT" }],
  ["HEAD", "/assets/a.js", MATCH],
  ["HEAD", "/assets/a.js", RANGE],
  // A page of the client's own: `res.sendFile` answers with index.html, or passes these on.
  ["GET", "/money", RANGE],
  ["GET", "/money", MATCH],
])("%s %s with %j is 400, and isn't logged", async (method, path, headers: Record<string, string>) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await raw(method, path, headers)).toEqual({ status: 400, body: method === "HEAD" ? "" : UNREADABLE });
  expect(log).not.toHaveBeenCalled();
});

/** Opening the next file fails, as it can when the file changed since it was found. */
function failToOpen(code: string): Error {
  const error = Object.assign(new Error(`${code}: can't open it`), { code, syscall: "open" });
  const open = fs.createReadStream;
  vi.spyOn(fs, "createReadStream").mockImplementationOnce((path, options) => open(path, options).destroy(error));
  return error;
}

it.each(["/assets/a.js", "/money"])("%s deleted while it is being sent is 400, and isn't logged", async (path) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  failToOpen("ENOENT");
  expect(await raw("GET", path)).toEqual({ status: 400, body: UNREADABLE });
  expect(log).not.toHaveBeenCalled();
});

it.each(["/assets/a.js", "/money"])("%s that can't be read is our failure: 500, and logged", async (path) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const error = failToOpen("EACCES");
  const body = JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "Internal server error" } });
  expect(await raw("GET", path)).toEqual({ status: 500, body });
  expect(log.mock.calls).toEqual([[error]]);
});

it.each(["/%00", "/%E0%A4%A", "/.hidden", "/..%2f..%2fetc", "/assets/none.js"])(
  "%s, which the file server refuses, is a page of the client's own",
  async (path) => {
    expect(await raw("GET", path)).toEqual({ status: 200, body: PAGE });
    expect((await raw("HEAD", path)).status).toBe(404);
  },
);

it("a client with no page to send is 400, and isn't logged; one whose page is a folder has no such page", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const bare = join(staticDir, "assets");
  const app = await serve(createApp(db, { staticDir: bare, filesDir: join(staticDir, "files") }));
  expect(await raw("GET", "/money", {}, undefined, app.base)).toEqual({ status: 400, body: UNREADABLE });
  await mkdir(join(bare, "index.html"));
  expect((await raw("GET", "/money", {}, undefined, app.base)).status).toBe(404);
  expect(log).not.toHaveBeenCalled();
  await app.close();
});

it("only the client's files are answered so: a service's 4xx in an API route is still a 500", async () => {
  const refused = Object.assign(new Error("a service refused"), { status: 404 });
  const broken = {
    select: () => {
      throw refused;
    },
  } as unknown as BooksDb;
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const app = await serve(createApp(broken, { staticDir, filesDir: join(staticDir, "files") }));
  expect((await raw("GET", "/api/companies", {}, undefined, app.base)).status).toBe(500);
  expect(log.mock.calls).toEqual([[refused]]);
  await app.close();
});
