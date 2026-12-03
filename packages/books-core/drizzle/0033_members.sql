CREATE TABLE "approved_creators" (
	"email" text PRIMARY KEY NOT NULL,
	"approved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text
);
--> statement-breakpoint
CREATE TABLE "company_members" (
	"id" text PRIMARY KEY NOT NULL,
	"company_id" text NOT NULL,
	"clerk_user_id" text,
	"email" text NOT NULL,
	"display_name" text,
	"role" text NOT NULL,
	"invited_by" text,
	"invited_at" timestamp with time zone DEFAULT now() NOT NULL,
	"invite_expires_at" timestamp with time zone,
	"invite_sent_at" timestamp with time zone,
	"clerk_invitation_id" text,
	"joined_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" text,
	CONSTRAINT "company_members_role" CHECK ("company_members"."role" in ('viewer', 'bookkeeper', 'accountant', 'owner'))
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "actor_role" text;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "clerk_org_id" text;--> statement-breakpoint
ALTER TABLE "company_members" ADD CONSTRAINT "company_members_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "company_members_company_email_uq" ON "company_members" USING btree ("company_id","email") WHERE "company_members"."revoked_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "company_members_company_user_uq" ON "company_members" USING btree ("company_id","clerk_user_id") WHERE "company_members"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "company_members_user_idx" ON "company_members" USING btree ("clerk_user_id");--> statement-breakpoint
ALTER TABLE "companies" ADD CONSTRAINT "companies_clerk_org_id_unique" UNIQUE("clerk_org_id");