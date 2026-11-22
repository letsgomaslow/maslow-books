import { describe, expect, it } from "vitest";
import * as api from "../src/index.ts";

describe("public API", () => {
  it("exports the report functions but not their internal helpers", () => {
    for (const name of ["balanceSheet", "cashFlowAnalysis", "incomeStatement", "trialBalance", "buildPeriods"]) {
      expect(api, name).toHaveProperty(name);
    }
    for (const name of ["collect", "columnValues", "loadLedgers", "ledgerActivity", "isProfitAndLoss"]) {
      expect(api, name).not.toHaveProperty(name);
    }
  });

  it("keeps the importer's and services' internal paths private", () => {
    for (const name of ["applyLedgerUpserts", "writeCloseDate", "loadWritableCompany", "clearMirror"]) {
      expect(api, name).not.toHaveProperty(name);
    }
  });
});
