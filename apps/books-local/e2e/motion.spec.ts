import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

// Motion on (spec §6): every other spec runs with reduced motion (playwright.config.ts), so the exits there are
// instant. Here the browser allows motion, and a recorder installed before the app loads logs what happens to the side
// panel, the toast and Home's cash figure, so a 320ms exit is seen even when the runner is busy.

test.use({ contextOptions: { reducedMotion: "no-preference" } });

/**
 * What the recorder saw: `panel:open`, `panel:closing`, `panel:removed`, the same for `toast`, each new text of the
 * cash figure's counting digits, and what a screen reader was given meanwhile.
 */
interface MotionLog {
  states: string[];
  digits: string[];
  spoken: string | null;
}

/**
 * The recorder, as page script (e2e code has no DOM types; coach-tour.spec.ts evaluates strings too). It logs the
 * panel's and the toast's `data-state` as they appear, change and go, and each new text of the counting cash digits.
 */
const RECORDER = `
  const log = { states: [], digits: [], spoken: null };
  window.__motion = log;
  const kinds = [["panel", ".mb-panel"], ["toast", ".mb-toast"]];
  const note = (node, how) => {
    if (!(node instanceof Element)) return;
    for (const [kind, selector] of kinds) {
      const el = node.matches(selector) ? node : node.querySelector(selector);
      if (el) log.states.push(kind + ":" + (how === "added" ? el.getAttribute("data-state") : "removed"));
    }
  };
  const observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === "attributes") {
        for (const [kind, selector] of kinds) {
          if (m.target.matches(selector)) log.states.push(kind + ":" + m.target.getAttribute("data-state"));
        }
      }
      for (const n of m.addedNodes) note(n, "added");
      for (const n of m.removedNodes) note(n, "removed");
    }
    const digits = document.querySelector(".mb-cash__figure [aria-hidden='true']")?.textContent;
    if (digits && log.digits.at(-1) !== digits) log.digits.push(digits);
    const spoken = document.querySelector(".mb-cash__figure .mb-sr-only")?.textContent;
    if (spoken) log.spoken = spoken;
  });
  const start = () => observer.observe(document.body, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["data-state"],
  });
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
`;

const motionLog = (page: Page): Promise<MotionLog> => page.evaluate<MotionLog>("window.__motion");
/** The running entry animation's name on the first element matching `selector`. */
const animationOf = (page: Page, selector: string): Promise<string> =>
  page.evaluate<string>(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).animationName`);

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ content: RECORDER });
});

test("the side panel slides in and out, and the toast slides up and away", async ({ page }) => {
  await page.goto("/transactions?from=2025-01-01&to=2026-12-31");
  // The browser really allows motion here; without it the rest would pass without seeing any.
  expect(await page.evaluate<boolean>("matchMedia('(prefers-reduced-motion: reduce)').matches")).toBe(false);

  const row = page.getByRole("grid", { name: "Transactions" }).locator("tbody").getByRole("row");
  const entry = row.filter({ hasText: "E9 Owner deposit" });
  await entry.getByText("E9 Owner deposit", { exact: true }).click();
  const panel = page.getByRole("dialog", { name: "E9 Owner deposit" });
  await expect(panel).toBeVisible();
  // It slides in (its entry animation runs), then leaves through `closing` before it is removed.
  expect(await animationOf(page, ".mb-panel")).toBe("mb-panel-in");
  await page.getByRole("button", { name: "Close panel" }).click();
  await expect(page.locator(".mb-panel")).toHaveCount(0);
  expect((await motionLog(page)).states).toEqual(["panel:open", "panel:closing", "panel:removed"]);

  // A toast: rename the business, then dismiss the "Renamed to …" toast.
  await page.goto("/settings");
  await page.getByRole("button", { name: "Rename business" }).click();
  const name = page.getByRole("textbox", { name: "Business name" });
  const renamed = `${await name.inputValue()} (moved)`;
  await name.fill(renamed);
  await page.getByRole("button", { name: "Save name" }).click();
  const toast = page.getByRole("status").filter({ hasText: `Renamed to ${renamed}` });
  await expect(toast).toBeVisible();
  expect(await animationOf(page, ".mb-toast")).toBe("mb-toast-in");
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.locator(".mb-toast")).toHaveCount(0);
  expect((await motionLog(page)).states).toEqual(["toast:open", "toast:closing", "toast:removed"]);
});

test("the Home cash figure counts up and lands on the exact value", async ({ page }) => {
  await page.goto("/");
  const cash = page.getByRole("region", { name: "Cash on hand" });
  const figure = cash.locator(".mb-cash__figure");
  await expect(figure).toBeVisible();
  // Once counted, the figure is the value itself, with no counting digits left.
  await expect(figure.locator("[aria-hidden='true']")).toHaveCount(0);
  const { digits, spoken } = await motionLog(page);
  // While the digits counted up through several values, a screen reader had the final value, and the figure landed
  // on exactly that.
  expect(spoken).toMatch(/^-?\$[\d,]+\.\d{2}$/);
  expect(spoken).not.toBe("$0.00");
  expect(digits.length).toBeGreaterThan(2);
  expect(digits[0]).not.toBe(spoken);
  await expect(figure).toHaveText(spoken ?? "");
});

test("the cash line draws in to today's edge and stays there at 1440", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const svg = page.getByRole("region", { name: "Cash on hand" }).locator(".mb-area__svg");
  await expect(svg).toBeVisible();
  // Once drawn, nothing is left running and the line rests whole, with no dash: a non-scaling stroke sizes a dash from
  // the viewBox (600) rather than the drawn width, which left the line ~10% short of today on a wide card.
  const rest = `(() => {
    const reveal = document.querySelector(".mb-area__reveal");
    const line = document.querySelector(".mb-area__line");
    return {
      running: line.getAnimations().length + (reveal ? reveal.getAnimations().length : 0),
      transform: reveal ? getComputedStyle(reveal).transform : "no reveal",
      dash: getComputedStyle(line).strokeDasharray,
    };
  })()`;
  await expect
    .poll(() => page.evaluate<{ running: number; transform: string; dash: string }>(rest), { timeout: 10_000 })
    .toEqual({ running: 0, transform: "none", dash: "none" });
  // It was drawn in by a clip over the line that grows from nothing (transform only).
  expect(await animationOf(page, ".mb-area__reveal")).toBe("mb-area-draw");
});
