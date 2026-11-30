import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";

// jsdom does no layout, so these pin the structural choice in the stylesheet: the header is allowed to wrap onto a
// second row, and the screen title is never truncated or squeezed (N7: "H…" at 1400px, Sync overlapping at 800px).
const css = readFileSync(resolve(process.cwd(), "src/theme/app.css"), "utf8");

/** The declarations of the one rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.\\[\]="]/g, "\\$&");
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

  test("the page title is never truncated", () => {
    const title = rule(".mb-page-header__title");
    expect(title).not.toMatch(/text-overflow/);
    expect(title).not.toMatch(/white-space:\s*nowrap/);
    expect(title).not.toMatch(/overflow:\s*hidden/);
  });

  test("the period range may wrap", () => {
    expect(rule(".mb-period__range")).not.toMatch(/white-space:\s*nowrap/);
  });
});

describe("the Coach header and bottom tab bar (spec §6.2, §6.3)", () => {
  test("the header is sticky under the safe area, its content capped at the header measure", () => {
    const header = rule(".mb-header");
    expect(header).toMatch(/position:\s*sticky/);
    // The app starts below the status bar (its padding), so the header sits in its own slot: an inset `top` would
    // draw it over the page's first lines under viewport-fit=cover.
    expect(header).toMatch(/top:\s*0;/);
    expect(rule(".mb-app")).toMatch(/padding-top:\s*env\(safe-area-inset-top,\s*0px\)/);
    expect(header).toMatch(/var\(--coach-measure-header\)/);
    expect(header).toMatch(/border-bottom:\s*1px solid var\(--coach-line\)/);
  });

  test("the current tab has the soft ground and a 3px teal underline", () => {
    const current = rule('.mb-tabs__link[aria-current="page"]');
    expect(current).toMatch(/background:\s*var\(--coach-soft\)/);
    expect(current).toMatch(/box-shadow:\s*inset 0 -3px 0 var\(--coach-teal\)/);
  });

  test("the bottom bar is sticky at the bottom, clear of the home indicator, its tabs 44px or taller", () => {
    const bar = rule(".mb-bottom-tabs");
    expect(bar).toMatch(/position:\s*sticky/);
    expect(bar).toMatch(/bottom:\s*0/);
    expect(bar).toMatch(/padding-bottom:\s*[^;]*env\(safe-area-inset-bottom/);
    expect(rule(".mb-bottom-tabs__link")).toMatch(/min-height:\s*44px/);
    const current = rule('.mb-bottom-tabs__link[aria-current="page"]');
    expect(current).toMatch(/color:\s*var\(--coach-teal\)/);
    expect(current).toMatch(/background:\s*var\(--coach-mint\)/);
  });

  test("the current bottom tab is marked by more than colour: a heavier label and a 3px teal bar on top", () => {
    expect(rule(".mb-bottom-tabs__link")).toMatch(/font-weight:\s*700/);
    const current = rule('.mb-bottom-tabs__link[aria-current="page"]');
    expect(current).toMatch(/font-weight:\s*800/);
    expect(current).toMatch(/box-shadow:\s*inset 0 3px 0 var\(--coach-teal\)/);
  });

  test("the bottom bar's count badge is 12px 800 (spec §8.11)", () => {
    const badge = rule(".mb-bottom-tabs__link .mb-badge");
    expect(badge).toMatch(/font-size:\s*12px/);
    expect(badge).toMatch(/font-weight:\s*800/);
  });

  test("the phone header is one row: its tools keep their size and the page name gives way", () => {
    expect(rule(".mb-header--narrow .mb-header__tools")).toMatch(/flex:\s*none/);
    const name = rule(".mb-header__page");
    expect(name).toMatch(/min-width:\s*0/);
    expect(name).toMatch(/text-overflow:\s*ellipsis/);
    expect(rule(".mb-company__compact")).toMatch(/width:\s*44px/);
  });

  test("on a phone the switcher's status and error take a line under the header, where they can wrap", () => {
    const hit =
      /\.mb-header--narrow \.mb-company > \[role="status"\],\s*\.mb-header--narrow \.mb-company > \[role="alert"\]\s*\{([^}]*)\}/.exec(
        css,
      );
    const line = hit?.[1] ?? "";
    expect(line).toMatch(/position:\s*absolute/);
    expect(line).toMatch(/top:\s*100%/);
    expect(line).toMatch(/white-space:\s*normal/);
  });

  test("a strip covers the status bar above the sticky header (viewport-fit=cover)", () => {
    const strip = rule("body::before");
    expect(strip).toMatch(/position:\s*fixed/);
    expect(strip).toMatch(/height:\s*env\(safe-area-inset-top,\s*0px\)/);
  });

  test("pills: white with a strong line, the current one navy; on a phone one row that scrolls sideways", () => {
    const pill = rule(".mb-pills__link");
    expect(pill).toMatch(/border-radius:\s*var\(--coach-radius-pill\)/);
    expect(pill).toMatch(/border:\s*1px solid var\(--coach-line-strong\)/);
    expect(pill).toMatch(/background:\s*var\(--coach-card\)/);
    const current = rule('.mb-pills__link[aria-current="page"]');
    expect(current).toMatch(/background:\s*var\(--coach-navy\)/);
    expect(current).toMatch(/color:\s*var\(--coach-card\)/);
    const narrow = rule(".mb-app--narrow .mb-pills");
    expect(narrow).toMatch(/flex-wrap:\s*nowrap/);
    expect(narrow).toMatch(/overflow-x:\s*auto/);
    expect(rule(".mb-app--narrow .mb-pills__link")).toMatch(/min-height:\s*44px/);
  });

  test("the header's tab row rule is scoped to the header, so the in-page Tabs (also .mb-tabs) stay a column", () => {
    // One row: the marker only slides sideways, so the tabs never wrap (the header as a whole may).
    expect(rule(".mb-header .mb-tabs")).toMatch(/flex-wrap:\s*nowrap/);
    expect(css).not.toMatch(/(^|\n)\.mb-tabs\s*\{/);
  });

  test("the sidebar, its brand column and the Menu panel are gone", () => {
    for (const gone of [".mb-sidebar", ".mb-nav__link", ".mb-navmenu", ".mb-menu-button", "--mb-brand-height"]) {
      expect(css).not.toContain(gone);
    }
  });
});
