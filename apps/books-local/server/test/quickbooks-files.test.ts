import { request } from "node:http";
import { QuickBooksExportError, schema } from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findRetiredWords } from "../../../../packages/books-ui/src/help/retired.ts";
import { toErrorBody } from "../errors.ts";
import { quickBooksFilesQuery } from "../schemas.ts";
import { call, type ErrorBody, type Harness, startHarness } from "./helpers.ts";

let h: Harness;
beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h.close();
});

const w = (path: string) => `/api/companies/${h.workingId}${path}`;
const m = (path: string) => `/api/companies/${h.mirrorId}${path}`;
const YEAR_2025 = "from=2025-01-01&to=2025-12-31";

async function download(path: string): Promise<{ res: Response; files: string[]; text: Map<string, string> }> {
  const res = await fetch(`${h.base}${path}`);
  if (res.status !== 200) return { res, files: [], text: new Map() };
  const unzipped = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const text = new Map(Object.entries(unzipped).map(([p, b]) => [p, new TextDecoder().decode(b)]));
  return { res, files: Object.keys(unzipped), text };
}

/** `-12.34` → `-1234n`. */
const cents = (s: string): bigint => {
  const m = /^(-?)(\d+)\.(\d{2})$/.exec(s);
  if (!m) throw new Error(`no amount in "${s}"`);
  return BigInt(`${m[1]}${m[2]}${m[3]}`);
};

/** Every TRNS…ENDTRNS block of an IIF file sums to zero; returns how many blocks there are. */
function balancedIifBlocks(iif: string): number {
  let open: bigint | null = null;
  let blocks = 0;
  for (const line of iif.split("\r\n")) {
    const [kind, , , , , , amount = ""] = line.split("\t");
    if (kind === "TRNS") open = cents(amount);
    else if (kind === "SPL") open = (open ?? 0n) + cents(amount);
    else if (kind === "ENDTRNS") {
      expect(open, `entry ${blocks + 1} sums to zero`).toBe(0n);
      open = null;
      blocks++;
    }
  }
  return blocks;
}

/** The zip holds the README, a Desktop IIF and at least one Online journal-entry CSV. */
function expectWholeFolder(files: string[]): string {
  expect(files).toContain("quickbooks/README.txt");
  expect(files).toContain("quickbooks/online/chart-of-accounts.csv");
  expect(files.some((f) => /^quickbooks\/online\/journal-entries-.+\.csv$/.test(f))).toBe(true);
  const iif = files.filter((f) => /^quickbooks\/desktop\/.+\.iif$/.test(f));
  expect(iif).toHaveLength(1);
  return iif[0] ?? "";
}

async function auditOf(companyId: string): Promise<unknown[]> {
  const rows = await h.db
    .select({ after: schema.auditLog.after })
    .from(schema.auditLog)
    .where(and(eq(schema.auditLog.companyId, companyId), eq(schema.auditLog.action, "quickbooks_files.download")));
  return rows.map((r) => r.after);
}

