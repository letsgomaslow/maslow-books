ALTER TABLE "companies" ADD COLUMN "is_demo" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "onboarded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "mercury_role" text;--> statement-breakpoint
ALTER TABLE "ledgers" ADD COLUMN "tax_category" text;--> statement-breakpoint
-- The CLI finds the Mercury companies by role from now on, so the owner can rename "Working books".
UPDATE "companies" SET "mercury_role" = 'working' WHERE "name" = 'Working books' AND "kind" = 'working';--> statement-breakpoint
UPDATE "companies" SET "mercury_role" = 'mirror' WHERE "name" = 'Mercury mirror' AND "kind" = 'mirror';--> statement-breakpoint
-- Books that already exist were set up before onboarding existed: they never go through the wizard.
UPDATE "companies" SET "onboarded_at" = coalesce("created_at", now()) WHERE "onboarded_at" IS NULL;
