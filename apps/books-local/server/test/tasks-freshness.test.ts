import type { BooksDb } from "@maslow/books-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { redetect } from "../redetect.ts";
import { call, type Harness, journalEntryId, startHarness, transactionEntryId } from "./helpers.ts";

/** Every write that can change what the detectors see re-runs detection in the same request. */
let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;

interface TaskJson {
  id: string;
  kind: string;
  status: string;
  journalEntryId: string | null;
  detail: { amountCents?: string; autoResolved?: boolean };
}
interface LedgerJson {
  id: string;
  sortCode: string;
  children: LedgerJson[];
}

async function ledgerId(code: string): Promise<string> {
  const flat = (nodes: LedgerJson[]): LedgerJson[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
  const found = flat((await call<LedgerJson[]>(h, "GET", w("/ledgers"))).body).find((n) => n.sortCode === code);
  if (!found) throw new Error(`no ledger ${code}`);
  return found.id;
}

const tasks = async (): Promise<TaskJson[]> => (await call<TaskJson[]>(h, "GET", w("/tasks"))).body;
const taskFor = async (entryId: string): Promise<TaskJson | undefined> =>
  (await tasks()).find((t) => t.journalEntryId === entryId);

describe("cleanup tasks stay current after writes", () => {
  it("categorizing the uncategorized entry resolves its task with no re-check", async () => {
    expect((await call(h, "POST", w("/tasks/refresh"), { asOf: "2026-03-31" })).status).toBe(200);
    const e8 = await transactionEntryId(h.db, h.workingId, "E8");
    expect((await taskFor(e8))?.status).toBe("open");
    const put = await call(h, "PUT", w(`/entries/${e8}/categorization`), {
      splits: [{ ledgerId: await ledgerId("55500"), amountCents: "750" }],
    });
    expect(put.status).toBe(200);
    expect(await taskFor(e8)).toMatchObject({ status: "resolved", detail: { autoResolved: true } });
  });

  it("a manual entry to Uncategorized raises a task at once, and deleting it resolves the task", async () => {
    const posted = await call<{ id: string }>(h, "POST", w("/journal-entries"), {
      date: "2026-03-15",
      description: "Mystery spend",
      lines: [
        { ledgerId: await ledgerId("59900"), amountCents: "400" },
        { ledgerId: await ledgerId("1101"), amountCents: "-400" },
      ],
    });
    expect(posted.status).toBe(201);
    expect((await taskFor(posted.body.id))?.status).toBe("open");
    expect((await call(h, "DELETE", w(`/journal-entries/${posted.body.id}`))).status).toBe(204);
    expect((await tasks()).filter((t) => t.status === "open" && t.journalEntryId === posted.body.id)).toEqual([]);
  });

  it("a correction re-detects the balances it moves", async () => {
    const clearing = async () => (await tasks()).find((t) => t.kind === "clearingBalanceNonZero");
    expect((await clearing())?.detail.amountCents).toBe("15000");
    const r = await call(h, "POST", w("/corrections"), {
      correctsEntryId: await journalEntryId(h.db, h.workingId, "E4"),
      lines: [
        { ledgerId: await ledgerId("21000"), amountCents: "-30000" },
        { ledgerId: await ledgerId("19000"), amountCents: "30000" },
      ],
      note: "was a transfer",
    });
    expect(r.status).toBe(201);
    expect((await clearing())?.detail.amountCents).toBe("45000");
  });
});

describe("redetect", () => {
  it("logs a detection failure instead of failing the already-committed write", async () => {
    const broken = { transaction: () => Promise.reject(new Error("detector broke")) } as unknown as BooksDb;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(redetect(broken, "c1")).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("books: cleanup-task detection after a write failed", expect.any(Error));
    log.mockRestore();
  });
});
