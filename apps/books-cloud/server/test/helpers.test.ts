import { serve } from "@maslow/books-local/server/test/helpers.ts";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { send } from "./helpers.ts";

const app = express();
app.get("/csv", (_req, res) => void res.type("text/csv").send("1,2"));
app.get("/json", (_req, res) => void res.json({ a: 1 }));
app.get("/empty", (_req, res) => void res.status(204).end());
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

  it("rejects when the JSON is broken or the answer is cut off", { timeout: 5_000 }, async () => {
    await expect(send(served.base, "GET", "/broken")).rejects.toThrow(SyntaxError);
    await expect(send(served.base, "GET", "/cut")).rejects.toThrow(/aborted/);
  });
});
