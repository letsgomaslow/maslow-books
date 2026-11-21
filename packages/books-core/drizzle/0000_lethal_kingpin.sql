CREATE TABLE "companies" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"books_start_date" date NOT NULL,
	"accounting_basis" text DEFAULT 'cash' NOT NULL,
	"close_date" date,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"kind" text DEFAULT 'working' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now()
);
