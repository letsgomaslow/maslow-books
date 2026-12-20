import {
  assertIsoDate,
  CATEGORIZATION_METHODS,
  ENTITY_TYPES,
  SOURCE_ACCOUNT_KINDS,
  TAX_FORMS,
  TIN_TYPES,
} from "@maslow/books-core";
import { z } from "zod";

const INT64_MAX = 2n ** 63n - 1n;

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    assertIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

/** `YYYY-MM-DD`, a real calendar date. */
export const isoDate = z.string().refine(isRealDate, "expected a date as YYYY-MM-DD");

/** An integer cent amount as a string (`"-123450"`), converted to bigint; must fit a Postgres bigint. */
export const cents = z
  .string()
  .regex(/^-?\d+$/, "expected an integer string of cents")
  .transform((v) => BigInt(v))
  .refine((v) => v <= INT64_MAX && v >= -INT64_MAX, "amount out of range");

const nonNegativeInt = z
  .string()
  .regex(/^\d+$/, "expected a non-negative integer")
  .transform(Number)
  .refine(Number.isSafeInteger, "integer out of range");

const bool = z.enum(["true", "false"]).transform((v) => v === "true");

const csv = <T extends z.ZodType<unknown, string>>(item: T) =>
  z
    .string()
    .transform((v) => v.split(",").filter((s) => s.length > 0))
    .pipe(z.array(item));

export const paging = { limit: nonNegativeInt.optional(), offset: nonNegativeInt.optional() };

export const transactionQuery = z.object({
  tab: z.enum(["all", "bank", "card"]).optional(),
  review: z.enum(["reviewed", "unreviewed"]).optional(),
  badges: csv(z.enum(["auto", "rule", "manual", "matched", "uncategorized"])).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  ledgerId: z.string().min(1).optional(),
  sourceAccountId: z.string().min(1).optional(),
  batchId: z.string().min(1).optional(),
  search: z.string().optional(),
  minCents: cents.optional(),
  maxCents: cents.optional(),
  sort: z.enum(["dateDesc", "dateAsc", "amountDesc", "amountAsc"]).optional(),
  /** `tags=<id,id>`: rows carrying any of these tags (books-core's `tagIds`). */
  tags: csv(z.string().min(1)).optional(),
  ...paging,
});

export const journalQuery = z.object({
  creationSources: csv(z.string().min(1)).optional(),
  ledgerType: z.enum(["asset", "liability", "equity", "revenue", "expense"]).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  ...paging,
});

export const lineQuery = z.object({
  from: isoDate,
  to: isoDate,
  ledgerId: z.string().min(1).optional(),
  includeDescendants: bool.optional(),
  cashMovement: bool.optional(),
  ...paging,
});

export const reportQuery = z.object({
  start: isoDate,
  end: isoDate,
  period: z.enum(["monthly", "quarterly", "yearly", "total"]),
  asOf: isoDate.optional(),
});

export const trialBalanceQuery = z.object({ asOf: isoDate });
export const dashboardQuery = z.object({ from: isoDate, to: isoDate, compare: z.literal("sameDays").optional() });
export const dateQuery = z.object({ date: isoDate });
export const dateBody = z.object({ date: isoDate });
const profileText = z.string().nullable().optional();

/**
 * `PUT /business-profile`: any subset of fields; null or blank clears one. Only types are checked here: formats
 * and allowed values are the engine's (`ProfileFieldError`, also a 400 naming the field). Unknown keys are stripped.
 */
export const businessProfileBody = z.object({
  legalName: profileText,
  tradeName: profileText,
  legalStructure: profileText,
  taxClassification: profileText,
  ein: profileText,
  duns: profileText,
  formationState: profileText,
  dateFormed: profileText,
  registeredStates: z.array(z.string()).optional(),
  naicsCode: profileText,
  addressStreet: profileText,
  addressCity: profileText,
  addressState: profileText,
  addressZip: profileText,
});

