import { describe, expect, it, test, vi } from "vitest";
import { ApiError, createBooksClient } from "../src/index";

const respond = (body: string, status: number, type = "application/json") =>
  vi.fn(async () => new Response(body, { status, headers: { "content-type": type } }));

describe("books API client", () => {
  test("maps the server's error envelope to ApiError", async () => {
    const body = JSON.stringify({ error: { code: "CLOSED_PERIOD", message: "Entry is in a closed period" } });
    const client = createBooksClient({ baseUrl: "/api", fetch: respond(body, 409) as unknown as typeof fetch });
    const err = await client.companies().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 409, code: "CLOSED_PERIOD", message: "Entry is in a closed period" });
  });

  test("a non-JSON failure (API down behind the proxy) still becomes an ApiError", async () => {
    const client = createBooksClient({
      baseUrl: "/api",
      fetch: respond("Bad Gateway", 502, "text/plain") as unknown as typeof fetch,
    });
    await expect(client.companies()).rejects.toMatchObject({ status: 502, code: "HTTP_502" });
  });

  it("turns a network failure into UNREACHABLE", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const client = createBooksClient({ baseUrl: "/api", fetch: down as unknown as typeof fetch });
    const err = await client.companies().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 0, code: "UNREACHABLE" });
  });

  it("lets an AbortError reject as itself", async () => {
    const aborted = vi.fn(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    const client = createBooksClient({ baseUrl: "/api", fetch: aborted as unknown as typeof fetch });
    const err = await client.companies().catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ name: "AbortError" });
  });

  test("builds query strings, skipping empty values and joining lists", async () => {
    const fetchMock = respond(JSON.stringify({ rows: [], total: 0 }), 200);
    const client = createBooksClient({ baseUrl: "/api", fetch: fetchMock as unknown as typeof fetch });
    await client.transactions("c1", {
      tab: "bank",
      badges: ["auto", "rule"],
      search: "",
      from: "2026-01-01",
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/companies/c1/transactions?tab=bank&badges=auto%2Crule&from=2026-01-01",
      expect.objectContaining({ method: "GET" }),
    );
  });

  test("passes a query's AbortSignal through to fetch", async () => {
    const fetchMock = respond(JSON.stringify({ rows: [], total: 0 }), 200);
    const client = createBooksClient({ baseUrl: "/api", fetch: fetchMock as unknown as typeof fetch });
    const controller = new AbortController();
    await client.transactions("c1", {}, controller.signal);
    await client.entry("c1", "e1", controller.signal);
    for (const [, init] of fetchMock.mock.calls as unknown as [string, RequestInit][]) {
      expect(init.signal).toBe(controller.signal);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
