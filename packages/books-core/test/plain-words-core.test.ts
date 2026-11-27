// The plain-words guard for text core writes and the owner reads on screen (spec §5.12): cleanup task titles, Needs
// you items, checklist labels and import messages. Words come from the same list as the UI guard.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../books-ui/src/help/retired.ts";
import type { BooksDb } from "../src/db/client.ts";
import {
  journalLines,
  ledgers,
  mercuryAccounts,
  mercuryConnections,
  mercuryStatements,
  mercurySyncRuns,
  mercuryTransactions,
} from "../src/db/schema.ts";
import {
  CloseBlockedError,
  closeChecklist,
  createCompany,
  createSourceAccount,
  detectCleanupTasks,
  importMercuryExport,
  needsYou,
  newlyHeldWarnings,
  postBatch,
  stageRows,
  yearEndChecklist,
} from "../src/index.ts";
import { newTestDb, withFixtureCopy } from "./helpers.ts";

type Source = "tasks" | "needsYou" | "yearEnd" | "close" | "importGate";

/**
 * Retired words each source still writes today. Entries only ever shrink (ruling R8): Task 14 removes the words it
 * fixes and deletes sources left empty, and no task adds a word or a source. Task 16 asserts this is empty.
 */
const CORE_STILL_TO_FIX: Partial<Record<Source, string[]>> = {
  tasks: ["clearing balance", "posted"],
  needsYou: ["clearing balance", "posted"],
  yearEnd: ["clearing account", "tax line"],
  close: ["cleanup task", "cleanup tasks", "clearing account", "clearing balance"],
  importGate: ["closed period", "posted"],
};

/** Fails on a retired word `texts` show beyond the source's allowlist, and on an allowlisted word they no longer show. */
function expectPlain(source: Source, texts: string[]): void {
  expect(texts.length).toBeGreaterThan(0);
  const found = new Set(texts.flatMap(findRetiredWords));
  const allowed = CORE_STILL_TO_FIX[source] ?? [];
  const retired = [...found].filter((w) => !allowed.includes(w)).sort();
  const fixed = allowed.filter((w) => !found.has(w));
  expect({ source, retired, fixed }).toEqual({ source, retired: [], fixed: [] });
}

const AS_OF = "2026-03-31";

let db: BooksDb;
let companyId: string;

/** A line on a bank transaction, and the Checking ledger, from the mini export. */
async function exportFacts(): Promise<{ bankTransactionId: string; checking: string }> {
  const [line] = await db
    .select({ bankTransactionId: journalLines.bankTransactionId })
    .from(journalLines)
    .where(isNotNull(journalLines.bankTransactionId))
    .limit(1);
  const [checking] = await db
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(and(eq(ledgers.companyId, companyId), eq(ledgers.sortCode, "1101")));
  if (!line?.bankTransactionId || !checking) throw new Error("mini export changed");
  return { bankTransactionId: line.bankTransactionId, checking: checking.id };
}

/**
 * The Mercury side of the books: a connection, a synced transaction Mercury changed after it was booked, and a
 * statement the books disagree with (the two Mercury cleanup detectors).
 */
async function seedMercury(): Promise<void> {
  const { bankTransactionId, checking } = await exportFacts();
  await db
    .insert(mercuryConnections)
    .values({ companyId, tokenLast4: "1234", status: "connected", syncStart: "2026-01-01" });
  await db.insert(mercuryTransactions).values({
    companyId,
    mercuryId: "mx-changed",
    mercuryAccountId: "m-chk",
    amountCents: -1000n,
    contentHash: "h",
    state: "reviewNeeded",
    bankTransactionId,
    review: { summary: "the amount changed", changes: [] },
  });
  await db.insert(mercuryStatements).values({
    companyId,
    mercuryAccountId: "m-chk",
    endDate: "2026-02-28",
    ledgerId: checking,
    endingCents: 1n,
    expectedCents: 1n,
  });
}

