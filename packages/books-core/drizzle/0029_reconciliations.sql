CREATE TABLE "reconciliations" (
	"company_id" text NOT NULL,
	"source_account_id" text NOT NULL,
	"end_date" date NOT NULL,
	"typed_ending_cents" bigint,
	"reconciled_at" timestamp with time zone,
	"reconciled_by" text,
	"reconciled_ledger_cents" bigint,
	"reconciled_statement_cents" bigint,
	"reconciled_source" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reconciliations_company_id_source_account_id_end_date_pk" PRIMARY KEY("company_id","source_account_id","end_date")
);
--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reconciliations" ADD CONSTRAINT "reconciliations_source_account_id_source_accounts_id_fk" FOREIGN KEY ("source_account_id") REFERENCES "public"."source_accounts"("id") ON DELETE no action ON UPDATE no action;