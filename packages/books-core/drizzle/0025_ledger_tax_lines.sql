CREATE TABLE "ledger_tax_lines" (
	"company_id" text NOT NULL,
	"ledger_id" text NOT NULL,
	"form" text NOT NULL,
	"tax_year" integer,
	"line_key" text NOT NULL,
	"source" text DEFAULT 'user' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_tax_lines_uq" UNIQUE NULLS NOT DISTINCT("company_id","ledger_id","form","tax_year")
);
--> statement-breakpoint
ALTER TABLE "ledger_tax_lines" ADD CONSTRAINT "ledger_tax_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_tax_lines" ADD CONSTRAINT "ledger_tax_lines_ledger_same_company_fk" FOREIGN KEY ("company_id","ledger_id") REFERENCES "public"."ledgers"("company_id","id") ON DELETE no action ON UPDATE no action;