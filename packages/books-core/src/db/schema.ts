import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  bigserial,
  boolean,
  check,
  date,
  doublePrecision,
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
import type { Role } from "../members/roles.ts";
import type { LegalStructure, TaxClassification, UsState } from "../profile/fields.ts";
import type { TaxForm } from "../tax/catalog/types.ts";
import type { EntityType, TinType } from "../tax/tin.ts";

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
  /** The business's organization in Clerk (hosted only), which its invitations are sent from. It grants nothing. */
  clerkOrgId: text("clerk_org_id").unique(),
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

/**
 * Who belongs to a business. Only an active row (`clerk_user_id` set, `revoked_at` null) gives access. A row starts as
 * an invite, unbound and with an expiry, or as the owner who created the business. Removing someone keeps the row, for
 * the names in History. Written only by `members/members.ts` and `createCompany`.
 */
export const companyMembers = pgTable(
  "company_members",
  {
    id: id(),
    companyId: companyId(),
    clerkUserId: text("clerk_user_id"),
    /** Trimmed, lower case (`normalizeEmail`). */
    email: text("email").notNull(),
    displayName: text("display_name"),
    role: text("role").$type<Role>().notNull(),
    invitedBy: text("invited_by"),
    /** When the invite was made, or last renewed. */
    invitedAt: timestamp("invited_at", { withTimezone: true }).notNull().defaultNow(),
    /** An unbound row without one never binds. */
    inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
    inviteSentAt: timestamp("invite_sent_at", { withTimezone: true }),
    clerkInvitationId: text("clerk_invitation_id"),
    joinedAt: timestamp("joined_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: text("revoked_by"),
  },
  (t) => [
    uniqueIndex("company_members_company_email_uq").on(t.companyId, t.email).where(sql`${t.revokedAt} is null`),
    uniqueIndex("company_members_company_user_uq").on(t.companyId, t.clerkUserId).where(sql`${t.revokedAt} is null`),
    index("company_members_user_idx").on(t.clerkUserId),
    check("company_members_role", sql`${t.role} in ('viewer', 'bookkeeper', 'accountant', 'owner')`),
  ],
);

/** Addresses that may create a business (hosted only). App-wide: no business owns these rows. */
export const approvedCreators = pgTable("approved_creators", {
  /** Trimmed, lower case (`normalizeEmail`). */
  email: text("email").primaryKey(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).notNull().defaultNow(),
  note: text("note"),
});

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
    /** The statement import batch that posted this row; null for Mercury-export and manual rows. */
    importBatchId: text("import_batch_id"),
    /** sha256 of account | date | amount | normalized description (dedupe), with its 1-based occurrence in its file. */
    fingerprint: text("fingerprint"),
    fingerprintOccurrence: integer("fingerprint_occurrence"),
  },
  (t) => [
    uniqueIndex("bank_transactions_company_ext_bank_id_uq").on(t.companyId, t.extBankId),
    index("bank_transactions_import_batch_idx").on(t.importBatchId),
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
    /** The statement import batch that posted this entry (undo removes it with the batch). */
    importBatchId: text("import_batch_id"),
  },
  (t) => [
    uniqueIndex("journal_entries_company_ext_books_id_uq").on(t.companyId, t.extBooksId),
    index("journal_entries_import_batch_idx").on(t.importBatchId),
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
    /** Per-row lookups by bank transaction (`bookedCentsSql`, invoice matching). */
    index("journal_lines_bank_transaction_idx").on(t.bankTransactionId),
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
    /** Mercury Invoicing's customer id (the invoice sync); null for a customer it hasn't seen. */
    extArId: text("ext_ar_id"),
  },
  (t) => [
    uniqueIndex("customers_company_ext_books_id_uq").on(t.companyId, t.extBooksId),
    uniqueIndex("customers_company_ext_ar_id_uq").on(t.companyId, t.extArId),
  ],
);