/** A business name: trimmed, 1–120 characters. */
const companyName = z.string().trim().min(1, "Enter a business name").max(120, "Use at most 120 characters");
export const companyCreateBody = z.object({ name: companyName, booksStartDate: isoDate });
export const companyRenameBody = z.object({ name: companyName });
/** `PUT /companies/:id/books-start-date`: the first day the books cover. */
export const booksStartDateBody = z.object({ date: isoDate }).strict();
/** `POST /companies/demo`: open the demo business, or (`reset`) delete it and build it again. */
export const demoBody = z.object({ reset: z.boolean().optional() }).strict();

const accountName = z.string().trim().min(1, "Enter an account name").max(120, "Use at most 120 characters");
const last4 = z.string().regex(/^\d{4}$/, "Last 4 must be exactly 4 digits");
/** In statement terms: the bank balance, or the amount owed on a card or loan. */
const openingBalance = z.object({ date: isoDate, amountCents: cents });
export const sourceAccountCreateBody = z.object({
  name: accountName,
  kind: z.enum(SOURCE_ACCOUNT_KINDS),
  institution: z.string().max(120).optional(),
  last4: last4.optional(),
  openingBalance: openingBalance.optional(),
});
/** The kind (and so the ledger's account type) is not editable; null clears institution, last 4 or the opening balance. */
export const sourceAccountUpdateBody = z.object({
  name: accountName.optional(),
  institution: z.string().max(120).nullable().optional(),
  last4: last4.nullable().optional(),
  archived: z.boolean().optional(),
  openingBalance: openingBalance.nullable().optional(),
});

/** A rule's match: words to look for, plus optional direction, account and absolute-amount bounds (cents strings). */
const ruleMatch = z.object({
  descriptionContains: z.array(z.string().max(120)).max(50),
  direction: z.enum(["in", "out"]).optional(),
  sourceAccountId: z.string().min(1).optional(),
  minCents: cents.optional(),
  maxCents: cents.optional(),
});
export const ruleBody = z.object({
  name: z.string().trim().max(120, "Use at most 120 characters"),
  priority: z.number().int().optional(),
  enabled: z.boolean().optional(),
  match: ruleMatch,
  ledgerId: z.string().min(1),
});
export const rulePreviewBody = z.object({ match: ruleMatch });
export const ruleReorderBody = z.object({ ids: z.array(z.string().min(1)) });
export const groupCategorizeBody = z.object({
  payeeKey: z.string().min(1),
  ledgerId: z.string().min(1),
  saveRule: z.boolean(),
  /** `ai` when the user applied an AI suggestion as offered (recorded `categorization_method 'ai'`). */
  source: z.enum(["user", "ai"]).optional(),
});

/** `PUT /taxes-filed-through`: the date is required; `null` clears it. */
export const taxesFiledBody = z.object({ date: isoDate.nullable() });
export const taskListQuery = z.object({ status: z.enum(["open", "resolved", "dismissed"]).optional() });
export const taskPatchBody = z.object({ status: z.enum(["open", "resolved", "dismissed"]) });
export const refreshBody = z.object({ asOf: isoDate.optional() }).default({});
export const invoiceQuery = z.object({
  status: z.string().min(1).optional(),
  customerId: z.string().min(1).optional(),
  /** `true`: only invoices open for a payment (the invoice picker when matching a deposit). */
  open: bool.optional(),
});
/** `GET /invoices/unmatched-deposits`: the deposit dates to look at. */
export const unmatchedDepositsQuery = z.object({ from: isoDate.optional(), to: isoDate.optional() });
/** `GET /invoices/:invoiceId/match-preview`: the deposit whose match is previewed. */
export const matchPreviewQuery = z.object({ bankTransactionId: z.string().min(1) });
/** `POST /invoices/:invoiceId/payments`: the deposit, and a revenue ledger for invoice lines that have none. */
export const invoiceMatchBody = z
  .object({ bankTransactionId: z.string().min(1), ledgerForUnmapped: z.string().min(1).optional() })
  .strict();

