import { date, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const companies = pgTable("companies", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  booksStartDate: date("books_start_date", { mode: "string" }).notNull(),
  accountingBasis: text("accounting_basis").notNull().default("cash"),
  closeDate: date("close_date", { mode: "string" }),
  timezone: text("timezone").notNull().default("UTC"),
  /** `working` | `mirror` */
  kind: text("kind", { enum: ["working", "mirror"] }).notNull().default("working"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});
