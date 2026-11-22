import { describe, expect, test, vi } from "vitest";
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
});
