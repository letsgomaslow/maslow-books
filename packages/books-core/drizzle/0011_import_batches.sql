CREATE TABLE "files" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"sha256" text NOT NULL,
	"file_name" text NOT NULL,
	"media_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"source_account_id" text NOT NULL,
	"statement_kind" text NOT NULL,
	"format" text NOT NULL,
	"extractor" text NOT NULL,
	"file_id" text,
	"status" text DEFAULT 'staged' NOT NULL,
	"period_start" date,
	"period_end" date,
	"beginning_cents" bigint,
	"ending_cents" bigint,
	"balance_source" text,
	"csv_mapping" jsonb,
	"profile_id" text,
	"effects" jsonb,
	"parse_reason" text,
	"parse_message" text,
	"warnings" jsonb,
	"ai_provider_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"posted_at" timestamp with time zone,
	"undone_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "import_rows" (
	"id" text PRIMARY KEY NOT NULL,
	"batch_id" text NOT NULL,
	"company_id" text NOT NULL,
	"idx" integer NOT NULL,
	"date" date NOT NULL,
	"description" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"running_balance_cents" bigint,
	"bank_ref" text,
	"page" integer,
	"excluded" boolean DEFAULT false NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"added" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"decision" text,
	"duplicate_of_bank_transaction_id" text,
	"duplicate_of_import_row_id" text,
	"ledger_id" text,
	"category_source" text,
	"rule_id" text,
	"transfer" jsonb,
	"posted_bank_transaction_id" text,
	"posted_entry_id" text
);
--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "import_batch_id" text;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "fingerprint" text;--> statement-breakpoint
ALTER TABLE "bank_transactions" ADD COLUMN "fingerprint_occurrence" integer;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "import_batch_id" text;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_source_account_id_source_accounts_id_fk" FOREIGN KEY ("source_account_id") REFERENCES "public"."source_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "files_company_sha256_uq" ON "files" USING btree ("company_id","sha256");--> statement-breakpoint
CREATE INDEX "import_batches_company_account_idx" ON "import_batches" USING btree ("company_id","source_account_id");--> statement-breakpoint
CREATE INDEX "import_rows_batch_idx" ON "import_rows" USING btree ("batch_id","idx");--> statement-breakpoint
CREATE INDEX "bank_transactions_import_batch_idx" ON "bank_transactions" USING btree ("import_batch_id");--> statement-breakpoint
CREATE INDEX "journal_entries_import_batch_idx" ON "journal_entries" USING btree ("import_batch_id");