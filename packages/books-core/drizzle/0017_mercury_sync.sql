CREATE TABLE "mercury_statements" (
	"company_id" text NOT NULL,
	"mercury_account_id" text NOT NULL,
	"end_date" date NOT NULL,
	"ledger_id" text NOT NULL,
	"ending_cents" bigint NOT NULL,
	"expected_cents" bigint NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mercury_statements_company_id_mercury_account_id_end_date_pk" PRIMARY KEY("company_id","mercury_account_id","end_date")
);
--> statement-breakpoint
CREATE TABLE "mercury_sync_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"ok" boolean,
	"error_code" text,
	"error_message" text,
	"counts" jsonb
);
--> statement-breakpoint
CREATE TABLE "mercury_sync_state" (
	"company_id" text PRIMARY KEY NOT NULL,
	"last_ok_at" timestamp with time zone,
	"last_posted_date" date
);
--> statement-breakpoint
CREATE TABLE "mercury_transactions" (
	"company_id" text NOT NULL,
	"mercury_id" text NOT NULL,
	"mercury_account_id" text NOT NULL,
	"card_id" text,
	"kind" text,
	"status" text,
	"amount_cents" bigint NOT NULL,
	"posted_at" timestamp with time zone,
	"created_at_mercury" timestamp with time zone,
	"counterparty_name" text,
	"bank_description" text,
	"note" text,
	"related" jsonb,
	"content_hash" text NOT NULL,
	"state" text NOT NULL,
	"import_row_id" text,
	"bank_transaction_id" text,
	"review" jsonb,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mercury_transactions_company_id_mercury_id_pk" PRIMARY KEY("company_id","mercury_id")
);
--> statement-breakpoint
ALTER TABLE "import_rows" ADD COLUMN "related_refs" jsonb;--> statement-breakpoint
ALTER TABLE "mercury_statements" ADD CONSTRAINT "mercury_statements_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mercury_statements" ADD CONSTRAINT "mercury_statements_ledger_id_ledgers_id_fk" FOREIGN KEY ("ledger_id") REFERENCES "public"."ledgers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mercury_sync_runs" ADD CONSTRAINT "mercury_sync_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mercury_sync_state" ADD CONSTRAINT "mercury_sync_state_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mercury_transactions" ADD CONSTRAINT "mercury_transactions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mercury_sync_runs_company_idx" ON "mercury_sync_runs" USING btree ("company_id","started_at");--> statement-breakpoint
CREATE INDEX "mercury_transactions_state_idx" ON "mercury_transactions" USING btree ("company_id","state");