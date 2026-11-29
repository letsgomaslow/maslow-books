import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

// jsdom does no layout or cascade, so these pin the Coach restyle (spec §7, §8.10–8.15) in the stylesheet text.
const app = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");

/** The declarations of the one rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.\\[\]="():-]/g, "\\$&");
  const hit = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(app);
  if (!hit?.[1]) throw new Error(`no rule for ${selector}`);
  return hit[1];
}

const NAVY_INNER = "0 0 0 1px var(--coach-navy)";

describe("the Coach sweep of app.css", () => {
  test("no 2px radius and no purple link colour are left", () => {
    expect(app).not.toMatch(/border-radius:\s*2px/);
    expect(app.toLowerCase()).not.toContain("#9d4b8e");
  });

  test("every border-radius comes from a Coach radius token, the control radius, 50% or the capsule", () => {
    const allowed = /^(var\(--coach-radius-[a-z-]+\)|var\(--app-control-radius\)|50%|var\(--radius-capsule\)|0)$/;
    // The shorthand and the corner longhands (border-top-left-radius, …).
    const radii = [...app.matchAll(/(?:^|[\s;{])border(?:-(?:top|bottom)-(?:left|right))?-radius:\s*([^;]+);/g)].map(
      (m) => (m[1] ?? "").trim(),
    );
    expect(radii.some((r) => r === "var(--coach-radius-panel)")).toBe(true);
    expect(radii.length).toBeGreaterThan(0);
    for (const value of radii) {
      const parts = value.split(/\s+(?![^(]*\))/);
      expect(parts.every((p) => allowed.test(p)) && parts.some((p) => p !== "0"), value).toBe(true);
    }
  });

  test("the page title's purpose line always takes its own row under the title", () => {
    const subtitle = rule(".mb-page-header__subtitle");
    expect(subtitle).toMatch(/flex:\s*1 1 100%/);
    // A max-width would shrink the 100% basis and let the line sit beside a short title.
    expect(subtitle).not.toMatch(/max-width/);
  });

  test("dialogs and the side panel are white with the panel radius, the popup shadow and the navy scrim", () => {
    for (const selector of [".mb-dialog", ".mb-panel"]) {
      const r = rule(selector);
      expect(r, selector).toMatch(/background:\s*var\(--coach-card\)/);
      expect(r, selector).toMatch(/border-radius:[^;]*var\(--coach-radius-panel\)/);
      expect(r, selector).toMatch(/box-shadow:\s*var\(--app-shadow-popup\)/);
    }
    expect(rule(".mb-scrim")).toMatch(/background:\s*var\(--app-scrim\)/);
  });

  test("the glossary ? opens a navy popover with white text", () => {
    const popover = rule(".mb-help-term__popover");
    expect(popover).toMatch(/background:\s*var\(--coach-navy\)/);
    expect(popover).toMatch(/color:\s*var\(--coach-card\)/);
    expect(rule(".mb-help-term__button")).toMatch(/width:\s*20px/);
  });

  test("toasts are a navy pill, bottom-centred, with Undo (only Undo) in the Maslow teal", () => {
    const toasts = rule(".mb-toasts");
    expect(toasts).toMatch(/left:\s*50%/);
    expect(toasts).toMatch(/transform:\s*translateX\(-50%\)/);
    const toast = rule(".mb-toast");
    expect(toast).toMatch(/background:\s*var\(--coach-navy\)/);
    expect(toast).toMatch(/border-radius:\s*var\(--coach-radius-pill\)/);
    expect(rule(".mb-toast__action--undo")).toMatch(/color:\s*var\(--maslow-accent-teal\)/);
    expect(rule(".mb-toast__action")).not.toMatch(/accent-teal|focus-ring/);
  });

  test("on a phone the toasts sit above the bottom tab bar and the home indicator", () => {
    const narrow = /@media \(max-width: 799px\)\s*\{\s*\.mb-toasts\s*\{([^}]*)\}/.exec(app)?.[1] ?? "";
    expect(narrow).toMatch(/bottom:\s*calc\([^;]*var\(--mb-bottom-tabs-height\)[^;]*env\(safe-area-inset-bottom/);
    expect(rule(":root")).toMatch(/--mb-bottom-tabs-height:\s*57px/);
  });
});

describe("touch targets on a phone (spec §11)", () => {
  test("the 44px floor covers every small control and comes last, so no screen's own height wins over it", () => {
    const start = app.lastIndexOf("@media (max-width: 799px) {");
    const floor = app.slice(start);
    // Nothing follows the floor's media block.
    expect(floor.trim().endsWith("}\n}") || floor.trim().endsWith("}\r\n}")).toBe(true);
    expect(floor.match(/@media/g)).toHaveLength(1);
    const heights = /([^{}]+)\{\s*min-height:\s*44px;\s*\}/.exec(floor)?.[1] ?? "";
    for (const selector of [
      ".mb-button",
      ".mb-input",
      ".mb-select",
      ".mb-chip",
      ".mb-report-switch__link",
      ".mb-tabs__tab",
      ".mb-toast__action",
    ]) {
      expect(
        heights.split(",").map((s) => s.trim()),
        selector,
      ).toContain(selector);
    }
    const square = /([^{}]+)\{\s*min-width:\s*44px;\s*min-height:\s*44px;\s*\}/.exec(floor)?.[1] ?? "";
    expect(square.split(",").map((s) => s.trim())).toEqual([".mb-icon-button", ".mb-toast__close"]);
  });
});

describe("focus keeps each element's own shadow (P1)", () => {
  // The global :focus-visible sets box-shadow: one rule per element that has its own shadow lists both.
  const own: Record<string, string> = {
    '.mb-tabs__link[aria-current="page"]': "inset 0 -3px 0 var(--coach-teal)",
    ".mb-grid__row--body[data-open]": "inset 3px 0 0 var(--coach-navy)",
    '.mb-import__choice[aria-pressed="true"]': "inset 0 0 0 1px var(--coach-navy)",
    ".mb-dialog": "var(--app-shadow-popup)",
    ".mb-panel": "var(--app-shadow-popup)",
    ".mb-tx-tag-filter__panel": "var(--app-shadow-popup)",
  };
  for (const [selector, shadow] of Object.entries(own)) {
    test(`${selector} keeps its shadow and gains the navy inner ring when focused`, () => {
      const focused = rule(`${selector}:focus-visible`);
      expect(focused).toContain(shadow);
      expect(focused).toContain(NAVY_INNER);
    });
  }
});
