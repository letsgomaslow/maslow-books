import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness, transactionEntryId } from "./helpers.ts";

/** The owner's pick for a group from Home's "Needs you", and its Undo (spec §5.2, §5.3). */
let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;

interface LedgerJson {
  id: string;
  sortCode: string;
  children: LedgerJson[];
}
interface DetailJson {
  entry: { reviewStatus: string };
  lines: { ledgerId: string; amountCents: string; bankTransactionId: string | null }[];
}
interface Picked {
  prior: { entryId: string; splits: { ledgerId: string; amountCents: string }[]; reviewStatus: string }[];
  ruleId: string | null;
}

async function ledgerId(code: string, company = w): Promise<string> {
  const flat = (nodes: LedgerJson[]): LedgerJson[] => nodes.flatMap((n) => [n, ...flat(n.children)]);
  const found = flat((await call<LedgerJson[]>(h, "GET", company("/ledgers"))).body).find((n) => n.sortCode === code);
  if (!found) throw new Error(`no ledger ${code}`);
  return found.id;
}
const detail = async (id: string) => (await call<DetailJson>(h, "GET", w(`/entries/${id}`))).body;
/** The entry's category lines as `ledgerId amount`. */
const categories = (d: DetailJson) =>
  d.lines.filter((l) => l.bankTransactionId === null).map((l) => `${l.ledgerId} ${l.amountCents}`);
const bankTotal = (d: DetailJson) =>
  d.lines.filter((l) => l.bankTransactionId !== null).reduce((sum, l) => sum + BigInt(l.amountCents), 0n);

describe("POST /entries/categorize and its undo", () => {
  it("puts every row on the category at minus its bank total, approves them, and Undo puts them back", async () => {
    const ids = [await transactionEntryId(h.db, h.workingId, "E6"), await transactionEntryId(h.db, h.workingId, "E9")];
    const before = await Promise.all(ids.map(detail));
    const meals = await ledgerId("55500");
    const r = await call<Picked>(h, "POST", w("/entries/categorize"), {
      entryIds: ids,
      ledgerId: meals,
      makeRule: true,
    });
    expect(r.status).toBe(200);
    expect(r.body.prior.map((p) => p.entryId)).toEqual(ids);
    expect(typeof r.body.prior[0]?.splits[0]?.amountCents).toBe("string");
    expect(typeof r.body.ruleId).toBe("string");
    const after = await Promise.all(ids.map(detail));
    after.forEach((d, i) => {
      expect(d.entry.reviewStatus).toBe("reviewed");
      expect(categories(d)).toEqual([`${meals} ${(-bankTotal(before[i] as DetailJson)).toString()}`]);
    });
    const rules = await call<{ id: string }[]>(h, "GET", w("/rules"));
    expect(rules.body.map((x) => x.id)).toContain(r.body.ruleId);

    const undo = await call(h, "POST", w("/entries/categorize/undo"), r.body);
    expect(undo.status).toBe(204);
    const restored = await Promise.all(ids.map(detail));
    restored.forEach((d, i) => {
      expect(d.entry.reviewStatus).toBe(before[i]?.entry.reviewStatus);
      expect(categories(d)).toEqual(categories(before[i] as DetailJson));
    });
    expect((await call<{ id: string }[]>(h, "GET", w("/rules"))).body.map((x) => x.id)).not.toContain(r.body.ruleId);
  });

  it("refuses the whole group with 409 CLOSED_PERIOD when a row is in a locked month", async () => {
    const open = await transactionEntryId(h.db, h.workingId, "E6");
    const locked = await transactionEntryId(h.db, h.workingId, "E4 Mercury Credit payment");
    const before = await detail(open);
    const r = await call<ErrorBody>(h, "POST", w("/entries/categorize"), {
      entryIds: [open, locked],
      ledgerId: await ledgerId("55500"),
      makeRule: false,
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("CLOSED_PERIOD");
    expect(await detail(open)).toEqual(before);
  });

  it("refuses the read-only mirror", async () => {
    const id = await transactionEntryId(h.db, h.mirrorId, "E6");
    const r = await call<ErrorBody>(h, "POST", m("/entries/categorize"), {
      entryIds: [id],
      ledgerId: await ledgerId("55500", m),
      makeRule: false,
    });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("READ_ONLY_COMPANY");
  });

  it.each([
    ["no rows", { entryIds: [], ledgerId: "x", makeRule: false }],
    ["no category", { entryIds: ["a"], makeRule: false }],
    ["makeRule not a boolean", { entryIds: ["a"], ledgerId: "x", makeRule: "yes" }],
  ])("validates the body: %s is 400", async (_name, body) => {
    const r = await call<ErrorBody>(h, "POST", w("/entries/categorize"), body);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("validates the undo body", async () => {
    const r = await call<ErrorBody>(h, "POST", w("/entries/categorize/undo"), { prior: [], ruleId: null });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
  });
});
