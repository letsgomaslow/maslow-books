ALTER TABLE "customers" ADD COLUMN "ext_books_id" text;--> statement-breakpoint
ALTER TABLE "tag_groups" ADD COLUMN "ext_books_id" text;--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN "ext_books_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "customers_company_ext_books_id_uq" ON "customers" USING btree ("company_id","ext_books_id");--> statement-breakpoint
CREATE UNIQUE INDEX "journal_lines_company_ext_books_id_uq" ON "journal_lines" USING btree ("company_id","ext_books_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tag_groups_company_ext_books_id_uq" ON "tag_groups" USING btree ("company_id","ext_books_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tags_company_ext_books_id_uq" ON "tags" USING btree ("company_id","ext_books_id");