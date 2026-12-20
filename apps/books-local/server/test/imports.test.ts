import { createFakeAiProvider, schema } from "@maslow/books-core";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { LEDGERLINE } from "../../../../packages/books-core/src/synth/banks.ts";
import { generateActivity } from "../../../../packages/books-core/src/synth/ledger.ts";
import { renderOfx } from "../../../../packages/books-core/src/synth/ofx.ts";
import { renderPdf } from "../../../../packages/books-core/src/synth/pdf.ts";
import { findRetiredWords } from "../../../../packages/books-ui/src/help/retired.ts";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

/** A bank export with running balances from $1,000.00 that ties out; `tag` makes the bytes unique (files dedupe). */
function bankCsv(tag: string, opts: { total?: boolean } = {}): string {
  const lines = ["Posting Date,Description,Amount,Balance"];
  let balance = 100_000;
  // A trailing line needs enough rows around it for the columns to be read with confidence.
  const count = opts.total ? 15 : 6;
  for (let n = 1; n <= count; n++) {
    const amount = n % 3 === 0 ? 25_000 : -(1_000 + n * 37);
    balance += amount;
    const money = (c: number) => (c / 100).toFixed(2);
    lines.push(
      `03/${String(n + 10).padStart(2, "0")}/2026,Purchase ${n} Old Mill Hardware ${tag},${money(amount)},${money(balance)}`,
    );
  }
  if (opts.total) lines.push("End of statement");
  return `${lines.join("\n")}\n`;
}

