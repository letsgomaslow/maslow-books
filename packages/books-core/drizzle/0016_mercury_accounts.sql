CREATE TABLE "mercury_accounts" (
	"company_id" text NOT NULL,
	"mercury_account_id" text NOT NULL,
	"source" text NOT NULL,
	"name" text NOT NULL,
	"kind" text,
	"last4" text,
	"status" text,
	"source_account_id" text,
	"mapping" text,
	"card_sign" text,
	"card_sign_evidence" jsonb,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mercury_accounts_company_id_mercury_account_id_pk" PRIMARY KEY("company_id","mercury_account_id")
);
--> statement-breakpoint
ALTER TABLE "mercury_accounts" ADD CONSTRAINT "mercury_accounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mercury_accounts" ADD CONSTRAINT "mercury_accounts_source_account_id_source_accounts_id_fk" FOREIGN KEY ("source_account_id") REFERENCES "public"."source_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mercury_accounts_source_account_uq" ON "mercury_accounts" USING btree ("company_id","source_account_id") WHERE "mercury_accounts"."mapping" is not null and "mercury_accounts"."source_account_id" is not null;