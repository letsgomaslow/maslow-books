import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

/** A raw request, so `Host` and `Origin` can be set (fetch forbids or rewrites them). */
function raw(headers: Record<string, string>, path = "/api/companies"): Promise<{ status: number; body: string }> {
  const url = new URL(h.base);
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path, headers }, (res) => {
      let body = "";
      res.on("data", (d: Buffer) => {
        body += d.toString();
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("DNS-rebinding guard", () => {
  it("rejects a foreign Host with 403 FORBIDDEN_HOST", async () => {
    const r = await raw({ Host: "evil.example:5180" });
    expect(r.status).toBe(403);
    expect(JSON.parse(r.body).error.code).toBe("FORBIDDEN_HOST");
  });

  it("rejects a foreign Origin with 403 FORBIDDEN_ORIGIN", async () => {
    const r = await raw({ Origin: "http://evil.example" });
    expect(r.status).toBe(403);
    expect(JSON.parse(r.body).error.code).toBe("FORBIDDEN_ORIGIN");
  });

  it("guards every path, including unknown ones and the SPA fallback", async () => {
    expect((await raw({ Host: "evil.example" }, "/")).status).toBe(403);
    expect((await raw({ Host: "evil.example" }, "/api/nothing")).status).toBe(403);
  });

  it("allows loopback hosts on any port and loopback origins", async () => {
    for (const host of ["localhost:5173", "127.0.0.1:5180", "[::1]:5180", "localhost"]) {
      expect((await raw({ Host: host })).status).toBe(200);
    }
    expect((await raw({ Origin: "http://localhost:5173" })).status).toBe(200);
    expect((await raw({ Origin: "http://127.0.0.1:5180" })).status).toBe(200);
  });

  it("rejects a lookalike hostname and an opaque origin", async () => {
    expect((await raw({ Host: "localhost.evil.example" })).status).toBe(403);
    expect((await raw({ Origin: "null" })).status).toBe(403);
  });

  it("passes ordinary requests", async () => {
    const res = await fetch(`${h.base}/api/companies`);
    expect(res.status).toBe(200);
  });
});
