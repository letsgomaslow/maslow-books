import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type Harness, startHarness } from "./helpers.ts";

const DATA_DIR = "/tmp/books-test/data/books.db";
const revealed: string[] = [];
let h: Harness;
beforeAll(async () => {
  // A fake runner: these tests never run `open`.
  h = await startHarness({
    dataDir: DATA_DIR,
    reveal: async (path) => {
      revealed.push(path);
    },
  });
});
afterAll(async () => {
  await h.close();
});

describe("GET /api/data-location", () => {
  it("returns the books folder and the receipts folder as absolute paths", async () => {
    const r = await call(h, "GET", "/api/data-location");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ booksFile: resolve(DATA_DIR), receiptsFolder: resolve(h.filesDir) });
  });
});

describe("POST /api/data-location/reveal", () => {
  it("reveals the books file with the server's own path, once", async () => {
    revealed.length = 0;
    const r = await call(h, "POST", "/api/data-location/reveal", { which: "booksFile" });
    expect(r.status).toBe(204);
    expect(revealed).toEqual([resolve(DATA_DIR)]);
  });

  it("reveals the receipts folder", async () => {
    revealed.length = 0;
    const r = await call(h, "POST", "/api/data-location/reveal", { which: "receiptsFolder" });
    expect(r.status).toBe(204);
    expect(revealed).toEqual([resolve(h.filesDir)]);
  });

  it("refuses anything but the two names, and runs nothing", async () => {
    revealed.length = 0;
    for (const which of ["../x", "/etc", "", 7, null, undefined]) {
      expect((await call(h, "POST", "/api/data-location/reveal", { which })).status).toBe(400);
    }
    expect((await call(h, "POST", "/api/data-location/reveal", { path: "/etc" })).status).toBe(400);
    expect((await call(h, "POST", "/api/data-location/reveal", {})).status).toBe(400);
    expect(revealed).toEqual([]);
  });
});
