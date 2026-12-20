import { and, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../books-ui/src/help/retired.ts";
import {
  createLocalModelProvider,
  NO_PHOTO_MODEL,
  SCAN_REFUSAL,
  TOO_MUCH_TEXT,
  UNREADABLE_PDF,
} from "../src/ai/api/local-openai.ts";
import { createFakeAiProvider, type FakeAnswers } from "../src/ai/fake.ts";
import { createAiRegistry } from "../src/ai/registry.ts";
import { type AiProvider, type AiRequest, aiErrorMessage, aiFailure } from "../src/ai/types.ts";
import type { BooksDb } from "../src/db/client.ts";
import { auditLog, importBatches, journalEntries } from "../src/db/schema.ts";
import { parseStatementJson, reextractWithAi } from "../src/import/ai/statement.ts";
import { aiSuggester } from "../src/import/ai/suggest.ts";
import { localPdfExtract } from "../src/import/pdf/registry.ts";
import { LOCAL_SCAN_HINT } from "../src/import/review.ts";
import type { ExtractResult } from "../src/import/types.ts";
import { categorizeGroup, getBatchReview, postBatch, stageStatement } from "../src/index.ts";
import { createMemorySecretStore } from "../src/secret-store/memory.ts";
import { updateAiSettings } from "../src/settings/app-settings.ts";
import { LEDGERLINE, SCANNED } from "../src/synth/banks.ts";
import { generateActivity, type SynthStatement } from "../src/synth/ledger.ts";
import { renderPdf } from "../src/synth/pdf.ts";
import { fakeAiResponses, statementJson } from "../src/synth/variants.ts";
import { newTestDb } from "./helpers.ts";
import { type Books, row, starterBooks } from "./import-helpers.ts";
import { canonical } from "./pdf-helpers.ts";
import { chatAnswer, guardedFetch, modelList, startOpenAiStyleMock } from "./support/mock-server.ts";

const january = generateActivity({
  seed: 2121,
  start: "2026-01-01",
  months: 1,
  accounts: [
    { key: "checking", kind: "checking", openingCents: 1_234_567n },
    { key: "card", kind: "creditCard", openingCents: 45_000n },
  ],
});
const statementOf = (key: string): SynthStatement => {
  const s = january.accounts.find((a) => a.key === key)?.statements[0];
  if (!s) throw new Error(`no ${key}`);
  return s;
};
const checking = statementOf("checking");
const card = statementOf("card");

let db: BooksDb;
let books: Books;
let account: { id: string; ledgerId: string };

beforeEach(async () => {
  db = await newTestDb();
  books = await starterBooks(db);
  account = await books.account("Checking", "checking");
});
afterEach(async () => {
  await books.close();
});

const stagePdf = async (bytes: Uint8Array, extract = localPdfExtract) =>
  (
    await stageStatement(
      db,
      books.store,
      books.companyId,
      {
        sourceAccountId: account.id,
        statementKind: "bank",
        fileName: "statement.pdf",
        mediaType: "application/pdf",
        bytes,
      },
      extract,
      "test",
    )
  ).batchId;

/** The fake turned on as the default provider, answering with `answers`. */
async function fakeOn(answers: FakeAnswers, capabilities: { pdf?: boolean } = {}) {
  await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
  return createAiRegistry([createFakeAiProvider({ answers, capabilities })]);
}

const aiRunCount = async (): Promise<number> =>
  Number((await db.execute<{ n: string }>(sql`select count(*)::text as n from ai_runs`)).rows[0]?.n);
const batchRow = async (batchId: string) =>
  (await db.select().from(importBatches).where(eq(importBatches.id, batchId)))[0];
const reextract = (registry: ReturnType<typeof createAiRegistry>, batchId: string) =>
  reextractWithAi(db, books.store, registry, books.companyId, batchId, "test");
/** The review as the server gives it: with the AI registry, so it can offer "Read with <provider>". */
const reviewWith = (registry: ReturnType<typeof createAiRegistry>, batchId: string) =>
  getBatchReview(db, books.companyId, batchId, { ai: registry });
const HINT = { reason: "Turn on an AI provider in Settings → AI providers to read this file." };
const OFFER = { providerId: "fake", label: "Test provider" };

describe("Read with AI", () => {
  it("scanned statement reads with AI and ties out", async () => {
    const bytes = await renderPdf(checking, SCANNED);
    const batchId = await stagePdf(bytes);
    const registry = await fakeOn(fakeAiResponses([{ bytes, statement: checking }]));
    const before = await reviewWith(registry, batchId);
    expect(before.parse).toMatchObject({ ok: false, reason: "imageOnly" });
    expect(before.aiOffer).toEqual(OFFER);
    const review = await reextract(registry, batchId);
    expect(review.parse).toEqual({ ok: true });
    expect(review.aiOffer).toBeNull();
    expect(review.batch.extractor).toBe("ai");
    expect(canonical(review.rows)).toEqual(canonical(checking.rows));
    expect(review.balances).toMatchObject({
      beginningCents: checking.beginningCents,
      endingCents: checking.endingCents,
    });
    expect(review.tieOut.status).toBe("tiesOut");
    expect(review.canPost).toBe(true);
    expect((await batchRow(batchId))?.aiProviderId).toBe("fake");
    const posted = await postBatch(db, books.companyId, batchId, "test");
    expect(posted.posted).toBe(checking.rows.length);
    expect(await aiRunCount()).toBe(1);
    const [audit] = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.companyId, books.companyId), eq(auditLog.action, "import.reextract")));
    expect(audit?.after).toMatchObject({ providerId: "fake", ok: true, rows: checking.rows.length });
    const description = checking.rows[0]?.description ?? "never";
    expect(JSON.stringify(audit?.after)).not.toContain(description);
  });

  it("ai rows that do not tie out cannot post", async () => {
    const bytes = await renderPdf(checking, SCANNED);
    const batchId = await stagePdf(bytes);
    const truth = statementJson(checking);
    const registry = await fakeOn(() => ({ ...truth, transactions: truth.transactions.slice(1) }));
    const review = await reextract(registry, batchId);
    expect(review.rows).toHaveLength(checking.rows.length - 1);
    expect(review.tieOut.status).toBe("difference");
    expect(review.blockers).toContain("NOT_TIED_OUT");
    expect(review.aiOffer).toEqual(OFFER);
    await expect(postBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({ code: "NOT_TIED_OUT" });
  });

  it("a failed AI reading never makes a good reading worse: the batch that ties out can still post", async () => {
    const batchId = await stagePdf(await renderPdf(checking, LEDGERLINE));
    const before = await getBatchReview(db, books.companyId, batchId);
    expect(before.canPost).toBe(true);
    expect(before.aiAttempt).toBeNull();
    const registry = await fakeOn(() => ({ transactions: "x" }));
    const review = await reextract(registry, batchId);
    expect(review.parse).toEqual({ ok: true });
    expect(review.rows).toEqual(before.rows);
    expect(review.balances).toEqual(before.balances);
    expect(review.batch.extractor).toBe("pdfLocal");
    expect(review.aiAttempt).toEqual({
      ok: false,
      message: "The AI couldn't read this file (invalid output)",
      providerId: "fake",
    });
    expect(review.canPost).toBe(true);
    expect(await aiRunCount()).toBe(1);
    const [audit] = await db.select().from(auditLog).where(eq(auditLog.action, "import.reextract"));
    expect(audit?.after).toMatchObject({ providerId: "fake", ok: false, code: "INVALID_OUTPUT" });
    expect((await postBatch(db, books.companyId, batchId, "test")).posted).toBe(checking.rows.length);
  });

  it("invalid ai output on a scan is reported as aiFailed, and the batch can't post", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    const registry = await fakeOn(() => ({ transactions: "x" }));
    const review = await reextract(registry, batchId);
    expect(review.parse).toEqual({
      ok: false,
      reason: "aiFailed",
      message: "The AI couldn't read this file (invalid output)",
    });
    expect(review.rows).toEqual([]);
    expect(review.canPost).toBe(false);
    // A failed reading can be tried again.
    expect(review.aiOffer).toEqual(OFFER);
    expect(await aiRunCount()).toBe(1);
    await expect(postBatch(db, books.companyId, batchId, "test")).rejects.toMatchObject({ code: "PARSE_FAILED" });
  });

  it("a TIMEOUT on a parsed batch leaves its rows and parse unchanged", async () => {
    const batchId = await stagePdf(await renderPdf(checking, LEDGERLINE));
    const before = await getBatchReview(db, books.companyId, batchId);
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
    const fake = createFakeAiProvider({ answers: () => statementJson(checking) });
    const timingOut: AiProvider = {
      descriptor: fake.descriptor,
      status: (opts) => fake.status(opts),
      run: async () => aiFailure("TIMEOUT"),
    };
    const review = await reextract(createAiRegistry([timingOut]), batchId);
    expect(review.rows).toEqual(before.rows);
    expect(review.parse).toEqual({ ok: true });
    expect(review.aiAttempt).toEqual({
      ok: false,
      message: "The AI couldn't read this file (it took too long)",
      providerId: "fake",
    });
    expect(review.canPost).toBe(true);
  });

  it("the review of a scan offers Read with the enabled PDF-capable statement provider", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    const registry = await fakeOn(() => statementJson(checking));
    expect((await reviewWith(registry, batchId)).aiOffer).toEqual(OFFER);
  });

  it("with no statement provider on, the review of a scan carries the Settings hint", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    const registry = createAiRegistry([createFakeAiProvider({ answers: () => statementJson(checking) })]);
    expect((await reviewWith(registry, batchId)).aiOffer).toEqual(HINT);
    await updateAiSettings(db, { enabled: [], defaultProvider: "fake" }, "test");
    expect((await reviewWith(registry, batchId)).aiOffer).toEqual(HINT);
  });

  it("no statement provider refuses re-extract, and nothing ran", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    const registry = createAiRegistry([createFakeAiProvider({ answers: () => statementJson(checking) })]);
    await expect(reextract(registry, batchId)).rejects.toMatchObject({ code: "NO_PROVIDER" });
    expect(await aiRunCount()).toBe(0);
    const review = await reviewWith(registry, batchId);
    expect(review.parse).toMatchObject({ ok: false, reason: "imageOnly" });
    expect(review.aiOffer).toEqual(HINT);
  });

  it("a provider that can't read PDFs is not offered, and is refused before anything is sent", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    const registry = await fakeOn(() => statementJson(checking), { pdf: false });
    expect((await reviewWith(registry, batchId)).aiOffer).toEqual(HINT);
    await expect(reextract(registry, batchId)).rejects.toMatchObject({ code: "UNSUPPORTED_INPUT" });
    expect(await aiRunCount()).toBe(0);
  });

  it("only a staged PDF batch can be read with AI; a batch that ties out is not offered it", async () => {
    const registry = await fakeOn(() => statementJson(checking));
    const csv = await books.stage(account.id, [row("2026-01-05", "COFFEE", -450n)]);
    await expect(reextract(registry, csv)).rejects.toMatchObject({ code: "NOT_A_PDF_BATCH" });
    const tied = await stagePdf(await renderPdf(checking, LEDGERLINE));
    expect((await reviewWith(registry, tied)).aiOffer).toBeNull();
  });

  it("rows the user changed are not thrown away by a new reading", async () => {
    const tiedOutRows: ExtractResult = {
      kind: "rows",
      rows: [row("2026-01-05", "COFFEE", -450n)],
      balances: { periodStart: null, periodEnd: null, beginningCents: 0n, endingCents: -500n, source: "file" },
      warnings: [],
      extractor: "pdfLocal",
    };
    const batchId = await stagePdf(await renderPdf(checking, LEDGERLINE), async () => tiedOutRows);
    const [first] = (await getBatchReview(db, books.companyId, batchId)).rows;
    await categorizeGroup(
      db,
      books.companyId,
      batchId,
      { payeeKey: "COFFEE", ledgerId: await books.ledger("54020"), saveRule: false },
      "test",
    );
    expect(first).toBeDefined();
    const registry = await fakeOn(() => statementJson(checking));
    await expect(reextract(registry, batchId)).rejects.toMatchObject({ code: "REMAP_WOULD_DROP_WORK" });
    expect(await aiRunCount()).toBe(0);
  });

  it("Read with the local model reads a text PDF statement and it ties out", async () => {
    const mock = await startOpenAiStyleMock();
    try {
      const unknownLayout: ExtractResult = { kind: "unrecognized", reason: "no table found" };
      const batchId = await stagePdf(await renderPdf(checking, LEDGERLINE), async () => unknownLayout);
      expect((await getBatchReview(db, books.companyId, batchId)).parse).toMatchObject({ reason: "unrecognized" });
      await updateAiSettings(db, { enabled: ["local"], defaultProvider: "local" }, "test");
      const net = guardedFetch();
      const local = createLocalModelProvider({ secrets: createMemorySecretStore(), fetch: net });
      local.configure({ preset: "custom", address: mock.baseUrl, textModel: "qwen2.5:7b", photoModel: null });
      mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b"]) });
      mock.on("POST", "/v1/chat/completions", { body: chatAnswer(JSON.stringify(statementJson(checking))) });
      const review = await reextract(createAiRegistry([local]), batchId);
      expect(review.parse).toEqual({ ok: true });
      expect(review.batch.extractor).toBe("ai");
      expect((await batchRow(batchId))?.aiProviderId).toBe("local");
      expect(canonical(review.rows)).toEqual(canonical(checking.rows));
      expect(review.tieOut.status).toBe("tiesOut");
      const sent = mock.requests.find((r) => r.path === "/v1/chat/completions")?.body ?? "";
      expect(sent).not.toContain("image_url");
      expect(sent).toContain("The file is not attached");
      expect(sent).toContain(checking.rows[0]?.description ?? "never");
      expect(net.strays).toEqual([]);
    } finally {
      await mock.close();
    }
  });
});

