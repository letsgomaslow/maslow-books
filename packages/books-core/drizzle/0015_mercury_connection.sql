CREATE TABLE "mercury_connections" (
	"company_id" text PRIMARY KEY NOT NULL,
	"token_last4" text,
	"connected_at" timestamp with time zone,
	"org_id" text,
	"org_name" text,
	"sync_start" date,
	"status" text DEFAULT 'notConnected' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mercury_connections" ADD CONSTRAINT "mercury_connections_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;