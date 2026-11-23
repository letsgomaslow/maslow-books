import { type AiStatementContext, aiStatementExtractor } from "../ai/statement.ts";
import type { Extract, ExtractResult, StatementKind } from "../types.ts";
import { extractStatementPdf } from "./extract.ts";

/** A way to read a statement PDF into rows. The local one is offered by default; AI only when the user asks. */
export interface StatementExtractor {
  id: "pdfLocal" | "ai";
  label: string;
  usesAi: boolean;
  extract(bytes: Uint8Array, ctx: { kind: StatementKind; fileName: string }): Promise<ExtractResult>;
}

/** Reads the PDF on this computer with pdf.js and layout heuristics: no network, no AI. */
export const localPdfExtractor: StatementExtractor = {
  id: "pdfLocal",
  label: "Read on this computer",
  usesAi: false,
  extract: (bytes, ctx) => extractStatementPdf(bytes, ctx.kind),
};

/** The statement extractors on offer: the local one, and with an AI context (on request only) the AI extractor. */
export function statementExtractors(ai?: AiStatementContext): StatementExtractor[] {
  return ai ? [localPdfExtractor, aiStatementExtractor(ai)] : [localPdfExtractor];
}

/** The local PDF extractor in the staging pipeline's shape (`stageStatement`'s `extract`). */
export const localPdfExtract: Extract = (bytes, ctx) =>
  localPdfExtractor.extract(bytes, { kind: ctx.statementKind, fileName: ctx.fileName });
