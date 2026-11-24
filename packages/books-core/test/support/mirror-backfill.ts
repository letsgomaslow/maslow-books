// The Dec 28 refresh scene for `backfillFromMirror`: a working company holding one synced banking row (m-2) whose
// Mercury Books categorization no daily pull stored, and a mirror imported from a refreshed export that holds Books'
// entry for it. Synthetic data only (the mini export plus one Figma payment).
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bankTransactions } from "../../src/db/schema.ts";
import {
  closeDatabase,
  createCompany,
  importMercuryExport,
  listSourceAccounts,
  openDatabase,
  readMercuryExport,
} from "../../src/index.ts";
import { MINI_EXPORT, withFixtureCopy } from "../helpers.ts";

/** A copy of the mini export that also holds Mercury Books' entry for synced transaction m-2 (Software). */
export async function addSyncedEntry(dir: string): Promise<void> {
  const data = await readMercuryExport(dir);
  const ledger = (code: string) => data.ledgers.find((l) => l.sortCode === code)?.id ?? "";
  const checking = data.sourceAccounts.find((a) => a.name === "Mercury Checking")?.id ?? "";
  const entry = {
    id: "books-m-2",
    description: "Figma",
    datetime: "2026-03-04T12:00:00Z",
    creationSource: "transaction",
    reviewStatus: "unreviewed",
    autocatResult: { method: "llmClassifier", confidence: 0.82 },
    lineEntries: [
      {
        id: "m2-bank",
        amount: 40.5,
        debitCredit: "credit",
        ledgerId: ledger("1101"),
        transactionId: "tx-m-2",
        transaction: { id: "tx-m-2", externalMetadataId: "m-2" },
      },
      { id: "m2-cat", amount: 40.5, debitCredit: "debit", ledgerId: ledger("54020"), transactionId: null },
    ],
  };
  const tx = {
    id: "tx-m-2",
    sourceAccountId: checking,
    amount: -40.5,
    datetime: "2026-03-04T12:00:00Z",
    description: "Figma",
    postedStatus: "posted",
  };
  const append = async (file: string, record: unknown) => {
    const existing = (await readFile(file, "utf8")).trimEnd();
    await writeFile(file, `${existing}\n${JSON.stringify(record)}\n`);
  };
  await append(join(dir, "journal-entries", "2026-03.jsonl"), entry);
  await append(join(dir, "transactions", checking, "2026.jsonl"), tx);
}

/**
 * Seeds `dataDir` (on disk) for the CLI: the working books (role `working`) from the mini export plus synced row m-2
 * (an import batch set, no categorization pulled), and the mirror (role `mirror`) from the export copy that carries
 * `books-m-2`. Closes the database, so another process can open it.
 */
export async function seedSyncedWithMirror(dataDir: string): Promise<void> {
  const db = await openDatabase({ dataDir });
  try {
    const { id: companyId } = await createCompany(db, {
      name: "Working books",
      booksStartDate: "2025-01-01",
      kind: "working",
      mercuryRole: "working",
    });
    await importMercuryExport(db, { exportDir: MINI_EXPORT, companyId, mode: "working", actor: "test" });
    const checking = (await listSourceAccounts(db, companyId)).find((a) => a.name === "Mercury Checking");
    if (!checking) throw new Error("the mini export has no Mercury Checking");
    await db.insert(bankTransactions).values({
      companyId,
      sourceAccountId: checking.id,
      extBankId: "m-2",
      amountCents: -4050n,
      description: "Figma",
      importBatchId: "sync-batch-m-2",
    });
    const { id: mirrorId } = await createCompany(db, {
      name: "Mercury mirror",
      booksStartDate: "2025-01-01",
      kind: "mirror",
      mercuryRole: "mirror",
    });
    await withFixtureCopy(addSyncedEntry, async (dir) => {
      await importMercuryExport(db, { exportDir: dir, companyId: mirrorId, mode: "mirror", actor: "test" });
    });
  } finally {
    await closeDatabase(db);
  }
}
