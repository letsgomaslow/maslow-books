import { fileURLToPath } from "node:url";
import {
  type BooksDb,
  closeDatabase,
  createCompany,
  type ImportMode,
  importMercuryExport,
  openDatabase,
  schema,
} from "@maslow/books-core";
import { assertUnderTemp } from "./temp-dir.ts";

/** The synthetic E1–E9 Mercury export (never real data). */
export const FIXTURE = fileURLToPath(
  new URL("../../../packages/books-core/test/fixtures/mercury-export-mini", import.meta.url),
);

/**
 * The CLI's company names, kinds and Mercury roles. The UI opens on the first real (non-demo) working business, so
 * "Working books" here; nothing in the app keys on the name.
 */
const COMPANIES: { name: string; kind: ImportMode }[] = [
  { name: "Working books", kind: "working" },
  { name: "Mercury mirror", kind: "mirror" },
];
/** The fixture's first entry date, as `books import` would derive it. */
const BOOKS_START = "2025-01-01";

async function importInto(db: BooksDb, name: string, kind: ImportMode): Promise<void> {
  const { id } = await createCompany(db, { name, booksStartDate: BOOKS_START, kind, mercuryRole: kind }, "e2e");
  await importMercuryExport(db, { exportDir: FIXTURE, companyId: id, mode: kind, actor: "e2e" });
  if (kind === "working") await addOpenInvoice(db, id);
}

/**
 * INV-0002: an open April 2026 invoice (stored `open`, the export's word: ruling G8) to INV-0001's customer, due
 * Apr 30 (so the app shows it Overdue), one line on Sales Revenue, for the invoice-matching workflow. A test seed's
 * direct insert, as the export would bring an invoice: no journal entry, so no report changes.
 */
async function addOpenInvoice(db: BooksDb, companyId: string): Promise<void> {
  const customer = (await db.select().from(schema.customers)).find(
    (c) => c.companyId === companyId && c.name === "Example Customer LLC",
  );
  const sales = (await db.select().from(schema.ledgers)).find(
    (l) => l.companyId === companyId && l.name === "Sales Revenue",
  );
  if (!customer || !sales) throw new Error("the fixture has no Example Customer LLC or no Sales Revenue ledger");
  const [invoice] = await db
    .insert(schema.invoices)
    .values({
      companyId,
      referenceNumber: "INV-0002",
      customerId: customer.id,
      effectiveDate: "2026-04-01",
      dueDate: "2026-04-30",
      status: "open",
      grossCents: 125_000n,
      remainingCents: 125_000n,
    })
    .returning({ id: schema.invoices.id });
  if (!invoice) throw new Error("INV-0002 was not inserted");
  await db.insert(schema.invoiceLines).values({
    companyId,
    invoiceId: invoice.id,
    ledgerId: sales.id,
    description: "Design services",
    amountCents: 125_000n,
    sortOrder: 0,
  });
}

/**
 * Imports the mini fixture into the working books and the Mercury mirror in `dataDir` (as
 * `books import --mode working|mirror` would), then closes the database, releasing its lock for the server.
 */
export async function seedDataDir(dataDir: string): Promise<void> {
  await assertUnderTemp(dataDir);
  const db = await openDatabase({ dataDir });
  try {
    for (const c of COMPANIES) await importInto(db, c.name, c.kind);
  } finally {
    await closeDatabase(db);
  }
}

// `node e2e/seed.ts <dataDir>`: seeding runs in its own Node process, like the server, so PGlite never loads
// inside the Playwright runner.
if (import.meta.main) {
  const dataDir = process.argv[2];
  if (!dataDir) throw new Error("usage: node e2e/seed.ts <dataDir>");
  await seedDataDir(dataDir);
}
