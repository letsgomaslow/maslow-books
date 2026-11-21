import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { createCompany, detectCleanupTasks, importMercuryExport, type TaskRow } from "../src/index.ts";
import { newTestDb } from "./helpers.ts";

const FIXTURE = fileURLToPath(new URL("./fixtures/mercury-export-mini", import.meta.url));

interface Detail {
  amountCents: string;
  priorPeriod: boolean;
  ledgerName?: string;
}

const detail = (t: TaskRow): Detail => t.detail as Detail;

describe("detectCleanupTasks", () => {
  let db: BooksDb;
  let companyId: string;
  beforeAll(async () => {
    db = await newTestDb();
    ({ id: companyId } = await createCompany(db, { name: "Mini working", booksStartDate: "2025-01-01", kind: "working" }));
    await importMercuryExport(db, { exportDir: FIXTURE, companyId, mode: "working", actor: "test" });
  });
  afterAll(async () => {
    await db.$client.close();
  });

  it("raises exactly the five expected tasks, then nothing on a re-run", async () => {
    const first = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(first.created).toBe(5);
    const kinds = first.open.map((t) => t.kind).sort();
    expect(kinds).toEqual([
      "automatedEquityCategorization",
      "cardPaymentToCardPayable",
      "clearingBalanceNonZero",
      "debtWithoutOrigination",
      "uncategorizedBalance",
    ]);
    const byKind = new Map(first.open.map((t) => [t.kind, t]));
    const get = (k: string): TaskRow => {
      const t = byKind.get(k);
      if (!t) throw new Error(`missing ${k}`);
      return t;
    };

    expect(detail(get("cardPaymentToCardPayable"))).toMatchObject({ amountCents: "30000", priorPeriod: true });
    expect(get("cardPaymentToCardPayable").periodDate).toBe("2025-08-01");
    expect(detail(get("clearingBalanceNonZero"))).toMatchObject({ amountCents: "15000", ledgerName: "Transfers Between Accounts" });
    expect(detail(get("uncategorizedBalance"))).toMatchObject({ amountCents: "750", priorPeriod: false });
    expect(detail(get("debtWithoutOrigination"))).toMatchObject({ amountCents: "-10000", ledgerName: "Short Term Debt" });
    expect(get("automatedEquityCategorization").periodDate).toBe("2026-03-01");
    expect(detail(get("automatedEquityCategorization")).priorPeriod).toBe(false);

    const second = await detectCleanupTasks(db, companyId, { asOf: "2026-03-31" });
    expect(second.created).toBe(0);
    expect(second.open).toHaveLength(5);
  });
});
