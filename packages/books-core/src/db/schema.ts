import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { TaxCategory } from "../chart/tax-categories.ts";
import type { LegalStructure, TaxClassification, UsState } from "../profile/fields.ts";

export const companies = pgTable("companies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  booksStartDate: date("books_start_date", { mode: "string" }).notNull(),
  accountingBasis: text("accounting_basis").notNull().default("cash"),
  closeDate: date("close_date", { mode: "string" }),
  /** Tax returns are filed through this date (set by the owner): the books can't be reopened before it. */
  taxesFiledThrough: date("taxes_filed_through", { mode: "string" }),
  timezone: text("timezone").notNull().default("UTC"),
  /** `working` | `mirror` */
  kind: text("kind", { enum: ["working", "mirror"] })
    .notNull()
    .default("working"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  /** A sample business (demo mode); never the default company. */
  isDemo: boolean("is_demo").notNull().default(false),
  /** Set once when the onboarding wizard finishes; null while the business is still being set up. */
  onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
  /** Which Mercury company this is for the CLI (`working` | `mirror`), so a rename never loses it. */
  mercuryRole: text("mercury_role", { enum: ["working", "mirror"] }),
});

const id = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

const companyId = () =>
  text("company_id")
    .notNull()
    .references(() => companies.id);

const cents = (name: string) => bigint(name, { mode: "bigint" });

export const ledgers = pgTable(
  "ledgers",
  {
    id: id(),
    companyId: companyId(),
    sortCode: text("sort_code").notNull(),
    name: text("name").notNull(),
    type: text("type", { enum: ["asset", "liability", "equity", "revenue", "expense"] }).notNull(),
    subType: text("sub_type"),
    normalSide: text("normal_side", { enum: ["debit", "credit"] }).notNull(),
    parentId: text("parent_id").references((): AnyPgColumn => ledgers.id),
    /** retainedEarnings | currentYearEarnings | openingBalances | uncatInflow | uncatOutflow | accountTransfers */
    requiredPurpose: text("required_purpose"),
    financialAccountType: text("financial_account_type"),
    isRequired: boolean("is_required").notNull().default(false),
    reportCashFlow: boolean("report_cash_flow").notNull().default(false),
    archived: boolean("archived").notNull().default(false),
    extBooksId: text("ext_books_id"),
    openingBalanceCents: cents("opening_balance_cents").notNull().default(sql`0`),
    /** Form-neutral tax hint (`TaxCategory`); Plan 4 maps it to form lines. Null when unknown. */
    taxCategory: text("tax_category").$type<TaxCategory>(),
  },
  (t) => [
    uniqueIndex("ledgers_company_sort_code_uq").on(t.companyId, t.sortCode),
    uniqueIndex("ledgers_company_ext_books_id_uq").on(t.companyId, t.extBooksId),
    /** Target of journal_lines' (company_id, ledger_id) key. */
    unique("ledgers_company_id_id_uq").on(t.companyId, t.id),
  ],
);

export const sourceAccounts = pgTable(
  "source_accounts",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    ledgerId: text("ledger_id").references(() => ledgers.id),
    /** Mercury exports also carry `plaid` and `rutterCommerce` feeds. */
    origin: text("origin", { enum: ["mercury", "plaid", "rutterCommerce", "csv", "ofx", "manual"] }).notNull(),
    normalSide: text("normal_side", { enum: ["debit", "credit"] })
      .notNull()
      .default("debit"),
    businessPersonal: text("business_personal"),
    invertAmounts: boolean("invert_amounts").notNull().default(false),
    extBooksId: text("ext_books_id"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    /** What the user said the account is; null for accounts imported from Mercury (their ledger's type says). */
    kind: text("kind", { enum: ["checking", "savings", "creditCard", "loan", "cash", "other"] }),
    institution: text("institution"),
    /** Last 4 digits of the account number, for display only. */
    last4: text("last4"),
    archived: boolean("archived").notNull().default(false),
  },
  (t) => [uniqueIndex("source_accounts_company_ext_books_id_uq").on(t.companyId, t.extBooksId)],
);

