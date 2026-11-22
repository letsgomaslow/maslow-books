CREATE TABLE "business_profiles" (
	"company_id" text PRIMARY KEY NOT NULL,
	"legal_name" text,
	"trade_name" text,
	"legal_structure" text,
	"tax_classification" text,
	"ein" text,
	"formation_state" text,
	"date_formed" date,
	"registered_states" text[] DEFAULT '{}'::text[] NOT NULL,
	"naics_code" text,
	"address_street" text,
	"address_city" text,
	"address_state" text,
	"address_zip" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;