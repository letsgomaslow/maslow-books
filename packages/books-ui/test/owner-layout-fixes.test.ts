import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

// jsdom does no layout, so these pin the structural choices in the stylesheet that the Wave 2 walkthrough fixed.
const css = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");

/** The declarations of the one rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.\\[\]":()-]/g, "\\$&");
  const hit = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!hit?.[1]) throw new Error(`no rule for ${selector}`);
  return hit[1];
}

describe("report name cells with a ? (walkthrough 1)", () => {
  test("the name cell clips long names, but one holding a ? lets its popover out and rises while it is open", () => {
    expect(rule(".mb-report-cell--name")).toMatch(/overflow:\s*hidden/);
    expect(rule(".mb-report-cell--name.mb-report-cell--help")).toMatch(/overflow:\s*visible/);
    expect(rule('.mb-report-cell--name.mb-report-cell--help:has([aria-expanded="true"])')).toMatch(/z-index:\s*2/);
  });
});

describe("Send to your accountant rows (walkthrough 4)", () => {
  test("the status column fits the longest status, and the row's button keeps its own width", () => {
    const columns = /grid-template-columns:\s*(\d+)px/.exec(rule(".mb-year-end__item"));
    expect(Number(columns?.[1])).toBeGreaterThanOrEqual(112);
    expect(rule(".mb-year-end__text")).toMatch(/align-items:\s*flex-start/);
  });
});
