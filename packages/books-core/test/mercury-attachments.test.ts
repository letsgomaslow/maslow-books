import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { bankTransactions } from "../src/db/schema.ts";
import {
  createMercuryClient,
  createSourceAccount,
  type MercuryClient,
  mercuryAttachments,
  NotFoundError,
  postEntry,
} from "../src/index.ts";
import { newTestDb, seedBasicCompany } from "./helpers.ts";
import { answer, type MercuryMock, startMercuryMock } from "./support/mock-server.ts";

const TOKEN = "secret-token:TEST-abcdef123456";
/** A time-limited file link with a query string no error text may ever hold. */
const SIGNED_URL = "https://files.mercury.example/receipt.pdf?X-Amz-Signature=t17-DISTINCT-sig";

let db: BooksDb;
let mock: MercuryMock;
let client: MercuryClient;
let companyId: string;
let account: { id: string; ledgerId: string };
let expense: string;

beforeAll(async () => {
  db = await newTestDb();
  mock = await startMercuryMock();
  const books = await seedBasicCompany(db);
  companyId = books.companyId;
  expense = books.expense;
  const a = await createSourceAccount(db, companyId, { name: "Checking", kind: "checking" }, "test");
  if (!a.ledgerId) throw new Error("no ledger");
  account = { id: a.id, ledgerId: a.ledgerId };
});
afterAll(async () => {
  await mock.close();
});
beforeEach(() => {
  mock.reset();
  client = createMercuryClient({ baseUrl: mock.baseUrl, token: TOKEN, maxRetries: 0 });
});

/** An entry with one bank line per Mercury id (null: a bank row from a CSV, with no Mercury id); returns its id and rows. */
async function bankEntry(mercuryIds: (string | null)[]): Promise<{ entryId: string; rows: string[] }> {
  const rows: string[] = [];
  for (const ext of mercuryIds) {
    const id = crypto.randomUUID();
    await db.insert(bankTransactions).values({
      id,
      companyId,
      sourceAccountId: account.id,
      extBankId: ext,
      amountCents: -1000n,
      postedAt: new Date("2026-03-04T12:00:00Z"),
      description: "Payment",
    });
    rows.push(id);
  }
  const bankLines = rows.map((id) => ({ ledgerId: account.ledgerId, amountCents: -1000n, bankTransactionId: id }));
  const total = BigInt(rows.length) * 1000n;
  const lines = [...bankLines, { ledgerId: expense, amountCents: total }];
  const entry = { date: "2026-03-04", description: "Payment", creationSource: "transaction" as const, lines };
  const { id: entryId } = await postEntry(db, companyId, entry, "test");
  return { entryId, rows };
}

const attachment = (fileName: string, attachmentType: string, url = `https://files.mercury.example/${fileName}`) => ({
  fileName,
  url,
  attachmentType,
});

describe("mercuryAttachments", () => {
  it("an entry's Mercury attachments are listed with their kinds", async () => {
    const ids = [`m-${crypto.randomUUID()}`, `m-${crypto.randomUUID()}`];
    const { entryId, rows } = await bankEntry(ids);
    const [first = "", second = ""] = rows;
    mock.on("GET", "/transaction/:id", (req) => {
      const attachments =
        req.path === `/transaction/${ids[0]}`
          ? [attachment("receipt.pdf", "receipt", SIGNED_URL), attachment("check.png", "checkImage")]
          : [attachment("invoice.pdf", "somethingNew"), attachment("bad.html", "receipt", "javascript:alert(1)")];
      return { body: { id: req.path.split("/")[2], attachments } };
    });
    const result = await mercuryAttachments(db, client, companyId, entryId);
    expect(result).toEqual({
      status: "ok",
      items: [
        { bankTransactionId: first, fileName: "receipt.pdf", kind: "receipt", url: SIGNED_URL },
        {
          bankTransactionId: first,
          fileName: "check.png",
          kind: "checkImage",
          url: "https://files.mercury.example/check.png",
        },
        {
          bankTransactionId: second,
          fileName: "invoice.pdf",
          kind: "other",
          url: "https://files.mercury.example/invoice.pdf",
        },
      ],
    });
    // One call per id, in line order, with the token.
    expect(mock.requests.map((r) => r.path)).toEqual(ids.map((id) => `/transaction/${id}`));
    expect(mock.requests.every((r) => r.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(client.requestCount()).toBe(2);
  });

  it("an entry without a Mercury id is notMercury and calls nothing", async () => {
    const csvRow = await bankEntry([null]);
    expect(await mercuryAttachments(db, client, companyId, csvRow.entryId)).toEqual({ status: "notMercury" });
    const { id: entryId } = await postEntry(
      db,
      companyId,
      {
        date: "2026-03-04",
        description: "Journal entry",
        creationSource: "manual",
        lines: [
          { ledgerId: expense, amountCents: 500n },
          { ledgerId: account.ledgerId, amountCents: -500n },
        ],
      },
      "test",
    );
    expect(await mercuryAttachments(db, client, companyId, entryId)).toEqual({ status: "notMercury" });
    expect(await mercuryAttachments(db, null, companyId, entryId)).toEqual({ status: "notMercury" });
    expect(client.requestCount()).toBe(0);
    expect(mock.requests).toHaveLength(0);
  });

  it("no connection is notConnected", async () => {
    const { entryId } = await bankEntry([`m-${crypto.randomUUID()}`]);
    expect(await mercuryAttachments(db, null, companyId, entryId)).toEqual({ status: "notConnected" });
    expect(mock.requests).toHaveLength(0);
  });

  it("a 404 is an empty list", async () => {
    const { entryId } = await bankEntry([`m-${crypto.randomUUID()}`]);
    // No route: the mock answers 404, as Mercury does for a transaction it no longer has.
    expect(await mercuryAttachments(db, client, companyId, entryId)).toEqual({ status: "ok", items: [] });
    expect(mock.requests).toHaveLength(1);
  });

  it("a Mercury error message never contains the attachment url", async () => {
    const { entryId } = await bankEntry([`m-${crypto.randomUUID()}`, `m-${crypto.randomUUID()}`]);
    let calls = 0;
    mock.on("GET", "/transaction/:id", () => {
      calls++;
      if (calls === 1) return { body: { attachments: [attachment("receipt.pdf", "receipt", SIGNED_URL)] } };
      // A short error body echoing the link: the client would put it in its message.
      return { status: 403, body: { errors: { message: `no access to ${SIGNED_URL}` } } };
    });
    const error = await mercuryAttachments(db, client, companyId, entryId).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toMatchObject({ name: "MercuryApiError", code: "FORBIDDEN", status: 403 });
    const text = error instanceof Error ? `${error.name}: ${error.message}\n${error.stack ?? ""}` : String(error);
    expect(text).not.toContain("t17-DISTINCT");
    expect(JSON.stringify(error)).not.toContain("t17-DISTINCT");
  });

  it("other errors keep their code; an unknown entry, or another company's, is not found", async () => {
    const { entryId } = await bankEntry([`m-${crypto.randomUUID()}`]);
    mock.on("GET", "/transaction/:id", answer(401, { errors: { message: "bad token" } }));
    await expect(mercuryAttachments(db, client, companyId, entryId)).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const other = await seedBasicCompany(db, { name: "Other Co" });
    await expect(mercuryAttachments(db, client, other.companyId, entryId)).rejects.toBeInstanceOf(NotFoundError);
    await expect(mercuryAttachments(db, null, companyId, "no-such-entry")).rejects.toBeInstanceOf(NotFoundError);
  });
});
