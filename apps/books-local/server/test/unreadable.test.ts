// Requests that Express or its body parser can't read, as the running app answers them: always the same 400. The cases
// are every error of theirs that can reach the error handler.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type BooksDb, closeDatabase, openDatabase } from "@maslow/books-core";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import { serve } from "./helpers.ts";

let db: BooksDb;
let staticDir: string;
let served: Awaited<ReturnType<typeof serve>>;
beforeAll(async () => {
  db = await openDatabase();
  staticDir = await mkdtemp(join(tmpdir(), "books-local-client-"));
  await writeFile(join(staticDir, "index.html"), "<p>app</p>");
  served = await serve(createApp(db, { staticDir, filesDir: join(staticDir, "files") }));
});
afterAll(async () => {
  await served.close();
  await closeDatabase(db);
  await rm(staticDir, { recursive: true, force: true });
});

const UNREADABLE = JSON.stringify({ error: { code: "VALIDATION_ERROR", message: "Request body could not be read" } });

/** A raw request, as `fetch` changes a path and headers. */
function raw(method: string, path: string, headers: Record<string, string>, body?: string) {
  return new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const req = request(`${served.base}/`, { method, path, headers }, (res) => {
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
  log.mockRestore();
});

it.each([
  ["a malformed address", "/api/companies/%E0%A4%A/ledgers", {}],
  ["a range the client page doesn't have", "/money", { range: "bytes=99999-" }],
  ["a version of the client page it isn't", "/money", { "if-match": '"another"' }],
])("%s is 400, and isn't logged", async (_what, path, headers: Record<string, string>) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  expect(await raw("GET", path, headers)).toEqual({ status: 400, body: UNREADABLE });
  expect(log).not.toHaveBeenCalled();
  log.mockRestore();
});