describe("local model offer", () => {
  const LOCAL_OFFER = { providerId: "local", label: "Local model (Ollama or LM Studio)" };
  let mock: Awaited<ReturnType<typeof startOpenAiStyleMock>>;
  beforeEach(async () => {
    mock = await startOpenAiStyleMock();
    mock.on("GET", "/v1/models", { body: modelList(["qwen2.5:7b"]) });
    mock.on("POST", "/v1/chat/completions", { body: chatAnswer(JSON.stringify(statementJson(checking))) });
  });
  /** Nothing here may try Ollama's or LM Studio's own port, or another machine. */
  const net = guardedFetch();
  afterEach(async () => {
    await mock.close();
    expect(net.strays).toEqual([]);
  });
  const localProvider = () => {
    const local = createLocalModelProvider({ secrets: createMemorySecretStore(), fetch: net });
    local.configure({ preset: "custom", address: mock.baseUrl, textModel: "qwen2.5:7b", photoModel: null });
    return local;
  };
  async function localOn() {
    await updateAiSettings(db, { enabled: ["local"], defaultProvider: "local" }, "test");
    return createAiRegistry([localProvider()]);
  }
  const completions = () => mock.requests.filter((r) => r.path === "/v1/chat/completions").length;

  it("offers Read with Local model for a PDF the local reader couldn't read", async () => {
    const unknownLayout: ExtractResult = { kind: "unrecognized", reason: "no table found" };
    const unread = await stagePdf(await renderPdf(checking, LEDGERLINE), async () => unknownLayout);
    const registry = await localOn();
    expect((await reviewWith(registry, unread)).aiOffer).toEqual(LOCAL_OFFER);
    const shortRows: ExtractResult = {
      kind: "rows",
      rows: [row("2026-01-05", "COFFEE", -450n)],
      balances: { periodStart: null, periodEnd: null, beginningCents: 0n, endingCents: -999n, source: "file" },
      warnings: [],
      extractor: "pdfLocal",
    };
    // Another file (the same bytes would find the first batch); its reading is stubbed.
    const off = await stagePdf(await renderPdf(card, LEDGERLINE), async () => shortRows);
    const review = await reviewWith(registry, off);
    expect(review.tieOut.status).toBe("difference");
    expect(review.aiOffer).toEqual(LOCAL_OFFER);
  });

  it("for a scan, says a local model can't read it", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    const registry = await localOn();
    const review = await reviewWith(registry, batchId);
    expect(review.parse).toMatchObject({ ok: false, reason: "imageOnly" });
    expect(review.aiOffer).toEqual({ reason: LOCAL_SCAN_HINT });
  });

  it("a cloud provider is still offered for a scan", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    const registry = await fakeOn(() => statementJson(checking));
    expect((await reviewWith(registry, batchId)).aiOffer).toEqual(OFFER);
  });

  it("after a failed AI reading of a scan, local is offered and refused cleanly", async () => {
    const batchId = await stagePdf(await renderPdf(checking, SCANNED));
    await updateAiSettings(db, { enabled: ["fake"], defaultProvider: "fake" }, "test");
    const registry = createAiRegistry([
      createFakeAiProvider({ answers: () => ({ transactions: "x" }) }),
      localProvider(),
    ]);
    const failed = await reextract(registry, batchId);
    expect(failed.parse).toMatchObject({ ok: false, reason: "aiFailed" });
    await updateAiSettings(db, { enabled: ["fake", "local"], overrides: { statement: "local" } }, "test");
    const before = await reviewWith(registry, batchId);
    expect(before.aiOffer).toEqual(LOCAL_OFFER);
    const auditsBefore = await db.select().from(auditLog).where(eq(auditLog.action, "import.reextract"));
    await expect(reextract(registry, batchId)).rejects.toMatchObject({
      name: "AiTaskError",
      code: "UNSUPPORTED_INPUT",
      message: SCAN_REFUSAL,
    });
    const after = await reviewWith(registry, batchId);
    expect(after.parse).toEqual(before.parse);
    expect(after.rows).toEqual(before.rows);
    const auditsAfter = await db.select().from(auditLog).where(eq(auditLog.action, "import.reextract"));
    expect(auditsAfter).toHaveLength(auditsBefore.length);
    expect(completions()).toBe(0);
  });

  it("the new words speak plainly", () => {
    const texts = [
      LOCAL_SCAN_HINT,
      aiErrorMessage("SERVER_NOT_RUNNING"),
      SCAN_REFUSAL,
      UNREADABLE_PDF,
      TOO_MUCH_TEXT,
      NO_PHOTO_MODEL,
    ];
    for (const text of texts) expect(findRetiredWords(text), text).toEqual([]);
  });
});

