ALTER TABLE "import_rows" ADD COLUMN "dismissed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Before this column, a held row decided skip with no correction could only have been dismissed by the user.
UPDATE "import_rows" SET "dismissed" = true WHERE "status" = 'held' AND "decision" = 'skip' AND "posted_entry_id" IS NULL;