/** `GET /card-payments` and its CSV: open tasks only (the default), or every status. */
export const cardPaymentsQuery = z.object({ status: z.enum(["open", "all"]).optional() });
/** `POST /card-payments/preview` and `/paid`: the tasks, the card they paid, and a correction date for closed ones. */
export const cardPaidBody = z
  .object({
    taskIds: z.array(z.string().min(1)).min(1),
    cardSourceAccountId: z.string().min(1),
    correctionDate: isoDate.optional(),
  })
  .strict();

const split = z.object({
  ledgerId: z.string().min(1),
  amountCents: cents,
  memo: z.string().optional(),
  tagIds: z.array(z.string().min(1)).optional(),
});
export const categorizationBody = z.object({ splits: z.array(split).min(1) });
/** `POST /entries/:entryId/categorization/restore`: the prior state a `PUT` returned. */
export const categorizationSnapshotBody = z.object({
  entryId: z.string().min(1),
  splits: z.array(split).min(1),
  method: z.enum(CATEGORIZATION_METHODS).nullable(),
  reviewStatus: z.enum(["reviewed", "unreviewed"]),
});
/** `POST /entries/categorize`: the owner's pick for a group of rows ("Always do this" makes a rule). */
export const categorizeEntriesBody = z.object({
  entryIds: z.array(z.string().min(1)).min(1),
  ledgerId: z.string().min(1),
  makeRule: z.boolean(),
});
/** `POST /entries/categorize/undo`: what `POST /entries/categorize` answered. */
export const categorizeUndoBody = z.object({
  prior: z.array(categorizationSnapshotBody).min(1),
  ruleId: z.string().min(1).nullable(),
});

/** `POST /tag-groups` and `PATCH /tag-groups/:id`. */
export const tagGroupBody = z.object({ name: z.string() }).strict();

/** A tag's group: an id, or `null` for none (the list's "ungrouped" bucket is never a group id). */
const tagGroupId = z.string().min(1).nullable();

export const tagCreateBody = z.object({ name: z.string(), groupId: tagGroupId }).strict();

export const tagPatchBody = z
  .object({ name: z.string().optional(), groupId: tagGroupId.optional(), enabled: z.boolean().optional() })
  .strict();

/** The most tags one `POST /entries/tags` may add (and, separately, remove). */
export const MAX_TAGS_PER_CHANGE = 10;

/** `POST /entries/tags`: tags only. Any other key (a ledger, splits, an amount) is refused, never ignored. */
export const entryTagsBody = z
  .object({
    entryIds: z.array(z.string().min(1)).min(1),
    add: z.array(z.string().min(1)).max(MAX_TAGS_PER_CHANGE).optional(),
    remove: z.array(z.string().min(1)).max(MAX_TAGS_PER_CHANGE).optional(),
  })
  .strict();

export const reviewBody = z.object({
  entryIds: z.array(z.string().min(1)).min(1),
  status: z.enum(["reviewed", "unreviewed"]),
});

const line = z.object({ ledgerId: z.string().min(1), amountCents: cents, memo: z.string().optional() });
const entryFields = {
  date: isoDate,
  description: z.string(),
  reviewStatus: z.enum(["reviewed", "unreviewed"]).optional(),
};
export const manualEntryBody = z.object({ ...entryFields, lines: z.array(line) });
export const manualEntryUpdateBody = z.object({
  ...entryFields,
  lines: z.array(line.extend({ tagIds: z.array(z.string().min(1)).optional() })),
});

export const correctionBody = z.object({
  correctsEntryId: z.string().min(1),
  date: isoDate.optional(),
  lines: z.array(line),
  note: z.string().min(1),
});

