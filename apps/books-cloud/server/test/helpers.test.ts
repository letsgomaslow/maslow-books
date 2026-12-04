import { serve } from "@maslow/books-local/server/test/helpers.ts";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { send } from "./helpers.ts";

const app = express();
app.get("/csv", (_req, res) => void res.type("text/csv").send("1,2"));
app.get("/json", (_req, res) => void res.json({ a: 1 }));
app.get("/empty", (_req, res) => void res.status(204).end());
app.get("/zip", (_req, res) => void res.type("application/zip").send(Buffer.from([0x50, 0x4b, 0xff])));
app.post("/raw", express.raw({ type: "image/png" }), (req, res) => void res.json([...(req.body as Buffer)]));
app.get("/broken", (_req, res) => void res.type("application/json").send("{"));
app.get("/cut", (_req, res) => {
  res.set("content-length", "100").write("half");
  setTimeout(() => res.destroy(), 20);
});

let served: Awaited<ReturnType<typeof serve>>;
beforeAll(async () => {
  served = await serve(app);
});
afterAll(async () => {
  await served.close();
});

describe("send", () => {
  it("answers JSON as a value, anything else as text, and nothing as null", async () => {
    expect(await send(served.base, "GET", "/json")).toEqual({ status: 200, body: { a: 1 } });
    expect(await send(served.base, "GET", "/csv")).toEqual({ status: 200, body: "1,2" });
    expect(await send(served.base, "GET", "/empty")).toEqual({ status: 204, body: null });
  });

  it("answers a zip as its bytes, and sends bytes as they are", async () => {
    expect((await send(served.base, "GET", "/zip")).body).toEqual(Buffer.from([0x50, 0x4b, 0xff]));
    const sent = { body: Uint8Array.from([0, 255, 10]), headers: { "content-type": "image/png" } };
    expect((await send(served.base, "POST", "/raw", sent)).body).toEqual([0, 255, 10]);
  });

  it("rejects when the JSON is broken or the answer is cut off", { timeout: 5_000 }, async () => {
    await expect(send(served.base, "GET", "/broken")).rejects.toThrow(SyntaxError);
    await expect(send(served.base, "GET", "/cut")).rejects.toThrow(/aborted/);
  });
});
