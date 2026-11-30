import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

// jsdom does no layout or cascade, so these pin the Coach restyle (spec §7, §8.10–8.15) in the stylesheet text.
const app = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");
const coach = readFileSync(resolve(process.cwd(), "src/theme/coach.css"), "utf8");
const parts = readFileSync(resolve(process.cwd(), "src/components/coach/coach-parts.css"), "utf8");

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
      ".mb-timeline__month",
      ".mb-menu__item",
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

describe("phone layouts (spec §6.3)", () => {
  /** The declarations of `selector` inside the page-body phone block (the 799px block just before the floor). */
  const phone = (() => {
    const floor = app.lastIndexOf("@media (max-width: 799px) {");
    const start = app.lastIndexOf("@media (max-width: 799px) {", floor - 1);
    return app.slice(start, floor);
  })();
  const inPhone = (selector: string): string => {
    const escaped = selector.replace(/[.\\[\]="():-]/g, "\\$&");
    const hit = new RegExp(`\\n\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(phone);
    if (!hit?.[1]) throw new Error(`no phone rule for ${selector}`);
    return hit[1];
  };

  test("owner tables stack each row into two lines: name and amount, then the rest", () => {
    expect(inPhone("table.mb-stack.mb-stack tr")).toMatch(/display:\s*flex/);
    expect(inPhone("table.mb-stack.mb-stack tr")).toMatch(/flex-wrap:\s*wrap/);
    expect(inPhone("table.mb-stack.mb-stack tr::before")).toMatch(/flex-basis:\s*100%/);
    expect(inPhone("table.mb-stack.mb-stack .mb-stack__lead")).toMatch(/order:\s*0/);
    expect(inPhone("table.mb-stack.mb-stack .mb-stack__end")).toMatch(/order:\s*0/);
    expect(inPhone("table.mb-stack.mb-stack :is(th, td)")).toMatch(/order:\s*2/);
    // The column heads stay for screen readers: clipped, never display: none.
    // Controls (`__below`) take a line of their own under the rest.
    expect(inPhone("table.mb-stack.mb-stack .mb-stack__below")).toMatch(/flex-basis:\s*100%/);
    expect(inPhone("table.mb-stack.mb-stack .mb-stack__below")).toMatch(/order:\s*3/);
    // On the wide table an unknown account value is drawn as a dash; the cell itself stays empty for the phone.
    expect(rule(".mb-accounts__cell:empty::before")).toMatch(/content:\s*"—"/);
    const head = inPhone("table.mb-stack.mb-stack thead");
    expect(head).toMatch(/clip-path:\s*inset\(50%\)/);
    expect(head).not.toMatch(/display:\s*none/);
  });

  test("the period's presets wrap and its months and in-page tabs scroll in their own row", () => {
    expect(inPhone(".mb-period__presets")).toMatch(/flex-wrap:\s*wrap/);
    expect(inPhone(".mb-timeline")).toMatch(/flex:\s*1 1 100%/);
    expect(inPhone(".mb-tabs__list")).toMatch(/overflow-x:\s*auto/);
    // The scroller would clip a ring drawn outside the tab: it is drawn inside instead, clear of the tab's words.
    expect(inPhone(".mb-tabs__list .mb-tabs__tab:focus-visible")).toMatch(/outline-offset:\s*-3px/);
    expect(inPhone(".mb-tabs__list .mb-tabs__tab")).toMatch(/padding:\s*0 6px/);
    // A tab's label stays on one line; the row scrolls instead.
    expect(inPhone(".mb-tabs__list .mb-tabs__tab")).toMatch(/white-space:\s*nowrap/);
  });

  test("Getting started puts its link under the item and its state, so they never draw over each other", () => {
    expect(inPhone(".mb-getting-started__list li")).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\) auto/);
    expect(inPhone(".mb-getting-started__list li > a")).toMatch(/grid-column:\s*1 \/ -1/);
  });

  test("the page's scroller holds absolutely placed content, so nothing makes the document scroll", () => {
    expect(rule(".mb-content")).toMatch(/position:\s*relative/);
  });
});

describe("focus keeps each element's own shadow (P1)", () => {
  // The global :focus-visible sets box-shadow: one rule per element that has its own shadow lists both.
  const own: Record<string, string> = {
    '.mb-tabs__link[aria-current="page"]': "inset 0 -3px 0 var(--coach-teal)",
    '.mb-bottom-tabs__link[aria-current="page"]': "inset 0 3px 0 var(--coach-teal)",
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

describe("motion and depth (spec §6, §7)", () => {
  test("one reduced-motion block turns every motion off", () => {
    const block = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(coach)?.[1] ?? "";
    for (const token of ["--coach-dur-fast", "--coach-dur-dialog", "--coach-dur-sheet", "--coach-dur-count"]) {
      expect(block).toContain(`${token}: 0ms;`);
    }
    expect(coach.match(/@media \(prefers-reduced-motion: reduce\)/g)).toHaveLength(1);
  });

  test("the reduced-motion block cancels the hover and press transforms", () => {
    const block = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(coach)?.[1] ?? "";
    const bare = block.replace(/\/\*[\s\S]*?\*\//g, "");
    const cancel = /(?:^|\})\s*([^{}]+)\{\s*transform: none;\s*\}/.exec(bare);
    const selectors = (cancel?.[1] ?? "").split(",").map((s) => s.trim());
    for (const moving of [".mb-button:hover", ".mb-button:active", ".mb-lift:hover", ".mb-lift:focus-visible"]) {
      expect(selectors).toContain(moving);
    }
    expect(selectors).toContain(".mb-lift:hover .mb-lift__arrow");
    expect(selectors).toContain(".mb-lift:focus-visible .mb-lift__arrow");
  });

  test("buttons press and lift; clickable cards lift", () => {
    const decl = (css: string, selector: string): string => {
      const escaped = selector.replace(/[.\\:()[\]]/g, "\\$&");
      return new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    };
    expect(decl(parts, ".mb-button:active")).toContain("transform: scale(0.97)");
    // A keyboard press keeps the focus ring's navy inner line (only the lift shadow goes).
    expect(decl(parts, ".mb-button:active:focus-visible")).toContain(`box-shadow: ${NAVY_INNER}`);
    expect(decl(parts, ".mb-button:hover")).toContain("translateY(-1px)");
    const lift = decl(parts, ".mb-lift:hover");
    expect(lift).toContain("translateY(-2px)");
    expect(lift).toContain("var(--coach-shadow-2)");
  });

  // A Fold's focus lands on its summary, not the card, so `.mb-lift:focus-visible` never matched it.
  const FOLD_FOCUSED = ".mb-fold.mb-lift:not([open]):has(> summary:focus-visible)";

  test("a closed fold lifts for the keyboard too, when its summary has the focus", () => {
    const escaped = FOLD_FOCUSED.replace(/[.\\:()[\]>]/g, "\\$&");
    const focused = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(parts)?.[1] ?? "";
    expect(focused).toContain("transform: translateY(-2px);");
    expect(focused).toContain("box-shadow: var(--coach-shadow-2);");
  });

  test("under reduced motion the focused fold colours its shadow but does not move", () => {
    const block = /@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/.exec(coach)?.[1] ?? "";
    const bare = block.replace(/\/\*[\s\S]*?\*\//g, "");
    const cancel = /(?:^|\})\s*([^{}]+)\{\s*transform: none;\s*\}/.exec(bare);
    expect((cancel?.[1] ?? "").split(",").map((s) => s.trim())).toContain(FOLD_FOCUSED);
  });
});