const ledgerFields = {
  name: z.string().min(1),
  type: z.enum(["asset", "liability", "equity", "revenue", "expense"]),
  subType: z.string().min(1),
  normalSide: z.enum(["debit", "credit"]),
  parentKey: z.string().min(1).optional(),
  reportCashFlow: z.boolean().optional(),
};
export const ledgerCreateBody = z.object({
  sortCode: z.string().min(1),
  ...ledgerFields,
  financialAccountType: z.string().min(1).optional(),
  openingBalanceCents: cents.optional(),
});
/**
 * Editing the opening balance and the account type (Bank vs Card tab, and what the card-payment detector sees,
 * even for closed-period rows) waits for Plan 3: like any unknown field, they are stripped here.
 */
export const ledgerUpdateBody = z.object(ledgerFields).partial();

/** Parses `data` or throws a ZodError (mapped to HTTP 400 by the error handler). */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const result = schema.safeParse(data);
  if (!result.success) throw result.error;
  return result.data;
}

/** The pasted Mercury token; checked (and never echoed) by books-core. */
export const mercuryTokenBody = z.object({ token: z.string().max(2000) });

/** The Business details fields Mercury can fill in (`POST /mercury/profile-suggestion/apply`). */
export const mercuryApplyBody = z.object({
  fields: z
    .array(z.enum(["legalName", "tradeName", "ein", "addressStreet", "addressCity", "addressState", "addressZip"]))
    .max(7),
  renameCompany: z.boolean(),
  einToken: z.string().max(200).nullish(),
});

/** `PUT /mercury/accounts/:id/mapping`: an existing source account, a new one, or "Don't sync". */
export const mercuryMappingBody = z.union([
  z.object({ sourceAccountId: z.string().min(1) }).strict(),
  z.object({ create: z.object({ name: z.string(), kind: z.enum(SOURCE_ACCOUNT_KINDS) }).strict() }).strict(),
  z.object({ ignore: z.literal(true) }).strict(),
]);

/** `GET /mercury/comparison`. */
export const comparisonQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
  filter: z.enum(["all", "disagree", "agree", "mercuryOnly"]).optional(),
});
/** `POST /mercury/books-pull`: the window, by default the synced one (sync start − 14 days to today). */
export const booksPullBody = z.object({ from: isoDate.optional(), to: isoDate.optional() }).default({});

/** `POST /mercury/statements/load`: the first day whose statements load, by default the books start date. */
export const statementsLoadBody = z.object({ since: isoDate.optional() }).default({});

/**
 * Reconciliation dates are plain text here: books-core refuses one that isn't a real date, or that no period of the
 * account ends on, with `INVALID_DATE` (400), in its own words for each case.
 */
const reconcileDate = z.string().min(1).max(32);

/** `GET /reconciliation/:sourceAccountId?year=`. */
export const reconcileYearQuery = z.object({ year: z.coerce.number().int().min(1).max(9999) });
/** `GET …/register?end=`, `GET …/differences?end=` and `DELETE …/reconciled?end=`. */
export const reconcileEndQuery = z.object({ end: reconcileDate });
/** `PUT /reconciliation/:sourceAccountId/statement`: a typed balance in natural terms; null clears it. */
export const reconcileStatementBody = z.object({ endDate: reconcileDate, endingCents: cents.nullable() }).strict();
/** `POST /reconciliation/:sourceAccountId/reconciled`. */
export const reconcileMarkBody = z.object({ endDate: reconcileDate }).strict();

/** The pasted AI provider key; checked (and never echoed) by books-core. */
export const aiKeyBody = z.object({ key: z.string().max(2000) });

/** `POST /api/ai/providers/:id/test`: the business the test run is recorded against (the UI's current one). */
export const aiTestRunBody = z.object({ companyId: z.string().min(1) });

/** `GET /api/ai/usage`. */
export const aiUsageQuery = z.object({ since: isoDate.optional() });

// ---- Statement import (Plan 3 Task 22) ----