/** A payment Mercury Invoicing lists for an invoice (kept beside it; it never lowers `remaining_cents`). */
export interface ArPayment {
  id: string;
  /** Integer cents as a string (JSON). */
  amountCents: string;
  appliedDate: string;
  /** `transaction`, `cardCharge` or `manual`. */
  type: string;
  /** The Mercury transaction id for a `transaction` payment, else null. */
  transactionId: string | null;
}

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
    /** Mercury Invoicing's invoice id (the invoice sync); null for an invoice it hasn't seen. */
    extArId: text("ext_ar_id"),
    /** Mercury's own status (`Unpaid`, `Paid`, `Cancelled`, `Processing`), as last synced. */
    arStatus: text("ar_status"),
    arPayments: jsonb("ar_payments").$type<ArPayment[]>(),
    /** Mercury's `updatedAt` as last synced: an unchanged one isn't re-read once Paid or Cancelled. */
    arUpdatedAt: timestamp("ar_updated_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("invoices_company_ext_books_id_uq").on(t.companyId, t.extBooksId),
    uniqueIndex("invoices_company_ext_ar_id_uq").on(t.companyId, t.extArId),
  ],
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
  /** The line's place on the invoice (0-based); rows from before 0030 are all 0 and fall back to id order. */
  sortOrder: integer("sort_order").notNull().default(0),
});

/** A replaced category line of a matched deposit, kept to restore on unmatch (JSON: cents as a string). */
export interface PriorLine {
  ledgerId: string;
  amountCents: string;
  memo: string | null;
  tagIds: string[];
}

export const paymentApplications = pgTable(
  "payment_applications",
  {
    id: id(),
    companyId: companyId(),
    invoiceId: text("invoice_id")
      .notNull()
      .references(() => invoices.id),
    /** The deposit's bank line. */
    journalLineId: text("journal_line_id")
      .notNull()
      .references(() => journalLines.id),
    matchedCents: cents("matched_cents").notNull(),
    status: text("status"),
    /**
     * `import` (Mercury's, from the export), `user` (the owner's match) or `auto` (the sync's certain match, review
     * M7). `auto` behaves as `user` everywhere but its label; the one-match-per-line index names only `user`, and the
     * match itself refuses a line that has any application (`loadDeposit`), inside the match's transaction.
     */
    method: text("method", { enum: ["import", "user", "auto"] })
      .notNull()
      .default("import"),
    /** The deposit's entry, for a `user` match; null for imported applications (read through the line). */
    journalEntryId: text("journal_entry_id").references(() => journalEntries.id),
    /** The deposit's category lines the match replaced; null for imported applications. */
    priorLines: jsonb("prior_lines").$type<PriorLine[]>(),
    priorMethod: text("prior_method"),
    priorStatus: text("prior_status"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /** One owner match per deposit line (imported data may carry several applications on one line). */
    uniqueIndex("payment_applications_user_line_uq").on(t.journalLineId).where(sql`${t.method} = 'user'`),
  ],
);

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
export const businessProfiles = pgTable(
  "business_profiles",
  {
    companyId: text("company_id")
      .primaryKey()
      .references(() => companies.id),
    legalName: text("legal_name"),
    tradeName: text("trade_name"),
    legalStructure: text("legal_structure").$type<LegalStructure>(),
    taxClassification: text("tax_classification").$type<TaxClassification>(),
    /** Stored in full as `NN-NNNNNNN`; audit rows only ever hold it masked. */
    ein: text("ein"),
    /** The 9-digit D-U-N-S Number, in full: a business identifier, not a tax ID, so it is never masked. */
    duns: text("duns"),
    formationState: text("formation_state").$type<UsState>(),
    dateFormed: date("date_formed", { mode: "string" }),
    registeredStates: text("registered_states").array().$type<UsState[]>().notNull().default(sql`'{}'::text[]`),
    naicsCode: text("naics_code"),
    addressStreet: text("address_street"),
    addressCity: text("address_city"),
    addressState: text("address_state").$type<UsState>(),
    addressZip: text("address_zip"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("business_profiles_duns_format", sql`${t.duns} ~ '^[0-9]{9}$'`)],
);

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "bigint" }).primaryKey(),
  companyId: companyId(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  actor: text("actor"),
  /** The actor's role in the business at the time; null for the local app, the sync and the system. */
  actorRole: text("actor_role"),
  action: text("action").notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  before: jsonb("before"),
  after: jsonb("after"),
});

