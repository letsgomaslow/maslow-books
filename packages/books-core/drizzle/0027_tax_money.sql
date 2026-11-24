CREATE TABLE "estimated_tax_amounts" (
	"company_id" text NOT NULL,
	"tax_year" integer NOT NULL,
	"installment" integer NOT NULL,
	"amount_cents" bigint NOT NULL,
	"entered_on" date NOT NULL,
	CONSTRAINT "estimated_tax_amounts_company_id_tax_year_installment_pk" PRIMARY KEY("company_id","tax_year","installment"),
	CONSTRAINT "estimated_tax_amounts_installment" CHECK ("estimated_tax_amounts"."installment" between 1 and 4),
	CONSTRAINT "estimated_tax_amounts_positive" CHECK ("estimated_tax_amounts"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "tax_money_settings" (
	"company_id" text PRIMARY KEY NOT NULL,
	"tax_account_id" text,
	"rate_basis_points" integer,
	"rate_entered_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "estimated_tax_amounts" ADD CONSTRAINT "estimated_tax_amounts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_money_settings" ADD CONSTRAINT "tax_money_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_money_settings" ADD CONSTRAINT "tax_money_settings_tax_account_id_source_accounts_id_fk" FOREIGN KEY ("tax_account_id") REFERENCES "public"."source_accounts"("id") ON DELETE no action ON UPDATE no action;