/** `POST /imports?sourceAccountId&kind`: the account and what the user said the file is. */
export const importUploadQuery = z.object({
  sourceAccountId: z.string().min(1),
  kind: z.enum(["bank", "card"]),
});
export const importHistoryQuery = z.object({
  sourceAccountId: z.string().min(1).optional(),
  status: z.enum(["staged", "posted", "discarded", "undone"]).optional(),
});

/** A 0-based CSV column (the parser reads at most 64). */
const column = z.number().int().min(0).max(63);
const amountMapping = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("signed"), column }),
  z.object({ mode: z.literal("debitCredit"), debit: column, credit: column }),
  z.object({
    mode: z.literal("amountWithType"),
    column,
    typeColumn: column,
    debitWords: z.array(z.string().max(40)).max(20),
  }),
]);
export const csvMappingSchema = z.object({
  headerRow: z.number().int().min(-1).max(100_000),
  date: column,
  description: z.array(column).min(1).max(8),
  amount: amountMapping,
  balance: column.nullable(),
  reference: column.nullable(),
  dateFormat: z.enum(["YYYY-MM-DD", "MM/DD/YYYY", "DD/MM/YYYY", "M/D/YY", "D/M/YY", "DD-Mon-YYYY", "Mon DD, YYYY"]),
  signConvention: z.enum(["moneyInPositive", "moneyOutPositive"]),
  decimal: z.enum([".", ","]),
});
export const mappingBody = z.object({ mapping: csvMappingSchema, saveProfile: z.boolean() });

/** `PUT /imports/:batchId/balances`: only the fields that change; null clears one. */
export const balancesBody = z.object({
  periodStart: isoDate.nullable().optional(),
  periodEnd: isoDate.nullable().optional(),
  beginningCents: cents.nullable().optional(),
  endingCents: cents.nullable().optional(),
});
const rowText = z.string().trim().min(1, "Enter a description").max(500);
export const rowPatchBody = z.object({
  date: isoDate.optional(),
  description: rowText.optional(),
  amountCents: cents.optional(),
  excluded: z.boolean().optional(),
  decision: z.enum(["post", "skip"]).optional(),
  ledgerId: z.string().min(1).nullable().optional(),
});
export const rowAddBody = z.object({ date: isoDate, description: rowText, amountCents: cents });
export const transferBody = z.object({ counterpartId: z.string().min(1).nullable() });
export const heldCorrectionBody = z.object({
  ledgerId: z.string().min(1),
  note: z.string().trim().min(1, "Say why it is corrected").max(500),
  date: isoDate.optional(),
  ignoreDuplicate: z.boolean().optional(),
});

// ---- Receipts ----

export const receiptListQuery = z.object({
  status: z.enum(["extracting", "needsReview", "matched", "dismissed"]).optional(),
});
/** `PUT /receipts/:id`: the owner's own figures; only the fields sent change (`taxCents: null` clears the tax). */
export const receiptFieldsBody = z.object({
  merchant: z.string().max(200).optional(),
  date: isoDate.optional(),
  totalCents: cents.optional(),
  taxCents: cents.nullable().optional(),
});
export const receiptAttachBody = z.object({ entryId: z.string().min(1) });

/** A tax year in a query string (`2026`). */
const taxYear = z
  .string()
  .regex(/^\d{4}$/, "expected a year as YYYY")
  .transform(Number);

/** `GET /tax/catalog` and `GET /tax/mapping`: which form, for which tax year. */
export const taxQuery = z.object({ form: z.enum(TAX_FORMS), year: taxYear });

/** `GET /tax/summary` and `/tax/summary.csv`: the tax year, and the form (default: the business profile's). */
export const taxSummaryQuery = z.object({ year: taxYear, form: z.enum(TAX_FORMS).optional() });

/**
 * `PUT /tax/mapping`: a ledger's line for one tax year, or every year (`taxYear` null); `lineKey` null clears it. An
 * every-year line also clears the years' own choices it applies to, in the same transaction.
 */