/** Uploaded originals (statements, receipts), stored by content hash under `BOOKS_FILES_DIR`. */
export const files = pgTable(
  "files",
  {
    id: id(),
    companyId: companyId(),
    sha256: text("sha256").notNull(),
    fileName: text("file_name").notNull(),
    mediaType: text("media_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("files_company_sha256_uq").on(t.companyId, t.sha256)],
);

/**
 * One statement (or one sync window) staged for review: nothing reaches the books until it ties out and is posted.
 * `effects` records what posting changed beyond the batch's own rows (repointed entries), so undo can reverse it.
 */
export const importBatches = pgTable(
  "import_batches",
  {
    id: id(),
    companyId: companyId(),
    sourceAccountId: text("source_account_id")
      .notNull()
      .references(() => sourceAccounts.id),
    statementKind: text("statement_kind", { enum: ["bank", "card"] }).notNull(),
    format: text("format", { enum: ["csv", "pdf", "mercuryApi"] }).notNull(),
    extractor: text("extractor", { enum: ["csv", "pdfLocal", "ai", "mercuryApi"] }).notNull(),
    /** Null for rows staged without a file (the Mercury sync). */
    fileId: text("file_id").references(() => files.id),
    status: text("status", { enum: ["staged", "posted", "discarded", "undone"] })
      .notNull()
      .default("staged"),
    periodStart: date("period_start", { mode: "string" }),
    periodEnd: date("period_end", { mode: "string" }),
    beginningCents: cents("beginning_cents"),
    endingCents: cents("ending_cents"),
    balanceSource: text("balance_source", { enum: ["file", "user"] }),
    csvMapping: jsonb("csv_mapping"),
    profileId: text("profile_id"),
    effects: jsonb("effects"),
    /** Set when the file could not be read into rows (`imageOnly`, `unrecognized`, `unreadable`, `needsMapping`, `aiFailed`). */
    parseReason: text("parse_reason"),
    parseMessage: text("parse_message"),
    warnings: jsonb("warnings").$type<string[]>(),
    /** Skipped content that could be a transaction (a dated or money cell, or a skip past the first or last row read):
     * posting waits until the user acknowledges it (`acknowledged_at`). */
    mustAcknowledge: jsonb("must_acknowledge").$type<string[]>(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    aiProviderId: text("ai_provider_id"),
    /** The last AI reading that failed on a batch that already had a good reading (which it left as it was). */
    aiAttempt: jsonb("ai_attempt").$type<{ ok: false; message: string; providerId: string | null }>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    undoneAt: timestamp("undone_at", { withTimezone: true }),
  },
  (t) => [index("import_batches_company_account_idx").on(t.companyId, t.sourceAccountId)],
);

/** A saved CSV column mapping: found again by the account and the file's header signature. */
export const importProfiles = pgTable(
  "import_profiles",
  {
    id: id(),
    companyId: companyId(),
    sourceAccountId: text("source_account_id").references(() => sourceAccounts.id),
    /** sha256 of the lowercased, trimmed header cells joined with `|`. */
    headerSignature: text("header_signature").notNull(),
    /** `CsvMapping`. */
    mapping: jsonb("mapping").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
  },
  (t) => [index("import_profiles_company_signature_idx").on(t.companyId, t.headerSignature)],
);

/** A statement row in a batch. Pointers to bank transactions carry no foreign key: undo of another batch may remove them. */
export const importRows = pgTable(
  "import_rows",
  {
    id: id(),
    batchId: text("batch_id")
      .notNull()
      .references(() => importBatches.id),
    companyId: companyId(),
    idx: integer("idx").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    amountCents: cents("amount_cents").notNull(),
    runningBalanceCents: cents("running_balance_cents"),
    bankRef: text("bank_ref"),
    /** Mercury ids the bank links to this row (`relatedTransactions`): the other side of a transfer. */
    relatedRefs: jsonb("related_refs").$type<string[]>(),
    page: integer("page"),
    excluded: boolean("excluded").notNull().default(false),
    edited: boolean("edited").notNull().default(false),
    added: boolean("added").notNull().default(false),
    status: text("status", { enum: ["new", "duplicate", "probableDuplicate", "held"] })
      .notNull()
      .default("new"),
    decision: text("decision", { enum: ["post", "skip"] }),
    duplicateOfBankTransactionId: text("duplicate_of_bank_transaction_id"),
    /** A probable duplicate of a row staged in another batch of the same account. */
    duplicateOfImportRowId: text("duplicate_of_import_row_id"),
    ledgerId: text("ledger_id"),
    categorySource: text("category_source", { enum: ["rule", "user", "transfer", "ai"] }),
    ruleId: text("rule_id"),
    transfer: jsonb("transfer"),
    postedBankTransactionId: text("posted_bank_transaction_id"),
    /** The prior-period correction posted for a held row. */
    postedEntryId: text("posted_entry_id"),
    /** The user dismissed this held row: it stays out of the books whatever later analyses find. */
    dismissed: boolean("dismissed").notNull().default(false),
  },
  (t) => [index("import_rows_batch_idx").on(t.batchId, t.idx)],
);

/**
 * Two bank transactions that are one transfer (a checking payment and the card's payment row): both sides post to a
 * clearing ledger, which nets to zero once both are in. Each bank transaction is in one match at most.
 */
export const transferMatches = pgTable(
  "transfer_matches",
  {
    id: id(),
    companyId: companyId(),
    kind: text("kind", { enum: ["cardPayment", "ownTransfer"] }).notNull(),
    /** The side money left (negative amount). */
    fromBankTransactionId: text("from_bank_transaction_id")
      .notNull()
      .references(() => bankTransactions.id),
    /** The side money arrived (positive amount). */
    toBankTransactionId: text("to_bank_transaction_id")
      .notNull()
      .references(() => bankTransactions.id),
    method: text("method", { enum: ["auto", "user"] }).notNull(),
    score: numeric("score"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** The import batch whose posting recorded the match (undo removes it with the batch). */
    batchId: text("batch_id").references(() => importBatches.id),
  },
  (t) => [
    uniqueIndex("transfer_matches_from_uq").on(t.fromBankTransactionId),
    uniqueIndex("transfer_matches_to_uq").on(t.toBankTransactionId),
  ],
);

/** A categorization rule: the first enabled rule (by priority) whose match fits a statement row sets its category. */
export const rules = pgTable(
  "rules",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    priority: integer("priority").notNull(),
    enabled: boolean("enabled").notNull().default(true),
    /** `RuleMatch`, with cents bounds as integer strings. */
    match: jsonb("match").notNull(),
    ledgerId: text("ledger_id")
      .notNull()
      .references(() => ledgers.id),
    hitCount: integer("hit_count").notNull().default(0),
    lastAppliedAt: timestamp("last_applied_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rules_company_priority_idx").on(t.companyId, t.priority)],
);

/**
 * A company's Mercury banking API connection. The token itself lives only in the `SecretStore`
 * (`mercury-token:<companyId>`); this row holds its last 4 for display.
 */
export const mercuryConnections = pgTable("mercury_connections", {
  companyId: text("company_id")
    .primaryKey()
    .references(() => companies.id),
  tokenLast4: text("token_last4"),
  connectedAt: timestamp("connected_at", { withTimezone: true }),
  orgId: text("org_id"),
  orgName: text("org_name"),
  /** The first day the daily sync owns: the day after the latest Mercury-export entry. Set once. */
  syncStart: date("sync_start", { mode: "string" }),
  /** `MercuryConnectionStatus` */
  status: text("status").notNull().default("notConnected"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A Mercury banking account (`GET /accounts` depository, `GET /credit` card) and the source account it syncs into.
 * `mapping` null with a `source_account_id` is only a suggestion; `user` with no source account is "Don't sync".
 */
export const mercuryAccounts = pgTable(
  "mercury_accounts",
  {
    companyId: companyId(),
    mercuryAccountId: text("mercury_account_id").notNull(),
    source: text("source", { enum: ["accounts", "credit"] }).notNull(),
    name: text("name").notNull(),
    kind: text("kind"),
    last4: text("last4"),
    /** Mercury's own account status. */
    status: text("status"),
    sourceAccountId: text("source_account_id").references(() => sourceAccounts.id),
    mapping: text("mapping", { enum: ["auto", "user"] }),
    /** How Mercury signs this account's amounts against the books; null until confirmed (then nothing syncs). */
    cardSign: text("card_sign", { enum: ["asIs", "flipped"] }),
    /** `CardSignEvidence[]` from the last detection; null until detection has run. */
    cardSignEvidence: jsonb("card_sign_evidence"),
    /**
     * When a closed statement first tied out with this account's sign (ruling C2-4). An account whose sign is only
     * the default (no evidence) stages its synced batches for review until then.
     */
    signVerifiedOn: date("sign_verified_on", { mode: "string" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.mercuryAccountId] }),
    /** A source account syncs from at most one Mercury account. */
    uniqueIndex("mercury_accounts_source_account_uq")
      .on(t.companyId, t.sourceAccountId)
      .where(sql`${t.mapping} is not null and ${t.sourceAccountId} is not null`),
  ],
);

/**
 * Every Mercury banking transaction the sync has seen, keyed by Mercury's id: the snapshot that makes each run
 * idempotent. `amount_cents` is as Mercury sends it (before the account's sign); `state` is what the sync did with it.
 */
export const mercuryTransactions = pgTable(
  "mercury_transactions",
  {
    companyId: companyId(),
    mercuryId: text("mercury_id").notNull(),
    /** The Mercury account Mercury listed the transaction under. */
    mercuryAccountId: text("mercury_account_id").notNull(),
    /** A card transaction's credit account (it books there even when Mercury lists it under checking); else null. */
    cardId: text("card_id"),
    kind: text("kind"),
    status: text("status"),
    amountCents: cents("amount_cents").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAtMercury: timestamp("created_at_mercury", { withTimezone: true }),
    counterpartyName: text("counterparty_name"),
    bankDescription: text("bank_description"),
    note: text("note"),
    related: jsonb("related").$type<string[]>(),
    contentHash: text("content_hash").notNull(),
    state: text("state", {
      enum: ["pending", "staged", "posted", "duplicate", "cancelled", "held", "reviewNeeded", "skipped"],
    }).notNull(),
    /** The staged row that carries it (states `staged` and later). */
    importRowId: text("import_row_id"),
    bankTransactionId: text("bank_transaction_id"),
    /** `reviewNeeded`: what Mercury changed after posting (`MercuryChange`), or why the row couldn't be placed. */
    review: jsonb("review"),
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.mercuryId] }),
    index("mercury_transactions_state_idx").on(t.companyId, t.state),
  ],
);

/** One sync run: started, finished (null while running or if interrupted), its outcome and counts. */
export const mercurySyncRuns = pgTable(
  "mercury_sync_runs",
  {
    id: id(),
    companyId: companyId(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ok: boolean("ok"),
    errorCode: text("error_code"),
    /** A fixed sentence (never Mercury's response text or the token). */
    errorMessage: text("error_message"),
    counts: jsonb("counts"),
  },
  (t) => [index("mercury_sync_runs_company_idx").on(t.companyId, t.startedAt)],
);

/** Per company: the last successful run and the latest posted date (the next window's lookback anchor). */
export const mercurySyncState = pgTable("mercury_sync_state", {
  companyId: text("company_id")
    .primaryKey()
    .references(() => companies.id),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  lastPostedDate: date("last_posted_date", { mode: "string" }),
  /** Mercury Books answered 404 (it has ended): the shadow comparison is frozen as of this date. */
  booksEndedOn: date("books_ended_on", { mode: "string" }),
  /**
   * The last Books pull: `ok`; `forbidden` (a 403) or `notFound` (a 404 before the end date) pause and are retried by
   * each daily sync; `error` (a reply the pull couldn't read or store) is kept with `books_pull_diagnostic`.
   */
  booksPull: text("books_pull", { enum: ["ok", "forbidden", "notFound", "error"] }),
  /** Why the last pull failed (`error`): the error's class and message, token-shaped text redacted. */
  booksPullDiagnostic: text("books_pull_diagnostic"),
  /** Consecutive days a pull answered 404 (several in a row before the end date freeze the comparison). */
  booksNotFoundDays: integer("books_not_found_days").notNull().default(0),
  booksNotFoundOn: date("books_not_found_on", { mode: "string" }),
});

/**
 * A closed Mercury statement of a synced account, as the statement check last read it: the account ledger's
 * debit-positive balance Mercury implies at `end_date` (`expected_cents`; `expectedOf` in statements-check.ts).
 */
export const mercuryStatements = pgTable(
  "mercury_statements",
  {
    companyId: companyId(),
    mercuryAccountId: text("mercury_account_id").notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    ledgerId: text("ledger_id")
      .notNull()
      .references(() => ledgers.id),
    /** Mercury's `endingBalance`, in cents, as sent. */
    endingCents: cents("ending_cents").notNull(),
    expectedCents: cents("expected_cents").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.mercuryAccountId, t.endDate] })],
);