/** A one-page PDF with no text at all: the local reader calls it a scan (`imageOnly`). */
function blankPdf(): Uint8Array {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) body += `${String(o).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/** A synthetic one-month checking statement (fictional bank, fixed seed) laid out as a text PDF that ties out. */
async function textPdf(): Promise<{ bytes: Uint8Array; rows: number }> {
  const ledger = generateActivity({
    seed: 2201,
    start: "2026-04-01",
    months: 1,
    accounts: [{ key: "checking", kind: "checking", openingCents: 1_250_000n }],
  });
  const statement = ledger.accounts[0]?.statements[0];
  if (!statement) throw new Error("no synthetic statement");
  return { bytes: await renderPdf(statement, LEDGERLINE), rows: statement.rows.length };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** `text` as UTF-16 with its byte-order mark (Excel's "Unicode text" export). */
function utf16(text: string, order: "le" | "be"): Uint8Array {
  const bytes = new Uint8Array(2 + text.length * 2);
  bytes.set(order === "le" ? [0xff, 0xfe] : [0xfe, 0xff]);
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    const [hi, lo] = [unit >> 8, unit & 0xff];
    bytes.set(order === "le" ? [lo, hi] : [hi, lo], 2 + i * 2);
  }
  return bytes;
}

let h: Harness;
/** The prompt's first payee and first ledger (`- <payee>: n, total` and `- <ledger>` lines). */
function firstOf(prompt: string, heading: string): string {
  const lines = prompt.split("\n");
  const line = lines[lines.findIndex((l) => l.startsWith(heading)) + 1] ?? "";
  return line.replace(/^- /, "").replace(/: \d+, .*$/, "");
}

/** Suggests the first ledger offered for the first payee group (and has no statement answers). */
const fake = createFakeAiProvider({
  answers: (req) =>
    req.task === "categorySuggestion"
      ? {
          suggestions: [
            { payeeKey: firstOf(req.prompt, "Payees"), ledgerName: firstOf(req.prompt, "Ledgers:"), why: "Test" },
          ],
        }
      : undefined,
});
let co: string;
let checkingId: string;

async function upload(
  path: string,
  bytes: Uint8Array | string,
  opts: { fileName?: string; type?: string } = {},
): Promise<{ status: number; body: { batchId: string } & ErrorBody }> {
  const res = await fetch(`${h.base}${path}`, {
    method: "POST",
    headers: {
      "content-type": opts.type ?? "text/csv",
      ...(opts.fileName === undefined ? {} : { "x-file-name": encodeURIComponent(opts.fileName) }),
    },
    body: typeof bytes === "string" ? bytes : new Blob([bytes as Uint8Array<ArrayBuffer>]),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const uploadTo = (accountId: string, kind = "bank") => `${co}/imports?sourceAccountId=${accountId}&kind=${kind}`;

async function staged(tag: string, opts: { total?: boolean; fileName?: string } = {}): Promise<string> {
  const r = await upload(uploadTo(checkingId), bankCsv(tag, opts), { fileName: opts.fileName ?? `${tag}.csv` });
  expect(r.status).toBe(201);
  return r.body.batchId;
}

type Review = {
  batch: { fileName: string | null; status: string };
  parse: { ok: boolean; reason?: string };
  tieOut: { status: string; differenceCents: string | null };
  rows: { id: string; amountCents: string; description: string }[];
  groups: { payeeKey: string }[];
  canPost: boolean;
  blockers: string[];
  aiOffer: { providerId: string; label: string } | { reason: string } | null;
  acknowledge: { items: string[]; acknowledgedAt: string | null };
};

beforeAll(async () => {
  h = await startHarness({ ai: { providers: [fake] } });
  co = `/api/companies/${h.workingId}`;
  const created = await call<{ id: string }>(h, "POST", `${co}/source-accounts`, {
    name: "Checking",
    kind: "checking",
  });
  checkingId = created.body.id;
});
afterAll(async () => {
  await h.close();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("import upload, review, post and history", () => {
  it("a generated CSV uploads (201), reviews with string cents and canPost, posts, and is listed as posted", async () => {
    const r = await upload(uploadTo(checkingId), bankCsv("first"), { fileName: "march.csv" });
    expect(r.status).toBe(201);
    const { batchId } = r.body;
    const review = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    expect(review.status).toBe(200);
    expect(review.body.tieOut.status).toBe("tiesOut");
    expect(review.body.rows).toHaveLength(6);
    expect(typeof review.body.rows[0]?.amountCents).toBe("string");
    expect(review.body.canPost).toBe(true);
    expect(review.body.batch.fileName).toBe("march.csv");
    const posted = await call<{ posted: number }>(h, "POST", `${co}/imports/${batchId}/post`);
    expect(posted.status).toBe(200);
    expect(posted.body.posted).toBe(6);
    const history = await call<{ id: string; status: string; posted: number; fileName: string }[]>(
      h,
      "GET",
      `${co}/imports?sourceAccountId=${checkingId}`,
    );
    expect(history.status).toBe(200);
    expect(history.body.find((b) => b.id === batchId)).toMatchObject({
      status: "posted",
      posted: 6,
      fileName: "march.csv",
    });
    const batchTx = await call<{ total: number }>(h, "GET", `${co}/transactions?batchId=${batchId}`);
    expect(batchTx.body.total).toBe(6);
    const undone = await call<{ removed: number }>(h, "POST", `${co}/imports/${batchId}/undo`);
    expect(undone.status).toBe(200);
    const after = await call<{ status: string; posted: number }[]>(h, "GET", `${co}/imports?status=undone`);
    expect(after.body).toEqual([expect.objectContaining({ status: "undone", posted: 0 })]);
  });

  it("a text PDF statement uploads, reviews as read locally and tied out, and posts", async () => {
    const acct = await call<{ id: string }>(h, "POST", `${co}/source-accounts`, {
      name: "PDF checking",
      kind: "checking",
    });
    const pdf = await textPdf();
    const r = await upload(uploadTo(acct.body.id), pdf.bytes, { fileName: "april.pdf", type: "application/pdf" });
    expect(r.status).toBe(201);
    const review = await call<Review & { batch: { format: string; extractor: string } }>(
      h,
      "GET",
      `${co}/imports/${r.body.batchId}`,
    );
    expect(review.body.parse).toEqual({ ok: true });
    expect(review.body.batch).toMatchObject({ format: "pdf", extractor: "pdfLocal", fileName: "april.pdf" });
    expect(review.body.rows).toHaveLength(pdf.rows);
    expect(review.body.tieOut.status).toBe("tiesOut");
    expect(review.body.canPost).toBe(true);
    expect(review.body.aiOffer).toBeNull();
    const posted = await call<{ posted: number }>(h, "POST", `${co}/imports/${r.body.batchId}/post`);
    expect(posted.status).toBe(200);
    expect(posted.body.posted).toBe(pdf.rows);
    const history = await call<{ id: string; status: string; posted: number }[]>(
      h,
      "GET",
      `${co}/imports?sourceAccountId=${acct.body.id}`,
    );
    expect(history.body).toEqual([expect.objectContaining({ id: r.body.batchId, status: "posted", posted: pdf.rows })]);
  });

  it("refuses a 21 MB body (413 FILE_TOO_LARGE) and an image (415 UNSUPPORTED_FILE)", async () => {
    const big = new Uint8Array(21 * 1024 * 1024).fill(0x41);
    const tooLarge = await upload(uploadTo(checkingId), big, { fileName: "big.csv" });
    expect(tooLarge.status).toBe(413);
    expect(tooLarge.body.error.code).toBe("FILE_TOO_LARGE");
    const png = await upload(uploadTo(checkingId), PNG, { fileName: "photo.png", type: "image/png" });
    expect(png.status).toBe(415);
    expect(png.body.error.code).toBe("UNSUPPORTED_FILE");
    const json = await call<ErrorBody>(h, "POST", uploadTo(checkingId), { not: "a file" });
    expect(json.status).toBe(415);
  });

  it.each([
    ["UTF-16LE", "le"],
    ["UTF-16BE", "be"],
  ] as const)("a %s CSV with its byte-order mark stages and reaches review", async (_name, order) => {
    const r = await upload(uploadTo(checkingId), utf16(bankCsv(`utf16${order}`), order), { fileName: `${order}.csv` });
    expect(r.status).toBe(201);
    const review = await call<Review>(h, "GET", `${co}/imports/${r.body.batchId}`);
    expect(review.body.parse).toEqual({ ok: true });
    expect(review.body.rows).toHaveLength(6);
    expect(review.body.tieOut.status).toBe("tiesOut");
    await call(h, "POST", `${co}/imports/${r.body.batchId}/discard`);
  });

  it("still refuses real binaries named .csv (415): a PNG, and a zip with NULs", async () => {
    const png = await upload(uploadTo(checkingId), PNG, { fileName: "photo.csv" });
    expect(png.status).toBe(415);
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0, 0, 0, 0x08, 0, 0x21, 0]);
    const xlsx = await upload(uploadTo(checkingId), zip, { fileName: "export.csv" });
    expect(xlsx.status).toBe(415);
    expect(xlsx.body.error.code).toBe("UNSUPPORTED_FILE");
  });

  it("keeps only the file name's last part: ../../etc/passwd is stored as passwd", async () => {
    const batchId = await staged("passwd", { fileName: "../../etc/passwd" });
    const review = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    expect(review.body.batch.fileName).toBe("passwd");
    await call(h, "POST", `${co}/imports/${batchId}/discard`);
  });

  it("an untied batch posts with 409 NOT_TIED_OUT and the blockers", async () => {
    const batchId = await staged("untied");
    const set = await call(h, "PUT", `${co}/imports/${batchId}/balances`, { endingCents: "1" });
    expect(set.status).toBe(204);
    const review = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    expect(review.body.tieOut.status).toBe("difference");
    const r = await call<ErrorBody>(h, "POST", `${co}/imports/${batchId}/post`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("NOT_TIED_OUT");
    expect(r.body.error.details).toEqual({ blockers: ["NOT_TIED_OUT"] });
    expect((await call(h, "POST", `${co}/imports/${batchId}/discard`)).status).toBe(204);
  });

  it("a skipped Total line blocks posting until acknowledged", async () => {
    const batchId = await staged("total", { total: true });
    const review = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    expect(review.body.blockers).toEqual(["UNACKNOWLEDGED_SKIPS"]);
    expect(review.body.acknowledge.items).toHaveLength(1);
    expect((await call(h, "POST", `${co}/imports/${batchId}/acknowledge`)).status).toBe(204);
    const after = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    expect(after.body.canPost).toBe(true);
    // Ruling F-2: the audit keeps how many lines and where, never their text or a row's description.
    const [audit] = await h.db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "import.acknowledge_skipped"));
    expect(audit?.after).toEqual({ count: 1, lines: [17], pages: [] });
    expect(JSON.stringify(audit)).not.toContain("End of statement");
    expect(JSON.stringify(audit)).not.toContain("Old Mill Hardware");
    expect((await call(h, "POST", `${co}/imports/${batchId}/discard`)).status).toBe(204);
  });

  it("GET /files/:id serves the company's own file inline and 404s another company's", async () => {
    const batchId = await staged("files");
    const [batch] = await h.db
      .select({ fileId: schema.importBatches.fileId })
      .from(schema.importBatches)
      .where(eq(schema.importBatches.id, batchId));
    const fileId = batch?.fileId ?? "";
    const own = await fetch(`${h.base}${co}/files/${fileId}`);
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toMatch(/^text\/csv/);
    expect(own.headers.get("content-disposition")).toMatch(/^inline/);
    expect(own.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await own.text()).toContain("Old Mill Hardware files");
    const other = await call<ErrorBody>(h, "GET", `/api/companies/${h.mirrorId}/files/${fileId}`);
    expect(other.status).toBe(404);
    await call(h, "POST", `${co}/imports/${batchId}/discard`);
  });

  it("an upload to the Mercury mirror is refused: 409 READ_ONLY_COMPANY", async () => {
    const r = await upload(
      `/api/companies/${h.mirrorId}/imports?sourceAccountId=${checkingId}&kind=bank`,
      bankCsv("mirror"),
      { fileName: "mirror.csv" },
    );
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });

  it("keeps the file's content out of the audit log, even for a file waiting for its columns", async () => {
    const odd = "When,What,How much\nmarch 13th,Secret Vendor Payee,twelve dollars\nmarch 14th,Other Payee,ten\n";
    const r = await upload(uploadTo(checkingId), odd, { fileName: "odd.csv" });
    expect(r.status).toBe(201);
    const review = await call<Review>(h, "GET", `${co}/imports/${r.body.batchId}`);
    expect(review.body.parse).toMatchObject({ ok: false, reason: "needsMapping" });
    const audit = await h.db.select({ after: schema.auditLog.after }).from(schema.auditLog);
    expect(JSON.stringify(audit)).not.toContain("Secret Vendor Payee");
    await call(h, "POST", `${co}/imports/${r.body.batchId}/discard`);
  });

  it("a card statement for a bank account is refused: 409 ACCOUNT_KIND_MISMATCH", async () => {
    const r = await upload(uploadTo(checkingId, "card"), bankCsv("kind"), { fileName: "kind.csv" });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("ACCOUNT_KIND_MISMATCH");
  });
});

describe("row edits, mapping and groups", () => {
  it("edits a row, adds one, and refuses a remap once the owner has worked (409 REMAP_WOULD_DROP_WORK)", async () => {
    const batchId = await staged("edits");
    const preview = await call<{ headers: string[]; sample: string[][]; mapping: { date: number } }>(
      h,
      "GET",
      `${co}/imports/${batchId}/csv-preview`,
    );
    expect(preview.status).toBe(200);
    expect(preview.body.headers).toEqual(["Posting Date", "Description", "Amount", "Balance"]);
    expect(preview.body.sample).toHaveLength(6);
    const remap = await call(h, "PUT", `${co}/imports/${batchId}/mapping`, {
      mapping: preview.body.mapping,
      saveProfile: false,
    });
    expect(remap.status).toBe(200);
    const review = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    const first = review.body.rows[0]?.id ?? "";
    const edit = await call(h, "PATCH", `${co}/imports/${batchId}/rows/${first}`, { description: "Fixed" });
    expect(edit.status).toBe(204);
    const added = await call<{ rowId: string }>(h, "POST", `${co}/imports/${batchId}/rows`, {
      date: "2026-03-20",
      description: "Missed fee",
      amountCents: "-500",
    });
    expect(added.status).toBe(201);
    expect(typeof added.body.rowId).toBe("string");
    const refused = await call<ErrorBody>(h, "PUT", `${co}/imports/${batchId}/mapping`, {
      mapping: preview.body.mapping,
      saveProfile: false,
    });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("REMAP_WOULD_DROP_WORK");
    expect(refused.body.error.message).toMatch(/discard this import and upload the file again/);
    await call(h, "POST", `${co}/imports/${batchId}/discard`);
  });

  it("categorizes a payee group with source ai (recorded as ai) after Suggest categories", async () => {
    await call(h, "PUT", "/api/ai/settings", { enabled: ["fake"], defaultProvider: "fake" });
    onTestFinished(async () => {
      await call(h, "PUT", "/api/ai/settings", { enabled: [], defaultProvider: null });
    });
    const batchId = await staged("groups");
    const review = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    const payeeKey = review.body.groups[0]?.payeeKey;
    // "Purchase 1 Old Mill Hardware …" through "Purchase 6 …": the run number is skipped, so one group of six (A4).
    expect(review.body.groups.map((g) => g.payeeKey)).toEqual(["OLD MILL"]);
    const suggest = await call<{ providerLabel: string; suggestions: { payeeKey: string; ledgerId: string }[] }>(
      h,
      "POST",
      `${co}/imports/${batchId}/suggest-categories`,
    );
    expect(suggest.status).toBe(200);
    expect(suggest.body.providerLabel).toBe("Test provider");
    const [s] = suggest.body.suggestions;
    expect(s?.payeeKey).toBe(payeeKey);
    const r = await call<{ updated: number }>(h, "POST", `${co}/imports/${batchId}/groups`, {
      payeeKey,
      ledgerId: s?.ledgerId,
      saveRule: false,
      source: "ai",
    });
    expect(r.status).toBe(200);
    expect(r.body.updated).toBe(6);
    const rows = await h.db
      .select({ source: schema.importRows.categorySource })
      .from(schema.importRows)
      .where(eq(schema.importRows.batchId, batchId));
    expect(rows.filter((x) => x.source === "ai")).toHaveLength(6);
    await call(h, "POST", `${co}/imports/${batchId}/discard`);
    await call(h, "PUT", "/api/ai/settings", { enabled: [], defaultProvider: null });
  });
});

describe("the AI offer and reading with AI", () => {
  it("a scanned PDF reviews as imageOnly with the Settings hint while no provider is on, and contacts nobody", async () => {
    const status = vi.spyOn(fake, "status");
    const run = vi.spyOn(fake, "run");
    const r = await upload(uploadTo(checkingId), blankPdf(), { fileName: "scan.pdf", type: "application/pdf" });
    expect(r.status).toBe(201);
    const review = await call<Review>(h, "GET", `${co}/imports/${r.body.batchId}`);
    expect(review.body.parse).toMatchObject({ ok: false, reason: "imageOnly" });
    expect(review.body.aiOffer).toEqual({ reason: expect.stringContaining("Settings → AI providers") });
    expect(status).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    await call(h, "POST", `${co}/imports/${r.body.batchId}/discard`);
  });

  it("offers Read with <label> once the provider is on; a refused reading is 409, a failed one 502 AI_FAILED", async () => {
    await call(h, "PUT", "/api/ai/settings", { enabled: ["fake"], defaultProvider: "fake" });
    const pdf = blankPdf();
    pdf[pdf.length - 2] = 0x20; // different bytes from the scan above (files dedupe by hash)
    const r = await upload(uploadTo(checkingId), pdf, { fileName: "scan2.pdf", type: "application/pdf" });
    const batchId = r.body.batchId;
    const review = await call<Review>(h, "GET", `${co}/imports/${batchId}`);
    expect(review.body.aiOffer).toEqual({ providerId: "fake", label: "Test provider" });
    // The fake has no answer for this file: the run fails, and the batch's parse becomes aiFailed (no reading before).
    const read = await call<Review>(h, "POST", `${co}/imports/${batchId}/read-with-ai`);
    expect(read.status).toBe(200);
    expect(read.body.parse).toMatchObject({ ok: false, reason: "aiFailed" });
    await call(h, "PUT", "/api/ai/settings", { enabled: [], defaultProvider: "fake" });
    const refused = await call<ErrorBody>(h, "POST", `${co}/imports/${batchId}/read-with-ai`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("DISABLED");
    await call(h, "PUT", "/api/ai/settings", { enabled: [], defaultProvider: null });
    await call(h, "POST", `${co}/imports/${batchId}/discard`);
  });

  it("maps a provider failure on Suggest categories to 502 AI_FAILED with details.code", async () => {
    const failing = createFakeAiProvider({ answers: () => undefined });
    const h2 = await startHarness({ ai: { providers: [failing] } });
    try {
      const c2 = `/api/companies/${h2.workingId}`;
      const acct = await call<{ id: string }>(h2, "POST", `${c2}/source-accounts`, { name: "Ck", kind: "checking" });
      await call(h2, "PUT", "/api/ai/settings", { enabled: ["fake"], defaultProvider: "fake" });
      const res = await fetch(`${h2.base}${c2}/imports?sourceAccountId=${acct.body.id}&kind=bank`, {
        method: "POST",
        headers: { "content-type": "text/csv", "x-file-name": "a.csv" },
        body: bankCsv("fail"),
      });
      const { batchId } = (await res.json()) as { batchId: string };
      const r = await call<ErrorBody>(h2, "POST", `${c2}/imports/${batchId}/suggest-categories`);
      expect(r.status).toBe(502);
      expect(r.body.error).toMatchObject({ code: "AI_FAILED", details: { code: "NO_STRUCTURED_OUTPUT" } });
    } finally {
      await h2.close();
    }
  });
});

/** A synthetic one-month statement (fictional bank, fixed seed) for a bank's OFX file. */
function ofxStatement(seed: number, kind: "checking" | "creditCard" = "checking") {
  const ledger = generateActivity({
    seed,
    start: "2026-05-01",
    months: 1,
    accounts: [{ key: "a", kind, openingCents: kind === "checking" ? 500_000n : 0n }],
  });
  const statement = ledger.accounts[0]?.statements[0];
  if (!statement) throw new Error("no synthetic statement");
  return statement;
}

const newAccount = async (name: string): Promise<string> =>
  (await call<{ id: string }>(h, "POST", `${co}/source-accounts`, { name, kind: "checking" })).body.id;

type OfxReview = Review & {
  batch: { format: string; extractor: string };
  balances: { periodStart: string | null; periodEnd: string | null };
};

const BANK_FILE_NAME_WORDS =
  "This file is named like your bank's QuickBooks file but isn't one. Download it again, or choose the CSV.";

describe("a bank's QuickBooks or Quicken file (OFX)", () => {
  it("a 1.x .qbo sent as text/csv stages as ofx with string rows and the period; again is sameFile", async () => {
    const account = await newAccount("OFX checking");
    const statement = ofxStatement(3101);
    const bytes = renderOfx(statement, { version: "1" });
    const r = await upload(uploadTo(account), bytes, { fileName: "may.qbo" });
    expect(r.status).toBe(201);
    const review = await call<OfxReview>(h, "GET", `${co}/imports/${r.body.batchId}`);
    expect(review.body.parse).toEqual({ ok: true });
    expect(review.body.batch).toMatchObject({ format: "ofx", extractor: "ofx", fileName: "may.qbo" });
    expect(review.body.rows).toHaveLength(statement.rows.length);
    expect(typeof review.body.rows[0]?.amountCents).toBe("string");
    expect(review.body.balances).toMatchObject({ periodStart: statement.periodStart, periodEnd: statement.periodEnd });
    const again = await upload(uploadTo(account), bytes, { fileName: "may.qbo" });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ batchId: r.body.batchId, sameFile: expect.any(String) });
  });

  it("a 2.x .qfx with a byte-order mark stages as ofx", async () => {
    const bytes = renderOfx(ofxStatement(3102), { version: "2", bom: true, crlf: true });
    const r = await upload(uploadTo(await newAccount("QFX checking")), bytes, { fileName: "may.qfx" });
    expect(r.status).toBe(201);
    const review = await call<OfxReview>(h, "GET", `${co}/imports/${r.body.batchId}`);
    expect(review.body.parse).toEqual({ ok: true });
    expect(review.body.batch.format).toBe("ofx");
  });

  it.each(["application/vnd.intu.qbo", "application/vnd.intu.qfx", "application/x-ofx"])(
    "a bank file sent under its own type (%s) stages as ofx",
    async (type) => {
      const bytes = renderOfx(ofxStatement(3103), { version: "1" });
      const r = await upload(uploadTo(await newAccount(`Typed ${type}`)), bytes, { fileName: "may.qbo", type });
      expect(r.status).toBe(201);
      const review = await call<OfxReview>(h, "GET", `${co}/imports/${r.body.batchId}`);
      expect(review.body.batch.format).toBe("ofx");
    },
  );

  it("refuses a web page named statement.qbo with the web-page words", async () => {
    const page = "<!DOCTYPE html>\n<html><head><title>Sign in</title></head><body>Please sign in</body></html>\n";
    const r = await upload(uploadTo(checkingId), page, { fileName: "statement.qbo" });
    expect(r.status).toBe(415);
    expect(r.body.error).toMatchObject({
      code: "UNSUPPORTED_FILE",
      message: "This is a web page, not your bank's file. Download it again from your bank.",
    });
  });

  it("refuses a CSV named jan.qfx, and a UTF-16 bank file named jan.qbo, with the bank-file-name words", async () => {
    const csv = await upload(uploadTo(checkingId), bankCsv("namedqfx"), { fileName: "jan.qfx" });
    expect(csv.status).toBe(415);
    expect(csv.body.error).toMatchObject({ code: "UNSUPPORTED_FILE", message: BANK_FILE_NAME_WORDS });
    // R19: UTF-16 bank files are not decoded; the name says it should be one, so it never reaches the CSV step.
    const text = new TextDecoder().decode(renderOfx(ofxStatement(3104), { version: "1" }));
    const wide = await upload(uploadTo(checkingId), utf16(text, "le"), { fileName: "jan.qbo" });
    expect(wide.status).toBe(415);
    expect(wide.body.error).toMatchObject({ code: "UNSUPPORTED_FILE", message: BANK_FILE_NAME_WORDS });
  });

  it("content decides (R2): OFX bytes named jan.csv or statement.pdf are read as ofx, with no AI offer", async () => {
    const asCsv = renderOfx(ofxStatement(3105), { version: "1" });
    const r1 = await upload(uploadTo(await newAccount("Named csv")), asCsv, { fileName: "jan.csv" });
    expect(r1.status).toBe(201);
    const review1 = await call<OfxReview>(h, "GET", `${co}/imports/${r1.body.batchId}`);
    expect(review1.body.batch).toMatchObject({ format: "ofx", extractor: "ofx" });
    const asPdf = renderOfx(ofxStatement(3106), { version: "2" });
    const r2 = await upload(uploadTo(await newAccount("Named pdf")), asPdf, { fileName: "statement.pdf" });
    expect(r2.status).toBe(201);
    const review2 = await call<OfxReview>(h, "GET", `${co}/imports/${r2.body.batchId}`);
    expect(review2.body.batch).toMatchObject({ format: "ofx", extractor: "ofx" });
    expect(review2.body.aiOffer).toBeNull();
  });

  it("a real PDF named jan.qbo goes through as a PDF", async () => {
    const pdf = await textPdf();
    const r = await upload(uploadTo(await newAccount("PDF named qbo")), pdf.bytes, { fileName: "jan.qbo" });
    expect(r.status).toBe(201);
    const review = await call<OfxReview>(h, "GET", `${co}/imports/${r.body.batchId}`);
    expect(review.body.batch).toMatchObject({ format: "pdf", extractor: "pdfLocal" });
  });

  it("a card file brought into a bank account stages as unrecognized with the credit card words", async () => {
    const bytes = renderOfx(ofxStatement(3107, "creditCard"), { version: "1" });
    const r = await upload(uploadTo(await newAccount("Card into bank")), bytes, { fileName: "card.qbo" });
    expect(r.status).toBe(201);
    const review = await call<OfxReview>(h, "GET", `${co}/imports/${r.body.batchId}`);
    expect(review.body.parse).toEqual({
      ok: false,
      reason: "unrecognized",
      message: "This is a credit card file. Choose Credit card statement and the card.",
    });
    expect(review.body.batch).toMatchObject({ format: "ofx", extractor: "ofx" });
    expect(review.body.canPost).toBe(false);
  });

  it("the generic 415 names the bank's file, a CSV and a PDF", async () => {
    const png = await upload(uploadTo(checkingId), PNG, { fileName: "photo.png", type: "image/png" });
    expect(png.status).toBe(415);
    expect(png.body.error.message).toBe(
      "Statements are brought in from your bank's QuickBooks or Quicken file (.qbo, .qfx, .ofx), a CSV or a PDF",
    );
  });

  it("every 415 the upload gives is in plain words, with no bare OFX outside brackets", async () => {
    const page = "<!DOCTYPE html>\n<html><body>Please sign in</body></html>\n";
    const refusals = await Promise.all([
      upload(uploadTo(checkingId), page, { fileName: "statement.qbo" }),
      upload(uploadTo(checkingId), PNG, { fileName: "photo.png", type: "image/png" }),
      upload(uploadTo(checkingId), bankCsv("plainqfx"), { fileName: "jan.qfx" }),
      upload(uploadTo(checkingId), bankCsv("plainpdf"), { fileName: "jan.pdf" }),
    ]);
    expect(refusals.map((r) => r.status)).toEqual([415, 415, 415, 415]);
    const messages = refusals.map((r) => r.body.error.message);
    expect(new Set(messages).size).toBe(4);
    expect(messages.flatMap(findRetiredWords)).toEqual([]);
    expect(messages.filter((m) => /\bOFX\b/i.test(m.replace(/\([^)]*\)/g, "")))).toEqual([]);
  });
});

// Last in the file: categorizing works across the whole company, so it runs after the other tests' rows are settled.
describe("Categorize for you after a file is added", () => {
  it("adding a file leaves categorizing to /categorize-waiting, which says what it did", async () => {
    const acct = await call<{ id: string }>(h, "POST", `${co}/source-accounts`, {
      name: "Second checking",
      kind: "checking",
    });
    const r = await upload(uploadTo(acct.body.id), bankCsv("categorize"), { fileName: "categorize.csv" });
    expect(r.status).toBe(201);
    const posted = await call<{ posted: number }>(h, "POST", `${co}/imports/${r.body.batchId}/post`);
    expect(posted.status).toBe(200);
    expect(posted.body.posted).toBe(6);
    expect(posted.body).not.toHaveProperty("categorize");
    const out = await call<{ status: string; sameAsLast: number; left: number }>(h, "POST", `${co}/categorize-waiting`);
    expect(out.status).toBe(200);
    expect(["done", "aiOff", "aiFailed"]).toContain(out.body.status);
    expect(out.body).toMatchObject({ sameAsLast: expect.any(Number), left: expect.any(Number) });
  });
});