export const taxMappingBody = z.object({
  ledgerId: z.string().min(1),
  form: z.enum(TAX_FORMS),
  taxYear: z.number().int().min(1000).max(9999).nullable(),
  lineKey: z.string().min(1).nullable(),
});

/** `GET /tax/estimated`, `/tax/money` and `/tax/money/settings`: the tax year (default: the one Home shows today). */
export const taxMoneyQuery = z.object({ year: taxYear.optional() });

/**
 * `PUT /tax/money/settings`: only the fields sent change; `null` clears one (an amount of `null` clears that
 * installment). Ranges and the account's kind are the engine's (`TaxMoneyFieldError`, a 400 naming the field).
 */
export const taxMoneySettingsBody = z.object({
  taxYear: z.number().int().min(1000).max(9999),
  taxAccountId: z.string().min(1).nullable().optional(),
  rateBasisPoints: z.number().nullable().optional(),
  accountantName: z.string().max(60).nullable().optional(),
  amounts: z
    .array(z.object({ installment: z.literal([1, 2, 3, 4]), amountCents: cents.nullable() }))
    .max(4)
    .optional(),
});

/** `PUT /tax/money/paid`: marks an installment paid on a date, or clears the mark with `null`. */
export const taxMoneyPaidBody = z.object({
  taxYear: z.number().int().min(1000).max(9999),
  installment: z.literal([1, 2, 3, 4]),
  paidOn: isoDate.nullable(),
});

/** `GET /contractors` and `GET /payees/candidates`: the tax year. */
export const yearQuery = z.object({ year: taxYear });

const payeeText = z.string().max(400).nullable().optional();

/**
 * `POST /payees` and `PUT /payees/:id`: only types here; formats are the engine's (`PayeeFieldError`, a 400 naming the
 * field; `INVALID_TIN` never echoes the TIN). Optional fields left out keep their value (on create: defaults);
 * `tin` undefined keeps it, null clears it. `aliasKeys` replaces the payee's keys. Unknown keys are stripped.
 */
export const payeeBody = z.object({
  name: z.string().max(400),
  is1099: z.boolean(),
  entityType: z.enum(ENTITY_TYPES).nullable().optional(),
  legalServices: z.boolean().optional(),
  tinType: z.enum(TIN_TYPES).nullable().optional(),
  tin: payeeText,
  w9ReceivedOn: payeeText,
  addressStreet: payeeText,
  addressCity: payeeText,
  addressState: payeeText,
  addressZip: payeeText,
  email: payeeText,
  archived: z.boolean().optional(),
  aliasKeys: z.array(z.string().max(400)).max(100),
});

/** `GET /cpa-package`: the tax year, and whether to add the receipts (default yes; only `true` / `false`). */
export const cpaPackageQuery = z.object({
  year: taxYear,
  includeReceipts: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

/** Five years on from an ISO date, as a string to compare with (Feb 29 stays Feb 29, which still sorts right). */
function fiveYearsOn(from: string): string {
  return `${Number(from.slice(0, 4)) + 5}${from.slice(4)}`;
}

/**
 * `GET /quickbooks-files`: the range of the files (R11). Both ends are needed, the end is on or after the start, and
 * the range is at most 5 years long. The messages reach the owner's screen, so they use plain words.
 */
export const quickBooksFilesQuery = z.object({ from: isoDate, to: isoDate }).superRefine(({ from, to }, ctx) => {
  if (from > to) {
    ctx.addIssue({ code: "custom", path: ["to"], message: "Choose an end date on or after the start date." });
  } else if (to > fiveYearsOn(from)) {
    ctx.addIssue({ code: "custom", path: ["to"], message: "Choose a range of 5 years or less." });
  }
});

/** `GET /reports/prior-period-corrections` (and `.csv`): corrections dated in the window, both ends optional. */
export const correctionsQuery = z.object({ from: isoDate.optional(), to: isoDate.optional() });
