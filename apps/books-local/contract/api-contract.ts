/**
 * Type-only contract test: what the server sends (books-core's results, as JSON) must be assignable to the JSON
 * types books-ui declares for itself (ruling R3 keeps them separate, so this is the link). Nothing here runs:
 * `npm run typecheck` fails when the two drift apart. books-ui still never imports books-core.
 */
import type {
  addRow,
  aiSuggester,
  aiUsageSummary,
  applyMapping,
  applyMercuryProfile,
  applyRuleToExisting,
  balanceSheet,
  AiTask as CoreAiTask,
  BalancesPatch as CoreBalancesPatch,
  CsvMapping as CoreCsvMapping,
  GroupCategorizeInput as CoreGroupCategorizeInput,
  HeldCorrectionInput as CoreHeldCorrectionInput,
  LegalStructure as CoreLegalStructure,
  MercuryMappingChoice as CoreMercuryMappingChoice,
  MercuryProfileField as CoreMercuryProfileField,
  ProviderId as CoreProviderId,
  ProviderStatus as CoreProviderStatus,
  RowPatch as CoreRowPatch,
  SourceAccountKind as CoreSourceAccountKind,
  TaxClassification as CoreTaxClassification,
  UsState as CoreUsState,
  cashFlowAnalysis,
  categorizeGroup,
  closeChecklist,
  confirmMapping,
  csvPreviewForBatch,
  dashboardMetrics,
  detectCleanupTasks,
  getAiSettings,
  getBatchReview,
  getBusinessProfile,
  getEntryDetail,
  getMercuryConnection,
  getSyncStatus,
  incomeStatement,
  listCompanies,
  listImportBatches,
  listInvoices,
  listJournalEntries,
  listLineEntries,
  listMercuryAccounts,
  listRules,
  listSourceAccounts,
  listTags,
  listTasks,
  listTransactions,
  postBatch,
  postHeldRowAsCorrection,
  previewRule,
  pullMercuryBooks,
  reextractWithAi,
  renameCompany,
  reorderRules,
  ruleFromCategorization,
  saveRule,
  setTransfer,
  shadowComparison,
  stageStatement,
  syncMercury,
  trialBalance,
  undoBatch,
  updateAiSettings,
  updateBusinessProfile,
  updateSourceAccount,
} from "@maslow/books-core";
import type {
  AiProviderId,
  AiProviderStatus,
  AiProviders,
  AiSettings,
  AiTask,
  AiUsageSummary,
  BatchReview,
  BooksPullResult,
  BusinessProfile,
  CategorySuggestions,
  CloseChecklist,
  Company,
  CsvMapping,
  CsvPreview,
  Dashboard,
  EntryDetail,
  GroupCategorizeInput,
  GroupCategorizeResult,
  HeldCorrectionInput,
  HeldCorrectionResult,
  ImportBalancesPatch,
  ImportHistoryRow,
  ImportMappingInput,
  ImportPostResult,
  ImportRowAdded,
  ImportRowInput,
  ImportRowPatch,
  ImportTransferChoice,
  ImportUndoResult,
  ImportUploadResult,
  InvoiceRow,
  JournalRow,
  LedgerNode,
  LegalStructure,
  LineResult,
  ListResult,
  MappingApplied,
  MercuryAccount,
  MercuryChangeApplied,
  MercuryConnection,
  MercuryMappingChoice,
  MercuryProfileApplyResult,
  MercuryProfileField,
  MercuryProfileSuggestion,
  MercurySyncResult,
  MercurySyncStatus,
  Reports,
  Rule,
  RuleApplyResult,
  RulePreview,
  RuleSuggestion,
  ShadowDecisionResult,
  ShadowReport,
  SourceAccount,
  SourceAccountKind,
  TagGroupList,
  Task,
  TaskRefreshResult,
  TaxClassification,
  TransactionRow,
  UsState,
} from "@maslow/books-ui";
import type { z } from "zod";
import type { AiProvidersBody } from "../server/routes/ai.ts";
import type { BalancedNode } from "../server/routes/ledgers.ts";
import type {
  MaskedProfileSuggestion,
  MercuryChangeAppliedBody,
  ShadowDecisionBody,
} from "../server/routes/mercury.ts";
import type { mappingBody, rowAddBody, transferBody } from "../server/schemas.ts";

