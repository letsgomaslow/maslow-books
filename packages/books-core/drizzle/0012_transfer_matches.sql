CREATE TABLE "transfer_matches" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"kind" text NOT NULL,
	"from_bank_transaction_id" text NOT NULL,
	"to_bank_transaction_id" text NOT NULL,
	"method" text NOT NULL,
	"score" numeric,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"batch_id" text
);
--> statement-breakpoint
ALTER TABLE "transfer_matches" ADD CONSTRAINT "transfer_matches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_matches" ADD CONSTRAINT "transfer_matches_from_bank_transaction_id_bank_transactions_id_fk" FOREIGN KEY ("from_bank_transaction_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_matches" ADD CONSTRAINT "transfer_matches_to_bank_transaction_id_bank_transactions_id_fk" FOREIGN KEY ("to_bank_transaction_id") REFERENCES "public"."bank_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_matches" ADD CONSTRAINT "transfer_matches_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_matches_from_uq" ON "transfer_matches" USING btree ("from_bank_transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_matches_to_uq" ON "transfer_matches" USING btree ("to_bank_transaction_id");