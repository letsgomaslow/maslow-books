import { eq } from "drizzle-orm";
import { zipSync } from "fflate";
import type { BooksDb } from "../db/client.ts";
import { companies } from "../db/schema.ts";
import { loadCompany } from "../ledger/company-state.ts";
import { getBusinessProfile } from "../profile/business-profile.ts";
import type { BusinessProfile } from "../profile/fields.ts";

// Helpers shared by the CPA package (`package.ts`) and the files for QuickBooks (`export/quickbooks/files.ts`), so
// neither imports the other.

/** One file of a download: its path in the zip, what it is (for a README) and its bytes. */
export interface PackageFile {
  path: string;
  about: string;
  bytes: Uint8Array;
}

export const text = (s: string): Uint8Array => new TextEncoder().encode(s);

/** `Riverbend Studio, Inc.` → `riverbend-studio-inc`; never empty. */
export function slugOf(name: string, fallback = "business"): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug === "" ? fallback : slug;
}

export interface Business {
  name: string;
  booksStartDate: string;
  accountingBasis: string;
  closeDate: string | null;
  taxesFiledThrough: string | null;
  profile: BusinessProfile;
}

export async function loadBusiness(db: BooksDb, companyId: string): Promise<Business> {
  await loadCompany(db, companyId);
  const [row] = await db.select().from(companies).where(eq(companies.id, companyId));
  if (!row) throw new Error(`Unknown company ${companyId}`);
  const profile = await getBusinessProfile(db, companyId);
  const name = profile.tradeName ?? profile.legalName ?? row.name;
  const { booksStartDate, accountingBasis, closeDate, taxesFiledThrough } = row;
  return { name, booksStartDate, accountingBasis, closeDate, taxesFiledThrough, profile };
}

/** The zip, with every file's time set to noon of `today` (local fields, as zip stores them): same input, same bytes. */
export function zip(files: PackageFile[], today: string): Uint8Array {
  const [y, m, d] = today.split("-").map(Number);
  const mtime = new Date(y ?? 1980, (m ?? 1) - 1, d ?? 1, 12);
  return zipSync(Object.fromEntries(files.map((f) => [f.path, [f.bytes, { mtime }]])));
}
