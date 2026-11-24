CREATE TABLE "payee_aliases" (
	"company_id" text NOT NULL,
	"payee_id" text NOT NULL,
	"alias_key" text NOT NULL,
	CONSTRAINT "payee_aliases_company_key_uq" UNIQUE("company_id","alias_key")
);
--> statement-breakpoint
CREATE TABLE "payees" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"name" text NOT NULL,
	"is_1099" boolean DEFAULT false NOT NULL,
	"entity_type" text,
	"legal_services" boolean DEFAULT false NOT NULL,
	"tin_type" text,
	"tin" text,
	"w9_received_on" date,
	"address_street" text,
	"address_city" text,
	"address_state" text,
	"address_zip" text,
	"email" text,
	"archived" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payees_company_id_id_uq" UNIQUE("company_id","id"),
	CONSTRAINT "payees_tin_has_type" CHECK ("payees"."tin" is null or "payees"."tin_type" is not null)
);
--> statement-breakpoint
ALTER TABLE "payee_aliases" ADD CONSTRAINT "payee_aliases_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payee_aliases" ADD CONSTRAINT "payee_aliases_payee_same_company_fk" FOREIGN KEY ("company_id","payee_id") REFERENCES "public"."payees"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payees" ADD CONSTRAINT "payees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payee_aliases_payee_idx" ON "payee_aliases" USING btree ("payee_id");