describe("parseStatementJson", () => {
  const tx = (amount: string, section: string | null = null, date = "2026-01-05") => ({
    date,
    description: "ROW",
    amount,
    section,
    runningBalance: null,
  });
  const json = (transactions: ReturnType<typeof tx>[]) => ({
    periodStart: "2026-01-01",
    periodEnd: "2026-01-31",
    beginningBalance: "1,000.00",
    endingBalance: null,
    transactions,
  });
  const amounts = (kind: "bank" | "card", transactions: ReturnType<typeof tx>[]) =>
    parseStatementJson(json(transactions), kind).rows.map((r) => r.amountCents);

  it("reads amounts as printed; card sections and a card's printed sign as in the PDF reader", () => {
    expect(amounts("bank", [tx("(12.00)"), tx("1,234.56"), tx("-5.00"), tx("7.50-")])).toEqual([
      -1200n,
      123456n,
      -500n,
      -750n,
    ]);
    const cardRows = [
      tx("45.00", "Purchases and Adjustments"),
      tx("100.00", "Payments and Credits"),
      tx("45.00"),
      tx("-20.00"),
    ];
    expect(amounts("card", cardRows)).toEqual([-4500n, 10000n, -4500n, 2000n]);
    const { balances } = parseStatementJson(json([]), "bank");
    expect(balances).toEqual({
      periodStart: "2026-01-01",
      periodEnd: "2026-01-31",
      beginningCents: 100000n,
      endingCents: null,
      source: "file",
    });
  });

  it("a date that isn't YYYY-MM-DD, or an amount that isn't one, is INVALID_OUTPUT", () => {
    for (const bad of [tx("1.00", null, "2026-02-30"), tx("1.00", null, "01/05/2026"), tx("abc")]) {
      expect(() => parseStatementJson(json([bad]), "bank")).toThrow(
        expect.objectContaining({ code: "INVALID_OUTPUT" }),
      );
    }
  });

  it("the synthetic truth round-trips through statementJson for a bank and a card statement", () => {
    for (const s of [checking, card]) {
      const read = parseStatementJson(statementJson(s), s.kind);
      expect(canonical(read.rows)).toEqual(canonical(s.rows));
      expect(read.balances).toMatchObject({ beginningCents: s.beginningCents, endingCents: s.endingCents });
    }
  });
});

