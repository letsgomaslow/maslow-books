import { schema, stageRows } from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, type ErrorBody, type Harness, startHarness, transactionEntryId } from "./helpers.ts";

let h: Harness;
let meals: string;
beforeAll(async () => {
  h = await startHarness();
  const [row] = await h.db
    .select({ id: schema.ledgers.id })
    .from(schema.ledgers)
    .where(and(eq(schema.ledgers.companyId, h.workingId), eq(schema.ledgers.sortCode, "55500")));
  meals = row?.id ?? "";
});
afterAll(async () => {
  await h.close();
});

interface RuleJson {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  match: { descriptionContains: string[]; direction?: string; maxCents?: string };
  ledgerId: string;
  ledgerName: string;
  hitCount: number;
  lastAppliedAt: string | null;
  createdAt: string;
}

const w = (path: string) => `/api/companies/${h.workingId}${path}`;

describe("rules", () => {
  it("a match on another business's account is 404 and stores nothing", async () => {
    const theirs = await call<{ id: string }[]>(h, "GET", `/api/companies/${h.mirrorId}/source-accounts`);
    const match = { descriptionContains: ["SOMETHING"], sourceAccountId: theirs.body[0]?.id };
    expect(match.sourceAccountId).toEqual(expect.any(String));
    const r = await call<ErrorBody>(h, "POST", w("/rules"), { name: "Theirs", match, ledgerId: meals });
    expect([r.status, r.body.error.code]).toEqual([404, "NOT_FOUND"]);
    expect((await call<RuleJson[]>(h, "GET", w("/rules"))).body).toEqual([]);
  });

  it("CRUD round-trip, preview, apply and a suggestion from a categorization", async () => {
    const created = await call<RuleJson>(h, "POST", w("/rules"), {
      name: "Unknown merchant",
      match: { descriptionContains: ["UNKNOWN MERCHANT"], direction: "out", maxCents: "10000" },
      ledgerId: meals,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      name: "Unknown merchant",
      priority: 10,
      enabled: true,
      match: { descriptionContains: ["UNKNOWN MERCHANT"], direction: "out", maxCents: "10000" },
      ledgerName: "Meals",
      hitCount: 0,
      lastAppliedAt: null,
    });
    expect(typeof created.body.createdAt).toBe("string");
    const id = created.body.id;

    const renamed = await call<RuleJson>(h, "PUT", w(`/rules/${id}`), { ...created.body, name: "Mystery merchant" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe("Mystery merchant");
    const reordered = await call<RuleJson[]>(h, "POST", w("/rules/reorder"), { ids: [id] });
    expect(reordered.body.map((r) => r.id)).toEqual([id]);

    const preview = await call<{ count: number; sample: { entryId: string; amountCents: string }[] }>(
      h,
      "POST",
      w("/rules/preview"),
      { match: created.body.match },
    );
    expect(preview.status).toBe(200);
    expect(preview.body.count).toBe(1);
    expect(preview.body.sample[0]?.amountCents).toBe("-750");
    const applied = await call<{ updated: number }>(h, "POST", w(`/rules/${id}/apply`));
    expect(applied.body).toEqual({ updated: 1 });
    expect((await call<RuleJson[]>(h, "GET", w("/rules"))).body[0]?.hitCount).toBe(1);

    const e2 = await transactionEntryId(h.db, h.workingId, "E2");
    const suggestion = await call<{ suggested: { name: string; match: unknown; ledgerId: string } }>(
      h,
      "GET",
      w(`/entries/${e2}/rule-suggestion`),
    );
    expect(suggestion.status).toBe(200);
    expect(suggestion.body.suggested).toMatchObject({
      name: "Example Customer",
      match: { descriptionContains: ["EXAMPLE CUSTOMER"], direction: "in" },
    });

    expect((await call(h, "DELETE", w(`/rules/${id}`))).status).toBe(204);
    expect((await call<RuleJson[]>(h, "GET", w("/rules"))).body).toEqual([]);
    expect((await call<ErrorBody>(h, "PUT", w(`/rules/${id}`), created.body)).status).toBe(404);
  });

  it("unknown ledger → 422 UNKNOWN_LEDGER; no words → 422 RULE_EMPTY; mirror → 409", async () => {
    const unknown = await call<ErrorBody>(h, "POST", w("/rules"), {
      name: "x",
      match: { descriptionContains: ["X"] },
      ledgerId: "nope",
    });
    expect(unknown.status).toBe(422);
    expect(unknown.body.error.code).toBe("UNKNOWN_LEDGER");
    const empty = await call<ErrorBody>(h, "POST", w("/rules"), {
      name: "x",
      match: { descriptionContains: [" "] },
      ledgerId: meals,
    });
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe("RULE_EMPTY");
    const mirror = await call<ErrorBody>(h, "POST", `/api/companies/${h.mirrorId}/rules`, {
      name: "x",
      match: { descriptionContains: ["X"] },
      ledgerId: meals,
    });
    expect(mirror.status).toBe(409);
    expect(mirror.body.error.code).toBe("READ_ONLY_COMPANY");
  });

  it("an account's ledger as the category → 400 naming ledgerId (final review A I3)", async () => {
    const [account] = await h.db
      .select({ ledgerId: schema.sourceAccounts.ledgerId })
      .from(schema.sourceAccounts)
      .where(and(eq(schema.sourceAccounts.companyId, h.workingId), eq(schema.sourceAccounts.name, "Mercury Checking")));
    const r = await call<ErrorBody>(h, "POST", w("/rules"), {
      name: "x",
      match: { descriptionContains: ["TRANSFER"] },
      ledgerId: account?.ledgerId ?? "",
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("VALIDATION_ERROR");
    expect(r.body.error.details).toEqual({
      issues: [{ path: "ledgerId", message: expect.stringMatching(/^A rule can't book to Mercury Checking/) }],
    });
  });
});

describe("import groups", () => {
  it("POST /imports/:batchId/groups categorizes the group and saves its rule", async () => {
    const [account] = await h.db
      .select({ id: schema.sourceAccounts.id })
      .from(schema.sourceAccounts)
      .where(and(eq(schema.sourceAccounts.companyId, h.workingId), eq(schema.sourceAccounts.name, "Mercury Checking")));
    const rows = [1, 2].map((i) => ({
      index: i - 1,
      date: `2026-03-1${i}`,
      description: `CORNER BISTRO #${i}`,
      amountCents: -1000n * BigInt(i),
      runningBalanceCents: null,
      bankRef: null,
      page: null,
    }));
    const balances = {
      periodStart: null,
      periodEnd: null,
      beginningCents: 0n,
      endingCents: -3000n,
      source: "file" as const,
    };
    const input = { sourceAccountId: account?.id ?? "", statementKind: "bank" as const, format: "csv" as const };
    const { batchId } = await stageRows(h.db, h.workingId, { ...input, extractor: "csv", rows, balances }, "test");
    const r = await call<{ updated: number; rule: RuleJson | null }>(h, "POST", w(`/imports/${batchId}/groups`), {
      payeeKey: "CORNER BISTRO",
      ledgerId: meals,
      saveRule: true,
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ updated: 2, ruleSkipped: null });
    expect(r.body.rule).toMatchObject({ name: "Corner Bistro", match: { descriptionContains: ["CORNER BISTRO"] } });
    const missing = await call<ErrorBody>(h, "POST", w("/imports/no-such-batch/groups"), {
      payeeKey: "X",
      ledgerId: meals,
      saveRule: false,
    });
    expect(missing.status).toBe(404);
    const bad = await call<ErrorBody>(h, "POST", w(`/imports/${batchId}/groups`), { payeeKey: "", ledgerId: meals });
    expect(bad.status).toBe(400);
  });
});
