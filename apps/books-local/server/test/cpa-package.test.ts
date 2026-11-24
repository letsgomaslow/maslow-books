import { listPriorPeriodCorrections, priorPeriodCorrectionsCsv, schema } from "@maslow/books-core";
import { and, eq } from "drizzle-orm";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

async function download(path: string): Promise<{ res: Response; files: string[] }> {
  const res = await fetch(`${h.base}${path}`);
  if (res.status !== 200) return { res, files: [] };
  const files = Object.keys(unzipSync(new Uint8Array(await res.arrayBuffer())));
  return { res, files };
}

describe("CPA package route", () => {
  it("GET /cpa-package is a zip download named for the business and year", async () => {
    const { res, files } = await download(w("/cpa-package?year=2025&includeReceipts=false"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="working-books-2025-cpa-package.zip"');
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(files).toContain("README.txt");
    expect(files).toContain("reports/profit-and-loss-2025.csv");
    expect(files.some((f) => f.startsWith("receipts/"))).toBe(false);
    const withReceipts = await download(w("/cpa-package?year=2025"));
    expect(withReceipts.files).toContain("receipts/index.csv");
  });

  it("the mirror gets its package too (it only reads the books), and the download is audited without values", async () => {
    const { res, files } = await download(m("/cpa-package?year=2025&includeReceipts=true"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="mercury-mirror-2025-cpa-package.zip"');
    const audits = await h.db
      .select({ after: schema.auditLog.after })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.companyId, h.mirrorId), eq(schema.auditLog.action, "cpa_package.download")));
    expect(audits.at(-1)?.after).toEqual({ taxYear: 2025, includeReceipts: true, fileCount: files.length });
  });

  it("tax IDs can't be asked for; a bad year or flag is 400", async () => {
    for (const q of ["year=2025&includeTaxIds=true", "includeTaxIds=1&year=2025&includeReceipts=false"]) {
      const r = await call<ErrorBody>(h, "GET", w(`/cpa-package?${q}`));
      expect([r.status, r.body.error.code]).toEqual([400, "TAX_IDS_NOT_ALLOWED"]);
    }
    for (const q of ["year=25", "year=2025&includeReceipts=yes"]) {
      const r = await call<ErrorBody>(h, "GET", w(`/cpa-package?${q}`));
      expect([r.status, r.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    }
  });
});

describe("prior-period corrections routes", () => {
  it("GET /reports/prior-period-corrections lists them with cents as strings; the .csv is the core's CSV", async () => {
    const r = await call<unknown[]>(h, "GET", w("/reports/prior-period-corrections?from=2025-01-01"));
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body)).toBe(true);
    const res = await fetch(`${h.base}${w("/reports/prior-period-corrections.csv")}`);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="prior-period-corrections.csv"');
    expect(await res.text()).toBe(priorPeriodCorrectionsCsv(await listPriorPeriodCorrections(h.db, h.workingId)));
    const bad = await call<ErrorBody>(h, "GET", w("/reports/prior-period-corrections?from=2025-13-01"));
    expect([bad.status, bad.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
  });
});
