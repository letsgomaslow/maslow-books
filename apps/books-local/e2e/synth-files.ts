// The e2e specs' statements, receipts and fake-AI answers, made by books-core's synthetic generators (every name and
// number is fictional). Only the pure `synth/` modules are imported, so no database code loads in the Playwright runner.
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { formatCents } from "../../../packages/books-core/src/money.ts";
import { SCANNED, SUMMIT } from "../../../packages/books-core/src/synth/banks.ts";
import { renderCsv } from "../../../packages/books-core/src/synth/csv.ts";
import { generateActivity, type SynthStatement } from "../../../packages/books-core/src/synth/ledger.ts";
import { renderOfx } from "../../../packages/books-core/src/synth/ofx.ts";
import { renderPdf } from "../../../packages/books-core/src/synth/pdf.ts";
import { renderReceipt, type SynthReceipt } from "../../../packages/books-core/src/synth/receipts.ts";
import { fakeAiResponses } from "../../../packages/books-core/src/synth/variants.ts";

/** A file as Playwright's `setInputFiles` takes it. */
export interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** The books' first day: the first statement month starts here (typed as the books start date in onboarding). */
export const BOOKS_START = "2026-01-01";
export const CHECKING_NAME = "Everyday Checking";
export const CARD_NAME = "Summit Card";

const SEED = 28;
const COFFEE = "Corner Bistro";

/** Two months of checking and card activity: the card payment appears on both sides each month. */
function activity(): { checking: SynthStatement[]; card: SynthStatement[] } {
  const ledger = generateActivity({
    seed: SEED,
    start: BOOKS_START,
    months: 2,
    accounts: [
      { key: "checking", kind: "checking", openingCents: 1_250_000n },
      { key: "card", kind: "creditCard", openingCents: 54_321n },
    ],
  });
  const of = (key: string): SynthStatement[] => ledger.accounts.find((a) => a.key === key)?.statements ?? [];
  return { checking: of("checking"), card: of("card") };
}

const coffeeCents = (s: SynthStatement): bigint =>
  s.rows.filter((r) => r.description === COFFEE).reduce((sum, r) => sum - r.amountCents, 0n);

export interface StatementFiles {
  /** January checking, CSV layout `chase-like`. */
  checkingCsv: UploadFile;
  /** The same January checking as the bank's QuickBooks file (1.x, CRLF line ends), account id ending 5678. */
  checkingQbo: UploadFile;
  /** January card statement, PDF layout 3 (Summit Rewards Card). */
  cardPdf: UploadFile;
  /** February checking as a scan (no text layer); the fake AI provider reads it from `aiDir`. */
  scannedPdf: UploadFile;
  truth: { checking: SynthStatement; card: SynthStatement; scanned: SynthStatement };
  /** What the two January files spent at Corner Bistro (positive cents), and on the checking file alone. */
  coffee: { checkingCents: bigint; bothCents: bigint };
}

/** The statements the onboarding, dedupe, rule and scan specs upload. */
export async function statementFiles(): Promise<StatementFiles> {
  const { checking, card } = activity();
  const [jan, feb] = checking;
  const [cardJan] = card;
  if (!jan || !feb || !cardJan) throw new Error("the generator made fewer than two months");
  const buffer = (bytes: Uint8Array): Buffer => Buffer.from(bytes);
  return {
    checkingCsv: {
      name: "everyday-checking-2026-01.csv",
      mimeType: "text/csv",
      buffer: buffer(renderCsv(jan, "chase-like")),
    },
    checkingQbo: {
      name: "everyday-checking-2026-01.qbo",
      mimeType: "application/vnd.intu.qbo",
      buffer: buffer(renderOfx(jan, { version: "1", crlf: true, acctId: "000012345678" })),
    },
    cardPdf: {
      name: "summit-card-2026-01.pdf",
      mimeType: "application/pdf",
      buffer: buffer(await renderPdf(cardJan, { ...SUMMIT, accountMask: "••4321" })),
    },
    scannedPdf: {
      name: "everyday-checking-2026-02-scan.pdf",
      mimeType: "application/pdf",
      buffer: buffer(await renderPdf(feb, SCANNED)),
    },
    truth: { checking: jan, card: cardJan, scanned: feb },
    coffee: { checkingCents: coffeeCents(jan), bothCents: coffeeCents(jan) + coffeeCents(cardJan) },
  };
}

/** `1,234.56` for positive cents, as the reports print it. */
export const money = (cents: bigint): string => formatCents(cents);

type Answerable = { file: UploadFile; statement: SynthStatement } | { file: UploadFile; receipt: SynthReceipt };

/** Writes the generator's truth as the fake AI provider's answer for each file (`<aiDir>/<sha256>.json`). */
export async function writeFakeAnswers(aiDir: string, items: readonly Answerable[]): Promise<void> {
  await mkdir(aiDir, { recursive: true });
  const answers = fakeAiResponses(
    items.map((i) =>
      "statement" in i
        ? { bytes: i.file.buffer, statement: i.statement }
        : { bytes: i.file.buffer, receipt: i.receipt },
    ),
  );
  for (const [sha, answer] of answers) {
    await writeFile(join(aiDir, `${sha}.json`), JSON.stringify(answer));
  }
}

/** The fake AI provider's answer to every request with no file and this schema (`<aiDir>/<schemaName>.json`). */
export async function writeSchemaAnswer(aiDir: string, schemaName: string, value: unknown): Promise<void> {
  await mkdir(aiDir, { recursive: true });
  await writeFile(join(aiDir, `${schemaName}.json`), JSON.stringify(value));
}

export const sha256 = (file: UploadFile): string => createHash("sha256").update(file.buffer).digest("hex");

/** One receipt for one purchase: about 8% tax, the rest one line item. */
export function receiptFor(merchant: string, date: string, totalCents: bigint): SynthReceipt {
  const taxCents = (totalCents * 2n) / 27n;
  return {
    merchant,
    date,
    lineItems: [{ label: "Purchase", amountCents: totalCents - taxCents }],
    taxCents,
    totalCents,
  };
}

/** A receipt rendered as a PNG photo or a PDF. */
export async function receiptFile(receipt: SynthReceipt, as: "png" | "pdf", name: string): Promise<UploadFile> {
  const bytes = await renderReceipt(receipt, as);
  return { name, mimeType: as === "png" ? "image/png" : "application/pdf", buffer: Buffer.from(bytes) };
}