/** A raw request, so `Host` and `Origin` can be set (fetch forbids or rewrites them). */
function raw(headers: Record<string, string>, path: string): Promise<{ status: number; body: string }> {
  const url = new URL(h.base);
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path, headers }, (res) => {
      let body = "";
      res.on("data", (d: Buffer) => {
        body += d.toString();
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** The messages of a 400's zod issues. */
function issueMessages(body: ErrorBody): { path: string; message: string }[] {
  const details = body.error.details as { issues?: { path: string; message: string }[] } | undefined;
  return details?.issues ?? [];
}

describe("GET /quickbooks-files", () => {
  it("serves a zip named for the business and range", async () => {
    const { res, files } = await download(w(`/quickbooks-files?${YEAR_2025}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="working-books-2025-01-01-to-2025-12-31-quickbooks.zip"',
    );
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expectWholeFolder(files);
    const [after] = await auditOf(h.workingId);
    expect((after as { entryCount: number }).entryCount).toBeGreaterThan(0);
  });

  it("the mirror gets its files too, and the download is audited", async () => {
    const { res, files, text } = await download(m(`/quickbooks-files?${YEAR_2025}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="mercury-mirror-2025-01-01-to-2025-12-31-quickbooks.zip"',
    );
    // The mirror's free-text sub-types and treasury accounts still give a file where every entry balances (R2, R7).
    const blocks = balancedIifBlocks(text.get(expectWholeFolder(files)) ?? "");
    const audits = await auditOf(h.mirrorId);
    expect(audits).toHaveLength(1);
    expect(blocks).toBeGreaterThan(0);
    expect((audits[0] as { entryCount: number }).entryCount).toBe(blocks);
    expect(audits[0]).toEqual({
      from: "2025-01-01",
      to: "2025-12-31",
      entryCount: expect.any(Number),
      fileCount: files.length,
    });
  });

  it("refuses a bad range", async () => {
    const after = await call<ErrorBody>(h, "GET", w("/quickbooks-files?from=2025-12-31&to=2025-01-01"));
    expect([after.status, after.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    expect(issueMessages(after.body).map((i) => i.path)).toEqual(["to"]);
    for (const q of ["to=2025-12-31", "from=2026-02-30&to=2026-12-31", "from=2020-01-01&to=2025-01-02"]) {
      const r = await call<ErrorBody>(h, "GET", w(`/quickbooks-files?${q}`));
      expect([q, r.status, r.body.error.code]).toEqual([q, 400, "VALIDATION_ERROR"]);
    }
    const fiveYears = await download(w("/quickbooks-files?from=2020-01-01&to=2025-01-01"));
    expect(fiveYears.res.status).toBe(200);
  });

  it("refuses a tax-ID option", async () => {
    const r = await call<ErrorBody>(h, "GET", w(`/quickbooks-files?${YEAR_2025}&includeTaxIds=true`));
    expect([r.status, r.body.error.code]).toEqual([400, "TAX_IDS_NOT_ALLOWED"]);
  });

  it("the route is behind the loopback guard", async () => {
    const path = w(`/quickbooks-files?${YEAR_2025}`);
    const host = await raw({ Host: "evil.example:5180" }, path);
    expect([host.status, JSON.parse(host.body).error.code]).toEqual([403, "FORBIDDEN_HOST"]);
    const origin = await raw({ Origin: "http://evil.example" }, path);
    expect([origin.status, JSON.parse(origin.body).error.code]).toEqual([403, "FORBIDDEN_ORIGIN"]);
  });

  it("refuses a bad range in plain words", () => {
    for (const [query, expected] of [
      [{ from: "2025-12-31", to: "2025-01-01" }, "Choose an end date on or after the start date."],
      [{ from: "2019-01-01", to: "2025-12-31" }, "Choose a range of 5 years or less."],
    ] as const) {
      const parsed = quickBooksFilesQuery.safeParse(query);
      expect(parsed.success).toBe(false);
      const messages = parsed.error?.issues.map((i) => i.message) ?? [];
      expect(messages).toEqual([expected]);
      for (const message of messages) expect([message, findRetiredWords(message)]).toEqual([message, []]);
    }
  });

  it("five years from Feb 29 ends on Feb 28", () => {
    expect(quickBooksFilesQuery.safeParse({ from: "2024-02-29", to: "2029-02-28" }).success).toBe(true);
    const over = quickBooksFilesQuery.safeParse({ from: "2024-02-29", to: "2029-03-01" });
    expect(over.error?.issues.map((i) => i.message)).toEqual(["Choose a range of 5 years or less."]);
  });

  it("maps the export's own refusals", () => {
    const bad = toErrorBody(QuickBooksExportError.badRange("2025-12-31", "2025-01-01"));
    expect([bad.status, bad.error.code]).toEqual([400, "BAD_RANGE"]);
    const long = QuickBooksExportError.entryTooLong("2025-03-01", "Payroll", 999);
    expect(toErrorBody(long)).toEqual({ status: 422, error: { code: "ENTRY_TOO_LONG", message: long.message } });
    expect(findRetiredWords(long.message)).toEqual([]);
  });
});