/**
 * How Mercury Books categorized a synced transaction (the shadow comparison's other side), keyed by its banking id.
 * `lines` are Mercury's non-bank lines, debit-positive cents as strings; `ledgerId` is the working ledger with that
 * Books id, or null when the working chart lacks it.
 */
export const mercuryBooksCategorizations = pgTable(
  "mercury_books_categorizations",
  {
    companyId: companyId(),
    mercuryTxnId: text("mercury_txn_id").notNull(),
    booksEntryId: text("books_entry_id").notNull(),
    lines: jsonb("lines")
      .$type<{ ledgerExtId: string; ledgerId: string | null; ledgerName: string; amountCents: string }[]>()
      .notNull(),
    method: text("method"),
    confidence: doublePrecision("confidence"),
    reviewStatus: text("review_status"),
    source: text("source", { enum: ["booksApi", "mirror"] }).notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.mercuryTxnId] })],
);

/** The owner's answer to a disagreement in the shadow comparison (the latest per entry). */
export const shadowDecisions = pgTable(
  "shadow_decisions",
  {
    companyId: companyId(),
    /** No foreign key: undoing a sync batch may remove the entry (the decision then simply matches nothing). */
    entryId: text("entry_id").notNull(),
    decision: text("decision", { enum: ["useMercury", "keepOurs"] }).notNull(),
    decidedAt: timestamp("decided_at", { withTimezone: true }).notNull().defaultNow(),
    actor: text("actor").notNull(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.entryId] })],
);