export const bankTransactions = pgTable(
  "bank_transactions",
  {
    id: id(),
    companyId: companyId(),
    sourceAccountId: text("source_account_id")
      .notNull()
      .references(() => sourceAccounts.id),
    extBooksId: text("ext_books_id"),
    /** Mercury `externalMetadataId` */
    extBankId: text("ext_bank_id"),
    /** Positive means money in. */
    amountCents: cents("amount_cents").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    postedStatus: text("posted_status"),
    description: text("description"),
    counterparty: text("counterparty"),
    merchantType: text("merchant_type"),
    methodKind: text("method_kind"),
    cardLast4: text("card_last4"),
    teamMember: text("team_member"),
    mercuryCategory: text("mercury_category"),
    note: text("note"),
    personal: boolean("personal").notNull().default(false),
    raw: jsonb("raw"),
  },
  (t) => [
    uniqueIndex("bank_transactions_company_ext_bank_id_uq").on(t.companyId, t.extBankId),
    uniqueIndex("bank_transactions_company_ext_books_id_uq").on(t.companyId, t.extBooksId),
    index("bank_transactions_source_account_idx").on(t.sourceAccountId),
  ],
);

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: id(),
    companyId: companyId(),
    /** UTC calendar date used for reporting. */
    entryDate: date("entry_date", { mode: "string" }).notNull(),
    /** Original timestamp. */
    entryAt: timestamp("entry_at", { withTimezone: true }),
    description: text("description"),
    creationSource: text("creation_source", {
      enum: [
        "manual",
        "transaction",
        "accrual",
        "paymentApplication",
        "legacy",
        "scheduledAccrual",
        "import",
        "correction",
      ],
    }).notNull(),
    isOpeningBalance: boolean("is_opening_balance").notNull().default(false),
    reviewStatus: text("review_status", { enum: ["reviewed", "unreviewed"] })
      .notNull()
      .default("unreviewed"),
    categorizationMethod: text("categorization_method"),
    priorPeriodCorrection: boolean("prior_period_correction").notNull().default(false),
    correctsEntryId: text("corrects_entry_id"),
    extBooksId: text("ext_books_id"),
  },
  (t) => [
    uniqueIndex("journal_entries_company_ext_books_id_uq").on(t.companyId, t.extBooksId),
    index("journal_entries_company_date_idx").on(t.companyId, t.entryDate),
    /** Target of journal_lines' (company_id, journal_entry_id) key. */
    unique("journal_entries_company_id_id_uq").on(t.companyId, t.id),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: id(),
    companyId: companyId(),
    journalEntryId: text("journal_entry_id")
      .notNull()
      .references(() => journalEntries.id),
    ledgerId: text("ledger_id")
      .notNull()
      .references(() => ledgers.id),
    /** Debit-positive. */
    amountCents: cents("amount_cents").notNull(),
    memo: text("memo"),
    bankTransactionId: text("bank_transaction_id").references(() => bankTransactions.id),
    sortOrder: integer("sort_order").notNull().default(0),
    extBooksId: text("ext_books_id"),
  },
  (t) => [
    check("journal_lines_amount_nonzero", sql`${t.amountCents} <> 0`),
    uniqueIndex("journal_lines_company_ext_books_id_uq").on(t.companyId, t.extBooksId),
    index("journal_lines_entry_idx").on(t.journalEntryId),
    index("journal_lines_ledger_idx").on(t.ledgerId),
    // A line belongs to the same company as its entry and its ledger.
    foreignKey({
      name: "journal_lines_entry_same_company_fk",
      columns: [t.companyId, t.journalEntryId],
      foreignColumns: [journalEntries.companyId, journalEntries.id],
    }),
    foreignKey({
      name: "journal_lines_ledger_same_company_fk",
      columns: [t.companyId, t.ledgerId],
      foreignColumns: [ledgers.companyId, ledgers.id],
    }),
  ],
);