/** Mercury accounts with each account problem Needs you words: refused statements, refused sign, paused, ended. */
async function seedSyncProblems(): Promise<void> {
  const account = async (name: string, kind: "checking" | "creditCard" | "savings") =>
    (await createSourceAccount(db, companyId, { name, kind }, "test")).id;
  const base = { companyId, mapping: "user" as const, status: "active" };
  await db.insert(mercuryAccounts).values([
    {
      ...base,
      mercuryAccountId: "m-ops",
      source: "accounts",
      name: "Ops Checking",
      sourceAccountId: await account("Ops Checking", "checking"),
      cardSign: "asIs",
      cardSignEvidence: [],
    },
    {
      ...base,
      mercuryAccountId: "m-card",
      source: "credit",
      name: "Team Card",
      sourceAccountId: await account("Team Card", "creditCard"),
    },
    {
      ...base,
      mercuryAccountId: "m-paused",
      source: "credit",
      name: "Travel Card",
      sourceAccountId: await account("Travel Card", "creditCard"),
      cardSignEvidence: [],
    },
    {
      ...base,
      mercuryAccountId: "m-ended",
      source: "accounts",
      name: "Old Savings",
      status: "closed",
      sourceAccountId: await account("Old Savings", "savings"),
    },
  ]);
  const unanswered = [
    { mercuryAccountId: "m-ops", step: "statements", code: "BAD_REQUEST" },
    { mercuryAccountId: "m-card", step: "sign", code: "NOT_FOUND" },
  ];
  await db.insert(mercurySyncRuns).values({
    companyId,
    startedAt: new Date("2026-03-30T10:00:00Z"),
    finishedAt: new Date("2026-03-30T10:01:00Z"),
    ok: true,
    counts: { accounts: [], unanswered },
  });
}

/**
 * Names are data, not app words (ruling R11): the mini export's card is "Mercury Credit", and task titles quote entry
 * descriptions. The guard imports a copy with a neutral name, so its allowlist holds only words core writes.
 */
async function neutralNames(dir: string): Promise<void> {
  const files = await readdir(dir, { recursive: true, withFileTypes: true });
  for (const f of files.filter((e) => e.isFile())) {
    const path = join(f.parentPath, f.name);
    await writeFile(path, (await readFile(path, "utf8")).replaceAll("Mercury Credit", "Summit card"));
  }
}

beforeAll(async () => {
  db = await newTestDb();
  ({ id: companyId } = await createCompany(db, { name: "Mini working", booksStartDate: "2025-01-01" }));
  await withFixtureCopy(neutralNames, (exportDir) =>
    importMercuryExport(db, { exportDir, companyId, mode: "working", actor: "test" }).then(() => undefined),
  );
  await seedMercury();
  await seedSyncProblems();
});
afterAll(async () => {
  await db.$client.close();
});

describe("words core writes for the owner", () => {
  it("cleanup task titles (tasks)", async () => {
    const { open } = await detectCleanupTasks(db, companyId, { asOf: AS_OF });
    // Every detector raised its task, so every title template is checked.
    expect(new Set(open.map((t) => t.kind)).size).toBe(6);
    expectPlain(
      "tasks",
      open.map((t) => t.title),
    );
  });

  it("Needs you items (needsYou)", async () => {
    const { items } = await needsYou(db, companyId, AS_OF);
    const texts = items.flatMap((i) => {
      if (i.kind === "syncProblem") return [i.message];
      if (i.kind === "toFix") return [i.title];
      return [];
    });
    expect(items.filter((i) => i.kind === "syncProblem")).toHaveLength(4);
    expectPlain("needsYou", texts);
  });

  it("year-end checklist labels and details (yearEnd)", async () => {
    const { items } = await yearEndChecklist(db, companyId, { taxYear: 2026, today: AS_OF });
    expectPlain(
      "yearEnd",
      items.flatMap((i) => [i.label, i.detail]),
    );
  });

  it("close checklist labels, and why a close is blocked (close)", async () => {
    const { items } = await closeChecklist(db, companyId, "2026-02-28", { today: AS_OF });
    expectPlain("close", [...items.map((i) => i.label), new CloseBlockedError(items).message]);
  });

  it("import messages: rows a lock catches, and a statement that can't be added yet (importGate)", async () => {
    const sourceAccountId = (await createSourceAccount(db, companyId, { name: "Spare", kind: "checking" }, "test")).id;
    const { batchId } = await stageRows(
      db,
      companyId,
      {
        sourceAccountId,
        statementKind: "bank",
        format: "csv",
        extractor: "csv",
        rows: [
          {
            index: 0,
            date: "2026-03-02",
            description: "COFFEE",
            amountCents: -500n,
            runningBalanceCents: null,
            bankRef: null,
            page: null,
          },
        ],
        balances: {
          periodStart: "2026-03-01",
          periodEnd: "2026-03-31",
          beginningCents: 0n,
          endingCents: 999n,
          source: "file",
        },
      },
      "test",
    );
    const blocked = await postBatch(db, companyId, batchId, "test").then(
      () => "",
      (e: Error) => e.message,
    );
    expect(blocked).not.toBe("");
    expectPlain("importGate", [...newlyHeldWarnings(1), ...newlyHeldWarnings(2), blocked]);
  });
});
