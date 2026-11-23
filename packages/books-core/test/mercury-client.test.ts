import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMercuryClient, MercuryApiError, mercuryBaseUrlFromEnv } from "../src/index.ts";
import { answer, type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
let mock: MercuryMock;
beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});
beforeEach(() => mock.reset());

const client = (over: { maxRetries?: number } = {}) =>
  createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, baseDelayMs: 1, ...over });

describe("Mercury client", () => {
  it.each([
    ["https://api.mercury.com.evil.example/api/v1"],
    ["http://api.mercury.com/api/v1"],
    ["https://example.com/api/v1"],
    ["http://10.0.0.5:8080/api/v1"],
  ])("refuses non-allowlisted base URL %s", (baseUrl) => {
    expect(() => createMercuryClient({ baseUrl, token: TOKEN })).toThrow(/Refusing/);
  });

  it("accepts the real API and a localhost mock", () => {
    expect(() => createMercuryClient({ baseUrl: "https://api.mercury.com/api/v1", token: TOKEN })).not.toThrow();
    expect(() => createMercuryClient({ baseUrl: "http://localhost:4010/api/v1", token: TOKEN })).not.toThrow();
  });

  it("the base URL comes from BOOKS_MERCURY_BASE_URL, defaulting to the real API", () => {
    expect(mercuryBaseUrlFromEnv({})).toBe("https://api.mercury.com/api/v1");
    expect(mercuryBaseUrlFromEnv({ BOOKS_MERCURY_BASE_URL: mock.baseUrl })).toBe(mock.baseUrl);
  });

  it("sends GET only with the bearer header", async () => {
    mock.on("GET", "/organization", { organization: { id: "org-1" } });
    const body = await client().get<{ organization: { id: string } }>("/organization", { limit: 1, skip: undefined });
    expect(body.organization.id).toBe("org-1");
    expect(mock.requests).toHaveLength(1);
    expect(mock.requests[0]?.method).toBe("GET");
    expect(mock.requests[0]?.authorization).toBe(`Bearer ${TOKEN}`);
    expect(mock.requests[0]?.query.get("limit")).toBe("1");
    expect(mock.requests[0]?.query.has("skip")).toBe(false);
    expect(Object.keys(client()).sort()).toEqual(["get", "getAllBooks", "getAllCursor", "requestCount", "scrub"]);
    const bare = TOKEN.replace(/^secret-token:/, "");
    expect(client().scrub?.(`a ${TOKEN} b ${bare}`)).toBe("a [token] b [token]");
  });

  it("retries 429 with Retry-After then succeeds", async () => {
    let calls = 0;
    mock.on("GET", "/accounts", () => {
      calls++;
      return calls < 3 ? { status: 429, headers: { "retry-after": "0" }, body: {} } : { body: { accounts: [] } };
    });
    expect(await client().get("/accounts")).toEqual({ accounts: [] });
    expect(calls).toBe(3);
  });

  it("retries a 5xx, and gives up as SERVER after max retries", async () => {
    mock.on("GET", "/accounts", answer(503, { message: "busy" }));
    const err = await client({ maxRetries: 2 })
      .get("/accounts")
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MercuryApiError);
    expect(err).toMatchObject({ status: 503, code: "SERVER", path: "/accounts" });
    expect(mock.requests).toHaveLength(3);
  });

  it("follows cursor pages via start_after with limit 1000", async () => {
    mock.on("GET", "/transactions", (req) => {
      const after = req.query.get("start_after");
      if (after === null) return { body: { transactions: [{ id: "t1" }, { id: "t2" }], page: { nextPage: "t2" } } };
      if (after === "t2") return { body: { transactions: [{ id: "t3" }], page: { nextPage: null } } };
      return { status: 400 };
    });
    const items = await client().getAllCursor<{ id: string }>("/transactions", { "accountId[]": "a1" }, "transactions");
    expect(items.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);
    expect(mock.requests.every((r) => r.query.get("limit") === "1000" && r.query.get("accountId[]") === "a1")).toBe(
      true,
    );
  });

  it("follows Books pageToken pages", async () => {
    mock.on("GET", "/books/ledgers", (req) =>
      req.query.get("pageToken") === "p2"
        ? { body: { ledgers: [{ id: "l2" }], nextPageToken: null } }
        : { body: { ledgers: [{ id: "l1" }], nextPageToken: "p2" } },
    );
    const items = await client().getAllBooks<{ id: string }>("/books/ledgers", {}, "ledgers");
    expect(items.map((l) => l.id)).toEqual(["l1", "l2"]);
  });

  it("401 maps to UNAUTHORIZED and the message has no token", async () => {
    mock.on("GET", "/organization", answer(401, { errors: { message: `bad token ${TOKEN}` } }));
    const err = await client()
      .get("/organization")
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 401, code: "UNAUTHORIZED", path: "/organization" });
    expect((err as Error).message).not.toContain("abcdef123456");
    expect((err as Error).message).not.toContain("TEST-abcdef");
  });

  it("403 is FORBIDDEN and 404 is NOT_FOUND, so a caller can tell them apart", async () => {
    mock.on("GET", "/a", answer(403));
    mock.on("GET", "/b", answer(404));
    expect(
      await client()
        .get("/a")
        .catch((e: unknown) => (e as MercuryApiError).code),
    ).toBe("FORBIDDEN");
    expect(
      await client()
        .get("/b")
        .catch((e: unknown) => (e as MercuryApiError).code),
    ).toBe("NOT_FOUND");
  });

  it("a long error body is left out of the message", async () => {
    mock.on("GET", "/c", answer(400, { detail: "x".repeat(500) }));
    const err = (await client()
      .get("/c")
      .catch((e: unknown) => e)) as MercuryApiError;
    expect(err.code).toBe("BAD_REQUEST");
    expect(err.message).not.toContain("xxxxxxxxxx");
  });

  it("a 200 that is not JSON is SERVER, not a parse error", async () => {
    mock.on("GET", "/d", () => ({ status: 200 }));
    const err = (await client()
      .get("/d")
      .catch((e: unknown) => e)) as MercuryApiError;
    expect(err).toBeInstanceOf(MercuryApiError);
    expect(err.code).toBe("SERVER");
  });

  it("an unreachable server is NETWORK after retries", async () => {
    const dead = createMercuryClient({
      baseUrl: "http://127.0.0.1:9/api/v1",
      token: TOKEN,
      maxRetries: 1,
      baseDelayMs: 1,
    });
    const err = (await dead.get("/organization").catch((e: unknown) => e)) as MercuryApiError;
    expect(err).toBeInstanceOf(MercuryApiError);
    expect(err).toMatchObject({ code: "NETWORK", status: null });
  });
});
