ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_company_id_id_uq" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "ledgers" ADD CONSTRAINT "ledgers_company_id_id_uq" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_same_company_fk" FOREIGN KEY ("company_id","journal_entry_id") REFERENCES "public"."journal_entries"("company_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_ledger_same_company_fk" FOREIGN KEY ("company_id","ledger_id") REFERENCES "public"."ledgers"("company_id","id") ON DELETE no action ON UPDATE no action;
