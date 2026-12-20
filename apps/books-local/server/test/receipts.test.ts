import { createFakeAiProvider, listTransactions } from "@maslow/books-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { renderReceipt, type SynthReceipt } from "../../../../packages/books-core/src/synth/receipts.ts";
import { receiptJson } from "../../../../packages/books-core/src/synth/variants.ts";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

type ReceiptJson = {
  id: string;
  fileId: string;
  fileName: string;
  mediaType: string;
  status: string;
  duplicate?: boolean;
  merchant: string | null;
  date: string | null;
  totalCents: string | null;
  matchedEntry: { id: string; amountCents: string } | null;
  candidates: { entryId: string; score: number }[];
  extractionMessage: string | null;
};

let h: Harness;
let co: string;
let target: { entryId: string; date: string; description: string; amountCents: bigint };
let receipt: SynthReceipt;

/** Answers every receipt with `receipt` (set before each upload). */
const fake = createFakeAiProvider({ answers: (req) => (req.task === "receipt" ? receiptJson(receipt) : undefined) });

async function upload(bytes: Uint8Array, opts: { company?: string; type?: string; name?: string } = {}) {
  const res = await fetch(`${h.base}${opts.company ?? co}/receipts`, {
    method: "POST",
    headers: { "content-type": opts.type ?? "image/png", "x-file-name": encodeURIComponent(opts.name ?? "r.png") },
    body: new Blob([bytes as Uint8Array<ArrayBuffer>]),
  });
  return { status: res.status, body: (await res.json()) as ReceiptJson & ErrorBody };
}

const aiOn = () => call(h, "PUT", "/api/ai/settings", { enabled: ["fake"], defaultProvider: "fake" });

beforeAll(async () => {
  h = await startHarness({ ai: { providers: [fake] } });
  co = `/api/companies/${h.workingId}`;
  // A money-out transaction of the fixture to match: its description is the merchant, its date the receipt's.
  const { rows } = await listTransactions(h.db, h.workingId, {});
  const out = rows.find((r) => r.amountCents < 0n && r.description.length > 0);
  if (!out) throw new Error("no money-out transaction in the fixture");
  target = { entryId: out.entryId, date: out.date, description: out.description, amountCents: out.amountCents };
  receipt = {
    merchant: out.description,
    date: out.date,
    lineItems: [{ label: "Item", amountCents: -out.amountCents }],
    taxCents: 0n,
    totalCents: -out.amountCents,
  };
});
afterEach(async () => {
  await call(h, "PUT", "/api/ai/settings", { enabled: [], defaultProvider: null });
});
afterAll(async () => {
  await h.close();
});

