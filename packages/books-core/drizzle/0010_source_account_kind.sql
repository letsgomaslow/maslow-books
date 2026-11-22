ALTER TABLE "source_accounts" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "source_accounts" ADD COLUMN "institution" text;--> statement-breakpoint
ALTER TABLE "source_accounts" ADD COLUMN "last4" text;--> statement-breakpoint
ALTER TABLE "source_accounts" ADD COLUMN "archived" boolean DEFAULT false NOT NULL;