ALTER TABLE "customers" ADD COLUMN "ext_ar_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "ext_ar_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "ar_status" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "ar_payments" jsonb;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "ar_updated_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "customers_company_ext_ar_id_uq" ON "customers" USING btree ("company_id","ext_ar_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_company_ext_ar_id_uq" ON "invoices" USING btree ("company_id","ext_ar_id");