export const autocatResults = pgTable("autocat_results", {
  id: id(),
  companyId: companyId(),
  journalEntryId: text("journal_entry_id")
    .notNull()
    .references(() => journalEntries.id),
  method: text("method"),
  confidence: numeric("confidence"),
  ledgerId: text("ledger_id").references(() => ledgers.id),
  source: text("source", { enum: ["mercury", "rule", "memory", "llm"] }).notNull(),
  evidence: jsonb("evidence"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const tagGroups = pgTable(
  "tag_groups",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    extBooksId: text("ext_books_id"),
  },
  (t) => [uniqueIndex("tag_groups_company_ext_books_id_uq").on(t.companyId, t.extBooksId)],
);

export const tags = pgTable(
  "tags",
  {
    id: id(),
    companyId: companyId(),
    tagGroupId: text("tag_group_id").references(() => tagGroups.id),
    name: text("name").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    extBooksId: text("ext_books_id"),
  },
  (t) => [uniqueIndex("tags_company_ext_books_id_uq").on(t.companyId, t.extBooksId)],
);

export const lineTags = pgTable(
  "line_tags",
  {
    companyId: companyId(),
    journalLineId: text("journal_line_id")
      .notNull()
      .references(() => journalLines.id),
    tagId: text("tag_id")
      .notNull()
      .references(() => tags.id),
  },
  (t) => [primaryKey({ columns: [t.journalLineId, t.tagId] })],
);

export const customers = pgTable(
  "customers",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    email: text("email"),
    extBooksId: text("ext_books_id"),
  },
  (t) => [uniqueIndex("customers_company_ext_books_id_uq").on(t.companyId, t.extBooksId)],
);

export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    companyId: companyId(),
    referenceNumber: text("reference_number"),
    customerId: text("customer_id").references(() => customers.id),
    effectiveDate: date("effective_date", { mode: "string" }),
    dueDate: date("due_date", { mode: "string" }),
    status: text("status"),
    grossCents: cents("gross_cents").notNull().default(sql`0`),
    remainingCents: cents("remaining_cents").notNull().default(sql`0`),
    extBooksId: text("ext_books_id"),
  },
  (t) => [uniqueIndex("invoices_company_ext_books_id_uq").on(t.companyId, t.extBooksId)],
);

export const invoiceLines = pgTable("invoice_lines", {
  id: id(),
  companyId: companyId(),
  invoiceId: text("invoice_id")
    .notNull()
    .references(() => invoices.id),
  ledgerId: text("ledger_id").references(() => ledgers.id),
  description: text("description"),
  amountCents: cents("amount_cents").notNull(),
});

export const paymentApplications = pgTable("payment_applications", {
  id: id(),
  companyId: companyId(),
  invoiceId: text("invoice_id")
    .notNull()
    .references(() => invoices.id),
  journalLineId: text("journal_line_id")
    .notNull()
    .references(() => journalLines.id),
  matchedCents: cents("matched_cents").notNull(),
  status: text("status"),
});

export const tasks = pgTable(
  "tasks",
  {
    id: id(),
    companyId: companyId(),
    kind: text("kind").notNull(),
    status: text("status", { enum: ["open", "resolved", "dismissed"] })
      .notNull()
      .default("open"),
    periodDate: date("period_date", { mode: "string" }),
    title: text("title").notNull(),
    detail: jsonb("detail"),
    journalEntryId: text("journal_entry_id").references(() => journalEntries.id),
    ledgerId: text("ledger_id").references(() => ledgers.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("tasks_company_kind_subject_uq").on(
      t.companyId,
      t.kind,
      sql`coalesce(${t.journalEntryId}, ${t.ledgerId})`,
    ),
  ],
);

/**
 * The owner's business details, one row per company (created on first save; no row means nothing is filled in).
 * Formats and allowed values are checked by `updateBusinessProfile`, which owns writes to this table.
 */
export const businessProfiles = pgTable("business_profiles", {
  companyId: text("company_id")
    .primaryKey()
    .references(() => companies.id),
  legalName: text("legal_name"),
  tradeName: text("trade_name"),
  legalStructure: text("legal_structure").$type<LegalStructure>(),
  taxClassification: text("tax_classification").$type<TaxClassification>(),
  /** Stored in full as `NN-NNNNNNN`; audit rows only ever hold it masked. */
  ein: text("ein"),
  formationState: text("formation_state").$type<UsState>(),
  dateFormed: date("date_formed", { mode: "string" }),
  registeredStates: text("registered_states").array().$type<UsState[]>().notNull().default(sql`'{}'::text[]`),
  naicsCode: text("naics_code"),
  addressStreet: text("address_street"),
  addressCity: text("address_city"),
  addressState: text("address_state").$type<UsState>(),
  addressZip: text("address_zip"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  companyId: companyId(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  actor: text("actor"),
  action: text("action").notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  before: jsonb("before"),
  after: jsonb("after"),
});