/** App-wide settings (not per company), one JSON value per key: `ai` holds `AiSettings`. */
export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Which AI providers have an API key saved. The key itself lives only in the secret store; this keeps its last 4. */
export const aiProviderKeys = pgTable("ai_provider_keys", {
  providerId: text("provider_id").primaryKey(),
  last4: text("last4").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One AI run: who answered, how it went and what it used. Never the prompt, the output, a file name or a key. */
export const aiRuns = pgTable(
  "ai_runs",
  {
    id: id(),
    companyId: companyId(),
    providerId: text("provider_id").notNull(),
    task: text("task").notNull(),
    model: text("model"),
    ok: boolean("ok").notNull(),
    errorCode: text("error_code"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    costMicroUsd: bigint("cost_micro_usd", { mode: "bigint" }),
    costSource: text("cost_source", { enum: ["provider", "estimate"] }),
    durationMs: integer("duration_ms").notNull(),
    fileId: text("file_id").references(() => files.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_runs_provider_created_idx").on(t.providerId, t.createdAt)],
);

/**
 * A receipt: its stored file, the figures read from it (by the receipt provider or typed by the owner), and the
 * transaction it is matched to. A receipt never changes the books: matching only attaches its file to the entry.
 * `extraction` says who read it: `{ by: 'ai' | 'user'; providerId; at }`; `extraction_message` why it wasn't read.
 */
export const receipts = pgTable(
  "receipts",
  {
    id: id(),
    companyId: companyId(),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id),
    status: text("status", { enum: ["extracting", "needsReview", "matched", "dismissed"] }).notNull(),
    merchant: text("merchant"),
    receiptDate: date("receipt_date", { mode: "string" }),
    totalCents: cents("total_cents"),
    taxCents: cents("tax_cents"),
    currency: text("currency"),
    /** `{ description; amountCents (integer string) }[]`. */
    lineItems: jsonb("line_items").notNull().default([]),
    suggestedLedgerId: text("suggested_ledger_id").references(() => ledgers.id),
    extraction: jsonb("extraction"),
    extractionMessage: text("extraction_message"),
    matchedEntryId: text("matched_entry_id").references(() => journalEntries.id),
    matchScore: doublePrecision("match_score"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("receipts_company_file_uq").on(t.companyId, t.fileId),
    index("receipts_company_status_idx").on(t.companyId, t.status),
  ],
);

/** A file attached to an entry (a receipt's, so far). Metadata only: the entry's lines never change for it. */
export const entryAttachments = pgTable(
  "entry_attachments",
  {
    entryId: text("entry_id")
      .notNull()
      .references(() => journalEntries.id),
    fileId: text("file_id")
      .notNull()
      .references(() => files.id),
    companyId: companyId(),
    receiptId: text("receipt_id").references(() => receipts.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.entryId, t.fileId] }), index("entry_attachments_receipt_idx").on(t.receiptId)],
);

/**
 * A ledger's tax line on one form, chosen by the owner: for one tax year, or for every year (`tax_year` null). With
 * no row the line is suggested from the ledger's tax category (`tax/mapping.ts`). Not journal data: editable in
 * closed years, audited (`tax.map`).
 */
export const ledgerTaxLines = pgTable(
  "ledger_tax_lines",
  {
    companyId: companyId(),
    ledgerId: text("ledger_id").notNull(),
    form: text("form").$type<TaxForm>().notNull(),
    taxYear: integer("tax_year"),
    lineKey: text("line_key").notNull(),
    source: text("source", { enum: ["suggested", "user"] })
      .notNull()
      .default("user"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("ledger_tax_lines_uq").on(t.companyId, t.ledgerId, t.form, t.taxYear).nullsNotDistinct(),
    foreignKey({
      name: "ledger_tax_lines_ledger_same_company_fk",
      columns: [t.companyId, t.ledgerId],
      foreignColumns: [ledgers.companyId, ledgers.id],
    }),
  ],
);

/**
 * Someone the business pays, for 1099-NEC tracking (`tax/payees.ts` owns writes). The TIN is stored in full only
 * here (`NNN-NN-NNNN` or `NN-NNNNNNN`); it leaves the server only through the explicit reveal route, and audit rows
 * hold it masked. Not journal data: editable in closed years, audited (`payee.save`).
 */
export const payees = pgTable(
  "payees",
  {
    id: id(),
    companyId: companyId(),
    name: text("name").notNull(),
    is1099: boolean("is_1099").notNull().default(false),
    entityType: text("entity_type").$type<EntityType>(),
    legalServices: boolean("legal_services").notNull().default(false),
    tinType: text("tin_type").$type<TinType>(),
    tin: text("tin"),
    w9ReceivedOn: date("w9_received_on", { mode: "string" }),
    addressStreet: text("address_street"),
    addressCity: text("address_city"),
    addressState: text("address_state").$type<UsState>(),
    addressZip: text("address_zip"),
    email: text("email"),
    archived: boolean("archived").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    /** Target of payee_aliases' (company_id, payee_id) key. */
    unique("payees_company_id_id_uq").on(t.companyId, t.id),
    check("payees_tin_has_type", sql`${t.tin} is null or ${t.tinType} is not null`),
  ],
);

/** A payee key (`payeeKey` of a bank row's counterparty or description) that belongs to a payee; one per company. */
export const payeeAliases = pgTable(
  "payee_aliases",
  {
    companyId: companyId(),
    payeeId: text("payee_id").notNull(),
    aliasKey: text("alias_key").notNull(),
  },
  (t) => [
    unique("payee_aliases_company_key_uq").on(t.companyId, t.aliasKey),
    index("payee_aliases_payee_idx").on(t.payeeId),
    foreignKey({
      name: "payee_aliases_payee_same_company_fk",
      columns: [t.companyId, t.payeeId],
      foreignColumns: [payees.companyId, payees.id],
    }),
  ],
);

/**
 * The owner's tax-money settings, one row per company (`tax/tax-money.ts` owns writes): the account they keep tax
 * money in and the set-aside rate their tax professional gave them, with the day it was entered. Not journal data:
 * editable in closed years, audited (`tax_money.update`).
 */
export const taxMoneySettings = pgTable("tax_money_settings", {
  companyId: text("company_id")
    .primaryKey()
    .references(() => companies.id),
  taxAccountId: text("tax_account_id").references(() => sourceAccounts.id),
  rateBasisPoints: integer("rate_basis_points"),
  rateEnteredOn: date("rate_entered_on", { mode: "string" }),
  /** The owner's accountant's name (a first name is fine): words on owner screens only, never in exports. */
  accountantName: text("accountant_name"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * The tax professional's amount for one estimated-tax installment of a tax year, as the owner entered it. Keyed by
 * installment (1–4), not by date: computed due dates can move.
 */
export const estimatedTaxAmounts = pgTable(
  "estimated_tax_amounts",
  {
    companyId: companyId(),
    taxYear: integer("tax_year").notNull(),
    installment: integer("installment").notNull(),
    amountCents: cents("amount_cents").notNull(),
    enteredOn: date("entered_on", { mode: "string" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.taxYear, t.installment] }),
    check("estimated_tax_amounts_installment", sql`${t.installment} between 1 and 4`),
    check("estimated_tax_amounts_positive", sql`${t.amountCents} > 0`),
  ],
);

/** The day the owner marked one estimated-tax installment of a tax year paid (a manual tick; nothing is moved). */
export const estimatedTaxPaid = pgTable(
  "estimated_tax_paid",
  {
    companyId: companyId(),
    taxYear: integer("tax_year").notNull(),
    installment: integer("installment").notNull(),
    paidOn: date("paid_on", { mode: "string" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.companyId, t.taxYear, t.installment] }),
    check("estimated_tax_paid_installment", sql`${t.installment} between 1 and 4`),
  ],
);

/**
 * One reconciliation period of a source account, keyed by its statement end date: a balance the owner typed (when
 * neither Mercury nor a statement file gives one) and/or the reconciled mark. The mark keeps the ledger and statement
 * balances it was made with (natural terms), so a later change shows the period as changed since reconciled.
 */
export const reconciliations = pgTable(
  "reconciliations",
  {
    companyId: companyId(),
    sourceAccountId: text("source_account_id")
      .notNull()
      .references(() => sourceAccounts.id),
    endDate: date("end_date", { mode: "string" }).notNull(),
    typedEndingCents: cents("typed_ending_cents"),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    reconciledBy: text("reconciled_by"),
    reconciledLedgerCents: cents("reconciled_ledger_cents"),
    reconciledStatementCents: cents("reconciled_statement_cents"),
    reconciledSource: text("reconciled_source", { enum: ["mercury", "file", "typed"] }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.companyId, t.sourceAccountId, t.endDate] })],
);
