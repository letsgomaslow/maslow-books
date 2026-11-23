CREATE TABLE "mercury_books_categorizations" (
	"company_id" text NOT NULL,
	"mercury_txn_id" text NOT NULL,
	"books_entry_id" text NOT NULL,
	"lines" jsonb NOT NULL,
	"method" text,
	"confidence" double precision,
	"review_status" text,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mercury_books_categorizations_company_id_mercury_txn_id_pk" PRIMARY KEY("company_id","mercury_txn_id")
);
--> statement-breakpoint
CREATE TABLE "shadow_decisions" (
	"company_id" text NOT NULL,
	"entry_id" text NOT NULL,
	"decision" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	CONSTRAINT "shadow_decisions_company_id_entry_id_pk" PRIMARY KEY("company_id","entry_id")
);
--> statement-breakpoint
ALTER TABLE "mercury_sync_state" ADD COLUMN "books_ended_on" date;--> statement-breakpoint
ALTER TABLE "mercury_sync_state" ADD COLUMN "books_pull" text;--> statement-breakpoint
ALTER TABLE "mercury_books_categorizations" ADD CONSTRAINT "mercury_books_categorizations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shadow_decisions" ADD CONSTRAINT "shadow_decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;