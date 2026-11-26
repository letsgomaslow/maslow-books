import {
  confirmMapping,
  createFileStore,
  createMemorySecretStore,
  createMercuryClient,
  listSourceAccounts,
  refreshMercuryAccounts,
  saveMercuryToken,
  schema,
  syncMercury,
} from "@maslow/books-core";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CARD,
  CHECKING,
  type MercuryWorld,
  sent,
  serveWorld,
  TOKEN,
} from "../../../../packages/books-core/test/support/mercury-sync-fixture.ts";
import {
  answer,
  type MercuryMock,
  startMercuryMock,
} from "../../../../packages/books-core/test/support/mock-server.ts";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

const secrets = createMemorySecretStore();
let mock: MercuryMock;
let h: Harness;
let world: MercuryWorld;

beforeAll(async () => {
  mock = await startMercuryMock();
});
afterAll(async () => {
  await mock.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
/** The scene's date (m-2 is Mar 4), well before Mercury Books ends: the tests read the same on any real date. */
const TODAY = "2026-03-10";

async function booksLedger(code: string): Promise<string> {
  const res = await h.db.execute<{ ext: string }>(
    sql`select ext_books_id as ext from ledgers where company_id = ${h.workingId} and sort_code = ${code}`,
  );
  return res.rows[0]?.ext ?? "";
}

/** Mercury Books put Figma (m-2, -40.50) on Software; the sync leaves it uncategorized. */
async function serveBooks() {
  const entry = {
    id: "books-m-2",
    datetime: "2026-03-04T12:00:00Z",
    reviewStatus: "unreviewed",
    autocatResult: { method: "llmClassifier", confidence: 0.82 },
    lineEntries: [
      {
        id: "b",
        amount: 40.5,
        debitCredit: "credit",
        ledgerId: await booksLedger("1101"),
        transactionId: "tx",
        transaction: { id: "tx", externalMetadataId: "m-2" },
      },
      { id: "c", amount: 40.5, debitCredit: "debit", ledgerId: await booksLedger("54020"), transactionId: null },
    ],
  };
  mock.on("GET", "/books/journal-entries", { journalEntries: [entry], nextPageToken: null });
}

beforeEach(async () => {
  mock.reset();
  world = {
    txns: [sent("m-2", CHECKING, "2026-03-04", -40.5, { counterpartyName: "Figma" })],
    statements: {},
    ignoreAccountFilter: false,
    ignoreDates: false,
  };
  serveWorld(mock, world);
  h = await startHarness({ secrets, mercury: { baseUrl: mock.baseUrl } });
  const client = createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, maxRetries: 0 });
  await saveMercuryToken(h.db, secrets, h.workingId, TOKEN, "test");
  await refreshMercuryAccounts(h.db, client, h.workingId);
  const accounts = await listSourceAccounts(h.db, h.workingId);
  const id = (name: string) => accounts.find((a) => a.name === name)?.id ?? "";
  await confirmMapping(h.db, h.workingId, CHECKING, { sourceAccountId: id("Mercury Checking") }, "test");
  await confirmMapping(h.db, h.workingId, CARD, { sourceAccountId: id("Mercury Credit") }, "test");
  await h.db
    .update(schema.mercuryAccounts)
    .set({ cardSign: "asIs", cardSignEvidence: [{ method: "overlap", matches: 4, agreeing: 4, detail: "test" }] })
    .where(eq(schema.mercuryAccounts.companyId, h.workingId));
  await serveBooks();
  await syncMercury(h.db, { client, store: createFileStore(h.filesDir, h.db) }, h.workingId, { today: TODAY });
});

afterEach(async () => {
  await h.close();
});

type Report = {
  compared: number;
  agree: number;
  agreementPct: number | null;
  rows: { entryId: string; agree: boolean; decision: string | null; amountCents: string }[];
};

describe("Mercury comparison routes", () => {
  it("GET /mercury/comparison: the report, cents as strings; the connection says there is one", async () => {
    const r = await call<Report>(h, "GET", w("/mercury/comparison?filter=disagree"));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ compared: 1, agree: 0, agreementPct: 0 });
    expect(r.body.rows[0]).toMatchObject({ agree: false, decision: null, amountCents: "-4050" });
    const c = await call<{ hasComparison: boolean }>(h, "GET", w("/mercury/connection"));
    expect(c.body.hasComparison).toBe(true);
  });

  it("use-mercury and keep-ours record the owner's decision", async () => {
    const r = await call<Report>(h, "GET", w("/mercury/comparison"));
    const entryId = r.body.rows[0]?.entryId ?? "";
    const keep = await call<{ entryId: string; decision: string }>(
      h,
      "POST",
      w(`/mercury/comparison/${entryId}/keep-ours`),
    );
    expect(keep).toEqual({ status: 200, body: { entryId, decision: "keepOurs" } });
    const use = await call(h, "POST", w(`/mercury/comparison/${entryId}/use-mercury`));
    expect(use.status).toBe(200);
    const after = await call<Report>(h, "GET", w("/mercury/comparison"));
    expect(after.body.rows[0]).toMatchObject({ agree: true, decision: "useMercury" });
  });

  it("POST /mercury/books-pull pulls on demand; a 404 before Dec 31 only pauses", async () => {
    const window = { from: "2026-02-16", to: TODAY };
    const ok = await call<{ fetched: number; stopped: string | null }>(h, "POST", w("/mercury/books-pull"), window);
    expect(ok.body).toEqual({ fetched: 1, stopped: null });
    mock.on("GET", "/books/journal-entries", answer(404));
    const ended = await call<{ stopped: string }>(h, "POST", w("/mercury/books-pull"), window);
    expect(ended.body.stopped).toBe("notFound");
  });

  it("bad filters are refused; the mirror is read-only", async () => {
    expect((await call(h, "GET", w("/mercury/comparison?filter=nope"))).status).toBe(400);
    const r = await call<ErrorBody>(h, "POST", `/api/companies/${h.mirrorId}/mercury/comparison/x/keep-ours`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });
});