describe("receipts routes", () => {
  it("GET /files/:id serves the PNG with image/png", async () => {
    const png = await renderReceipt({ ...receipt, merchant: "Served As Png" }, "png");
    const up = await upload(png);
    expect(up.status).toBe(201);
    const res = await fetch(`${h.base}${co}/files/${up.body.fileId}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);
  });

  it("no receipt provider: nothing is read, the receipt waits for the owner's figures", async () => {
    const up = await upload(await renderReceipt({ ...receipt, merchant: "No Provider" }, "png"));
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ status: "needsReview", totalCents: null, duplicate: false });
    expect(up.body.extractionMessage).toMatch(/No AI provider is on for receipts/);
    const inbox = await call<ReceiptJson[]>(h, "GET", `${co}/receipts?status=needsReview`);
    expect(inbox.body.map((r) => r.id)).toContain(up.body.id);
    const typed = await call<ReceiptJson>(h, "PUT", `${co}/receipts/${up.body.id}`, {
      merchant: "Typed In",
      date: target.date,
      totalCents: (-target.amountCents).toString(),
    });
    expect(typed.status).toBe(200);
    expect(typed.body).toMatchObject({ merchant: "Typed In", totalCents: (-target.amountCents).toString() });
    const bad = await call<ErrorBody>(h, "PUT", `${co}/receipts/${up.body.id}`, { totalCents: "0" });
    expect(bad).toMatchObject({ status: 422, body: { error: { code: "RECEIPT_INVALID" } } });
  });

  it("read with the provider, attach, detach, dismiss; the entry lists its attachment", async () => {
    await aiOn();
    const pdf = await renderReceipt(receipt, "pdf");
    const up = await upload(pdf, { type: "application/pdf", name: "lunch.pdf" });
    expect(up.status).toBe(201);
    expect(up.body.merchant).toBe(target.description);
    const again = await upload(pdf, { type: "application/pdf", name: "lunch.pdf" });
    expect(again).toMatchObject({ status: 200, body: { id: up.body.id, duplicate: true } });

    const id = up.body.id;
    if (up.body.status === "matched") await call(h, "POST", `${co}/receipts/${id}/detach`);
    const attached = await call<ReceiptJson>(h, "POST", `${co}/receipts/${id}/attach`, { entryId: target.entryId });
    expect(attached).toMatchObject({ status: 200, body: { status: "matched", matchedEntry: { id: target.entryId } } });
    const entry = await call<{ attachments: unknown[] }>(h, "GET", `${co}/entries/${target.entryId}`);
    expect(entry.body.attachments).toContainEqual({
      fileId: up.body.fileId,
      fileName: "lunch.pdf",
      mediaType: "application/pdf",
      receiptId: id,
    });
    const noSuggestion = await call<ErrorBody>(h, "POST", `${co}/receipts/${id}/apply-category`);
    expect(noSuggestion).toMatchObject({ status: 409, body: { error: { code: "NO_SUGGESTION" } } });
    const refused = await call<ErrorBody>(h, "POST", `${co}/receipts/${id}/dismiss`);
    expect(refused).toMatchObject({ status: 409, body: { error: { code: "RECEIPT_ATTACHED" } } });
    expect((await call(h, "POST", `${co}/receipts/${id}/detach`)).status).toBe(200);
    const dismissed = await call<ReceiptJson>(h, "POST", `${co}/receipts/${id}/dismiss`);
    expect(dismissed.body.status).toBe("dismissed");
    const read = await call<ReceiptJson>(h, "POST", `${co}/receipts/${id}/extract`);
    expect(read).toMatchObject({ status: 200, body: { id } });
    expect((await call<ReceiptJson>(h, "GET", `${co}/receipts/${id}`)).body.id).toBe(id);
  });

  it("only images and PDFs; the mirror is read-only; bodies are checked", async () => {
    const csv = await upload(new TextEncoder().encode("a,b\n1,2\n"), { type: "text/csv", name: "x.csv" });
    expect(csv).toMatchObject({ status: 415, body: { error: { code: "UNSUPPORTED_FILE" } } });
    const ofx = new TextEncoder().encode("OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\n\n<OFX>\n</OFX>\n");
    const bankFile = await upload(ofx, { type: "application/x-ofx", name: "jan.qbo" });
    expect(bankFile).toMatchObject({ status: 415, body: { error: { code: "UNSUPPORTED_FILE" } } });
    // The empty-body words are shared with statement uploads, so they name no kind of file.
    const empty = await upload(new Uint8Array(0));
    expect(empty).toMatchObject({ status: 415, body: { error: { message: "Send the file itself" } } });
    const png = await renderReceipt({ ...receipt, merchant: "Mirror" }, "png");
    const mirror = await upload(png, { company: `/api/companies/${h.mirrorId}` });
    expect(mirror).toMatchObject({ status: 409, body: { error: { code: "READ_ONLY_COMPANY" } } });
    const missing = await call<ErrorBody>(h, "POST", `${co}/receipts/nope/attach`, {});
    expect(missing.status).toBe(400);
    expect((await call(h, "GET", `${co}/receipts?status=bogus`)).status).toBe(400);
    expect((await call(h, "GET", `${co}/receipts/nope`)).status).toBe(404);
  });
});
