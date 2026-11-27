import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

// jsdom does no layout, so these pin the structural choice in the stylesheet: the header is allowed to wrap onto a
// second row, and the screen title is never truncated or squeezed (N7: "H…" at 1400px, Sync overlapping at 800px).
const css = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");

/** The declarations of the one rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.\\]/g, "\\$&");
  const hit = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!hit?.[1]) throw new Error(`no rule for ${selector}`);
  return hit[1];
}

describe("the shell header layout (N7)", () => {
  test("the header and its tools wrap instead of sharing one non-wrapping row", () => {
    expect(rule(".mb-header")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(".mb-header")).toMatch(/min-height:/);
    expect(rule(".mb-header")).not.toMatch(/(^|[\s;])height:/);
    expect(rule(".mb-header__tools")).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(".mb-page-header")).toMatch(/flex-wrap:\s*wrap/);
  });

  test("the title slot wraps the tools beneath it before it gives up room", () => {
    expect(rule(".mb-header__title")).toMatch(/flex:\s*1 1 \d+(\.\d+)?rem/);
  });

  test("the page title is never truncated", () => {
    const title = rule(".mb-page-header__title");
    expect(title).not.toMatch(/text-overflow/);
    expect(title).not.toMatch(/white-space:\s*nowrap/);
    expect(title).not.toMatch(/overflow:\s*hidden/);
  });

  test("the header and the sidebar brand share one height variable, the brand following the header when it wraps", () => {
    expect(rule(".mb-header")).toMatch(/min-height:\s*var\(--mb-header-height\)/);
    expect(rule(".mb-brand")).toMatch(/(^|[\s;])height:\s*var\(--mb-brand-height,\s*var\(--mb-header-height\)\)/);
    expect(rule(":root")).toMatch(/--mb-header-height:\s*\d+px/);
    expect(css).not.toContain("--app-header-height");
  });

  test("the narrow layout drops the sidebar column and the period range may wrap under the title", () => {
    expect(rule(".mb-app--narrow")).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(rule(".mb-period__range")).not.toMatch(/white-space:\s*nowrap/);
  });
});
