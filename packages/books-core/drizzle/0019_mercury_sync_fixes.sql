ALTER TABLE "mercury_accounts" ADD COLUMN "sign_verified_on" date;--> statement-breakpoint
ALTER TABLE "mercury_sync_state" ADD COLUMN "books_pull_diagnostic" text;--> statement-breakpoint
ALTER TABLE "mercury_sync_state" ADD COLUMN "books_not_found_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "mercury_sync_state" ADD COLUMN "books_not_found_on" date;