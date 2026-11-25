ALTER TABLE "invoice_lines" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Backfill: existing lines get the one invoice line order (src/invoices/line-order.ts), never random UUID order:
-- amount descending, description ascending (byte order, none last), ledger id (none last); id breaks the last tie
-- between lines equal in all three, which are interchangeable.
UPDATE "invoice_lines" AS il SET "sort_order" = o.n
FROM (
	SELECT "id", (row_number() OVER (
		PARTITION BY "invoice_id"
		ORDER BY "amount_cents" DESC, "description" COLLATE "C" ASC NULLS LAST, "ledger_id" COLLATE "C" ASC NULLS LAST, "id" COLLATE "C" ASC
	) - 1)::integer AS n
	FROM "invoice_lines"
) AS o
WHERE il."id" = o."id";--> statement-breakpoint
ALTER TABLE "payment_applications" ADD COLUMN "method" text DEFAULT 'import' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_applications" ADD COLUMN "journal_entry_id" text;--> statement-breakpoint
ALTER TABLE "payment_applications" ADD COLUMN "prior_lines" jsonb;--> statement-breakpoint
ALTER TABLE "payment_applications" ADD COLUMN "prior_method" text;--> statement-breakpoint
ALTER TABLE "payment_applications" ADD COLUMN "prior_status" text;--> statement-breakpoint
ALTER TABLE "payment_applications" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_applications" ADD CONSTRAINT "payment_applications_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "journal_lines_bank_transaction_idx" ON "journal_lines" USING btree ("bank_transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_applications_user_line_uq" ON "payment_applications" USING btree ("journal_line_id") WHERE "payment_applications"."method" = 'user';