describe("AI category suggestions", () => {
  async function stagedGroups() {
    const batchId = await books.stage(account.id, [
      row("2026-01-05", "NORTHWIND CLOUD 88231", -2500n),
      row("2026-01-06", "NORTHWIND CLOUD 99120", -2500n),
      row("2026-01-07", "CORNER BISTRO", -1800n),
      row("2026-01-08", "ACME STUDIO PAYOUT", 50_000n),
    ]);
    const groups = (await getBatchReview(db, books.companyId, batchId)).groups.map((g) => g.payeeKey);
    return { batchId, groups };
  }

  it("ai suggestions prefill, never apply", async () => {
    const { batchId, groups } = await stagedGroups();
    const [cloud, bistro, acme] = ["NORTHWIND CLOUD", "CORNER BISTRO", "ACME STUDIO"];
    expect(groups.sort()).toEqual([acme, bistro, cloud].sort());
    const prompts: string[] = [];
    const registry = await fakeOn((req: AiRequest<unknown>) => {
      prompts.push(req.prompt);
      expect(req.file).toBeNull();
      return {
        suggestions: [
          { payeeKey: cloud, ledgerName: "Software and Subscriptions", why: "A cloud vendor" },
          { payeeKey: bistro, ledgerName: "Credit Cards Payable", why: "Balance sheet: must be dropped" },
          { payeeKey: acme, ledgerName: "sales revenue", why: "Money in from a client" },
          { payeeKey: "NOT A GROUP", ledgerName: "Advertising", why: "Unknown payee" },
        ],
      };
    });
    const result = await aiSuggester(db, registry, books.companyId, batchId);
    expect(result.providerId).toBe("fake");
    expect(result.providerLabel).toBe("Test provider");
    const software = await books.ledger("54020");
    expect(result.suggestions).toEqual([
      { payeeKey: cloud, ledgerId: software, ledgerName: "Software and Subscriptions", why: "A cloud vendor" },
      {
        payeeKey: acme,
        ledgerId: await books.ledger("41000"),
        ledgerName: "Sales Revenue",
        why: "Money in from a client",
      },
    ]);
    expect(prompts).toHaveLength(1);
    for (const text of [cloud, bistro, acme, "Software and Subscriptions", "-50.00"])
      expect(prompts[0]).toContain(text);
    expect(prompts[0]).not.toContain("Credit Cards Payable");
    expect(prompts[0]).not.toContain("88231");
    const review = await getBatchReview(db, books.companyId, batchId);
    for (const r of review.rows) expect(r.category).toMatchObject({ ledgerId: null, source: null });
    await categorizeGroup(
      db,
      books.companyId,
      batchId,
      { payeeKey: cloud, ledgerId: software, saveRule: false, source: "ai" },
      "test",
    );
    const after = await getBatchReview(db, books.companyId, batchId);
    const sources = after.rows.map((r) => [r.description, r.category.source]);
    expect(sources).toContainEqual(["NORTHWIND CLOUD 88231", "ai"]);
    expect(sources).toContainEqual(["CORNER BISTRO", null]);
    await postBatch(db, books.companyId, batchId, "test");
    const methods = await db
      .select({ description: journalEntries.description, method: journalEntries.categorizationMethod })
      .from(journalEntries)
      .where(eq(journalEntries.importBatchId, batchId));
    expect(methods).toContainEqual({ description: "NORTHWIND CLOUD 99120", method: "ai" });
    expect(await aiRunCount()).toBe(1);
  });

  it("nothing to suggest runs nothing; no provider for suggestions is NO_PROVIDER", async () => {
    const batchId = await books.stage(account.id, [row("2026-01-05", "COFFEE", -450n)]);
    await categorizeGroup(
      db,
      books.companyId,
      batchId,
      { payeeKey: "COFFEE", ledgerId: await books.ledger("54020"), saveRule: false },
      "test",
    );
    const registry = await fakeOn(() => ({ suggestions: [] }));
    expect((await aiSuggester(db, registry, books.companyId, batchId)).suggestions).toEqual([]);
    expect(await aiRunCount()).toBe(0);
    const { batchId: other } = await stagedGroups();
    const none = createAiRegistry([]);
    await expect(aiSuggester(db, none, books.companyId, other)).rejects.toMatchObject({ code: "NO_PROVIDER" });
  });
});