/** What `JSON.stringify` with the server's replacer (`server/json.ts`) makes of a value's type. */
type Jsonify<T> = T extends bigint
  ? string
  : T extends Date
    ? string
    : T extends string | number | boolean | null | undefined
      ? T
      : T extends readonly (infer U)[]
        ? Jsonify<U>[]
        : T extends object
          ? { [K in keyof T]: Jsonify<T[K]> }
          : T;

type Served<F extends (...args: never[]) => Promise<unknown>> = Jsonify<Awaited<ReturnType<F>>>;
type Assignable<From, To> = [From] extends [To] ? true : false;
type Expect<T extends true> = T;
/** Both ways: a field neither side may drop or retype, even where extra properties would pass `Assignable`. */
type Same<A, B> = Assignable<A, B> extends true ? Assignable<B, A> : false;
type ServedCompany = Served<typeof listCompanies>[number];

/** One entry per response shape; a `false` here is a type error. */
export type ApiContract = [
  Expect<Assignable<Served<typeof listCompanies>, Company[]>>,
  Expect<Same<ServedCompany["taxesFiledThrough"], Company["taxesFiledThrough"]>>,
  Expect<Same<ServedCompany["isDemo"], Company["isDemo"]>>,
  Expect<Same<ServedCompany["onboardedAt"], Company["onboardedAt"]>>,
  // POST /companies and PUT /companies/:id/name answer with one company.
  Expect<Assignable<Served<typeof renameCompany>, Company>>,
  Expect<Assignable<Served<typeof getBusinessProfile>, BusinessProfile>>,
  Expect<Assignable<Served<typeof updateBusinessProfile>, BusinessProfile>>,
  // The option lists are written out on both sides: neither may gain or lose a value alone.
  Expect<Same<CoreLegalStructure, LegalStructure>>,
  Expect<Same<CoreTaxClassification, TaxClassification>>,
  Expect<Same<CoreUsState, UsState>>,
  Expect<Assignable<Served<typeof listSourceAccounts>, SourceAccount[]>>,
  Expect<Assignable<Served<typeof updateSourceAccount>, SourceAccount>>,
  Expect<Same<Served<typeof listSourceAccounts>[number], SourceAccount>>,
  Expect<Same<CoreSourceAccountKind, SourceAccountKind>>,
  Expect<Assignable<Served<typeof listTransactions>, ListResult<TransactionRow>>>,
  Expect<Assignable<Served<typeof getEntryDetail>, EntryDetail>>,
  Expect<Assignable<Served<typeof listJournalEntries>, ListResult<JournalRow>>>,
  Expect<Assignable<Served<typeof listLineEntries>, LineResult>>,
  Expect<Assignable<Served<typeof dashboardMetrics>, Dashboard>>,
  Expect<Assignable<Served<typeof listTasks>, Task[]>>,
  Expect<Assignable<Served<typeof detectCleanupTasks>, TaskRefreshResult>>,
  Expect<Assignable<Served<typeof closeChecklist>, CloseChecklist>>,
  Expect<Assignable<Served<typeof listInvoices>, InvoiceRow[]>>,
  Expect<Assignable<Served<typeof listTags>, TagGroupList>>,
  Expect<Assignable<Served<typeof balanceSheet>, Reports["balance-sheet"]["result"]>>,
  Expect<Assignable<Served<typeof incomeStatement>, Reports["profit-and-loss"]["result"]>>,
  Expect<Assignable<Served<typeof cashFlowAnalysis>, Reports["cash-flow"]["result"]>>,
  Expect<Assignable<Served<typeof trialBalance>, Reports["trial-balance"]["result"]>>,
  Expect<Assignable<Jsonify<BalancedNode[]>, LedgerNode[]>>,
  // Categorization rules (Plan 3 Task 7).
  Expect<Same<Served<typeof listRules>[number], Rule>>,
  Expect<Same<Served<typeof saveRule>, Rule>>,
  Expect<Same<Served<typeof reorderRules>, Rule[]>>,
  Expect<Same<Served<typeof previewRule>, RulePreview>>,
  Expect<Same<Served<typeof applyRuleToExisting>, RuleApplyResult>>,
  Expect<Same<Served<typeof ruleFromCategorization>, RuleSuggestion>>,
  Expect<Same<Served<typeof categorizeGroup>, GroupCategorizeResult>>,
  // Mercury connection (Plan 3 Task 8): GET /mercury/connection and every token write answer with it.
  Expect<Same<Served<typeof getMercuryConnection>, MercuryConnection>>,
  // Fill from Mercury (Task 9): the route masks the suggestion's EIN and adds its token.
  Expect<Same<Jsonify<MaskedProfileSuggestion>, MercuryProfileSuggestion>>,
  Expect<Same<Served<typeof applyMercuryProfile>, MercuryProfileApplyResult>>,
  Expect<Same<CoreMercuryProfileField, MercuryProfileField>>,
  // Mercury account mapping (Task 10): every accounts route answers with these views.
  Expect<Same<Served<typeof listMercuryAccounts>[number], MercuryAccount>>,
  Expect<Same<Served<typeof confirmMapping>, MercuryAccount>>,
  Expect<Same<CoreMercuryMappingChoice, MercuryMappingChoice>>,
  // Daily sync (Task 12): POST /mercury/sync, GET /mercury/sync/status, and applying a change Mercury made.
  Expect<Same<Served<typeof syncMercury>, MercurySyncResult>>,
  Expect<Same<Served<typeof getSyncStatus>, MercurySyncStatus>>,
  Expect<Same<Jsonify<MercuryChangeAppliedBody>, MercuryChangeApplied>>,
  // Shadow comparison (Task 13): the report, the owner's decisions and a manual Books pull.
  Expect<Same<Served<typeof shadowComparison>, ShadowReport>>,
  Expect<Same<Jsonify<ShadowDecisionBody>, ShadowDecisionResult>>,
  Expect<Same<Served<typeof pullMercuryBooks>, BooksPullResult>>,
  // AI providers (Task 17): the list with the settings, a settings write, "Check again" and usage.
  Expect<Same<Jsonify<AiProvidersBody>, AiProviders>>,
  Expect<Same<Served<typeof updateAiSettings>, AiSettings>>,
  Expect<Same<Served<typeof getAiSettings>, AiSettings>>,
  Expect<Same<Jsonify<CoreProviderStatus>, AiProviderStatus>>,
  Expect<Same<Served<typeof aiUsageSummary>, AiUsageSummary[]>>,
  Expect<Same<CoreProviderId, AiProviderId>>,
  Expect<Same<CoreAiTask, AiTask>>,
  // Statement import (Tasks 22–23): upload, history, the review (with its AI offer and attempt note) and its writes.
  Expect<Same<Served<typeof stageStatement>, ImportUploadResult>>,
  Expect<Same<Served<typeof listImportBatches>, ImportHistoryRow[]>>,
  Expect<Same<Served<typeof getBatchReview>, BatchReview>>,
  Expect<Same<Served<typeof reextractWithAi>, BatchReview>>,
  Expect<Same<Served<typeof csvPreviewForBatch>, CsvPreview>>,
  Expect<Same<Served<typeof applyMapping>, MappingApplied>>,
  Expect<Same<Served<typeof addRow>, ImportRowAdded>>,
  Expect<Same<Served<typeof postHeldRowAsCorrection>, HeldCorrectionResult>>,
  Expect<Same<Served<typeof postBatch>, ImportPostResult>>,
  Expect<Same<Served<typeof undoBatch>, ImportUndoResult>>,
  Expect<Same<Served<typeof aiSuggester>, CategorySuggestions>>,
  // What the UI sends for them (the routes' zod bodies parse into these core inputs).
  Expect<Same<Jsonify<CoreCsvMapping>, CsvMapping>>,
  Expect<Same<Jsonify<CoreBalancesPatch>, ImportBalancesPatch>>,
  Expect<Same<Jsonify<CoreRowPatch>, ImportRowPatch>>,
  Expect<Same<Jsonify<CoreGroupCategorizeInput>, GroupCategorizeInput>>,
  Expect<Same<Jsonify<CoreHeldCorrectionInput>, HeldCorrectionInput>>,
  // The other import bodies: what the route's zod schema reads as JSON, and what the core function takes.
  Expect<Same<z.input<typeof rowAddBody>, ImportRowInput>>,
  Expect<Same<Jsonify<Parameters<typeof addRow>[3]>, ImportRowInput>>,
  Expect<Same<z.input<typeof transferBody>, ImportTransferChoice>>,
  Expect<Same<Jsonify<Parameters<typeof setTransfer>[4]>, ImportTransferChoice>>,
  Expect<Same<z.input<typeof mappingBody>, ImportMappingInput>>,
  Expect<Same<Jsonify<{ mapping: CoreCsvMapping; saveProfile: boolean }>, ImportMappingInput>>,
];
