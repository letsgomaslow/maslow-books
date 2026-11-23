ALTER TABLE "import_batches" ADD COLUMN "must_acknowledge" jsonb;--> statement-breakpoint
ALTER TABLE "import_batches" ADD COLUMN "acknowledged_at" timestamp with time zone;