import { asc, sql } from "drizzle-orm";
import type { BooksDb } from "../db/client.ts";
import { companies, ledgers } from "../db/schema.ts";

/** The two equity ledgers every balance sheet needs; Mercury's chart carries the same purposes. */
const EARNINGS_LEDGERS = [
  { sortCode: "80200", name: "Retained Earnings", requiredPurpose: "retainedEarnings" },
  { sortCode: "80300", name: "Current Year Earnings", requiredPurpose: "currentYearEarnings" },
] as const;

/**
 * Create a company with its retained-earnings and current-year-earnings ledgers seeded (the balance sheet
 * throws without them). The importer adopts these instead of adding duplicates.
 */
export async function createCompany(
  db: BooksDb,
  input: { name: string; booksStartDate: string; kind?: "working" | "mirror" },
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(companies).values({
      id,
      name: input.name,
      booksStartDate: input.booksStartDate,
      kind: input.kind ?? "working",
    });
    await tx.insert(ledgers).values(
      EARNINGS_LEDGERS.map((l) => ({
        ...l,
        id: crypto.randomUUID(),
        companyId: id,
        type: "equity" as const,
        subType: "retainedEarnings",
        normalSide: "credit" as const,
        isRequired: true,
      })),
    );
  });
  return { id };
}

export interface CompanySummary {
  id: string;
  name: string;
  kind: "working" | "mirror";
  closeDate: string | null;
  /** Years up to this date have filed tax returns and can't be reopened; null until the owner sets it. */
  taxesFiledThrough: string | null;
  booksStartDate: string;
}

/** Every company, working books first, then by name. */
export async function listCompanies(db: BooksDb): Promise<CompanySummary[]> {
  return db
    .select({
      id: companies.id,
      name: companies.name,
      kind: companies.kind,
      closeDate: companies.closeDate,
      taxesFiledThrough: companies.taxesFiledThrough,
      booksStartDate: companies.booksStartDate,
    })
    .from(companies)
    .orderBy(sql`${companies.kind} = 'mirror'`, asc(companies.name), asc(companies.id));
}
