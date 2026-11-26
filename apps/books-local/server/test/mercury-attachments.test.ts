import { createMemorySecretStore } from "@maslow/books-core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  answer,
  type MercuryMock,
  startMercuryMock,
} from "../../../../packages/books-core/test/support/mock-server.ts";
import { call, type Harness, journalEntryId, startHarness } from "./helpers.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
/** A time-limited file link with a query string no error or log may hold. */
const SIGNED_URL = "https://files.mercury.example/receipt.pdf?X-Amz-Signature=t17-DISTINCT-sig";

let h: Harness;
let mock: MercuryMock;
/** A working-books entry from the mini export whose bank line carries a Mercury id. */
let mercuryEntry: { entryId: string; mercuryId: string };

beforeAll(async () => {
  mock = await startMercuryMock();
  h = await startHarness({ secrets: createMemorySecretStore(), mercury: { baseUrl: mock.baseUrl } });
  const res = await h.db.execute<{ entry: string; ext: string }>(sql`
    select l.journal_entry_id as entry, b.ext_bank_id as ext
    from journal_lines l join bank_transactions b on b.id = l.bank_transaction_id
    where l.company_id = ${h.workingId} and b.ext_bank_id is not null
    order by b.ext_bank_id limit 1`);
  const row = res.rows[0];
  if (!row) throw new Error("the mini export has no Mercury bank line");
  mercuryEntry = { entryId: row.entry, mercuryId: row.ext };
});
afterAll(async () => {
  await h.close();
  await mock.close();
});
beforeEach(() => {
  mock.reset();
});

const path = (entryId: string) => `/api/companies/${h.workingId}/entries/${entryId}/mercury-attachments`;

/** A raw GET: `call` drops the response headers. */
async function get(entryId: string) {
  const res = await fetch(`${h.base}${path(entryId)}`);
  return { status: res.status, cacheControl: res.headers.get("cache-control"), text: await res.text() };
}

describe("GET /entries/:entryId/mercury-attachments", () => {
  it("is notConnected without a token, and calls nothing", async () => {
    expect(await call(h, "GET", path(mercuryEntry.entryId))).toEqual({ status: 200, body: { status: "notConnected" } });
    expect(mock.requests).toHaveLength(0);
  });

  it("is notMercury for an entry with no Mercury bank line", async () => {
    const opening = await journalEntryId(h.db, h.workingId, "E1 Opening balance");
    expect(await call(h, "GET", path(opening))).toEqual({ status: 200, body: { status: "notMercury" } });
    expect(mock.requests).toHaveLength(0);
  });

  it("the route sets Cache-Control no-store", async () => {
    await call(h, "PUT", `/api/companies/${h.workingId}/mercury/token`, { token: TOKEN });
    mock.on("GET", "/transaction/:id", {
      attachments: [{ fileName: "receipt.pdf", url: SIGNED_URL, attachmentType: "receipt" }],
    });
    const r = await get(mercuryEntry.entryId);
    expect(r.status).toBe(200);
    expect(r.cacheControl).toBe("no-store");
    expect(JSON.parse(r.text)).toEqual({
      status: "ok",
      items: [{ bankTransactionId: expect.any(String), fileName: "receipt.pdf", kind: "receipt", url: SIGNED_URL }],
    });
    expect(mock.requests.map((q) => q.path)).toEqual([`/transaction/${mercuryEntry.mercuryId}`]);
    // A refusal is no-store too, and its text is ours: never Mercury's body, which here echoes the link.
    mock.on("GET", "/transaction/:id", answer(403, { errors: { message: `no access to ${SIGNED_URL}` } }));
    const refused = await get(mercuryEntry.entryId);
    expect(refused.status).toBe(502);
    expect(refused.cacheControl).toBe("no-store");
    expect(JSON.parse(refused.text)).toMatchObject({ error: { code: "MERCURY_FORBIDDEN" } });
    expect(refused.text).not.toContain("t17-DISTINCT");
  });

  it("an unknown entry is 404", async () => {
    expect((await call(h, "GET", path("no-such-entry"))).status).toBe(404);
  });
});
