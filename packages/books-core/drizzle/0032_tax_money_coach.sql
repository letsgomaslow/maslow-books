CREATE TABLE "estimated_tax_paid" (
	"company_id" text NOT NULL,
	"tax_year" integer NOT NULL,
	"installment" integer NOT NULL,
	"paid_on" date NOT NULL,
	CONSTRAINT "estimated_tax_paid_company_id_tax_year_installment_pk" PRIMARY KEY("company_id","tax_year","installment"),
	CONSTRAINT "estimated_tax_paid_installment" CHECK ("estimated_tax_paid"."installment" between 1 and 4)
);
--> statement-breakpoint
ALTER TABLE "tax_money_settings" ADD COLUMN "accountant_name" text;--> statement-breakpoint
ALTER TABLE "estimated_tax_paid" ADD CONSTRAINT "estimated_tax_paid_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;