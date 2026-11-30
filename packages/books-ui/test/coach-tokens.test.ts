import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { SHEET_MS } from "../src/components/motion";

const themeDir = resolve(process.cwd(), "src/theme");
const read = (name: string): string => readFileSync(resolve(themeDir, name), "utf8");
const coach = read("coach.css");
const app = read("app.css");

/** The declarations of the one rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.\\:()[\]]/g, "\\$&");
  const hit = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!hit?.[1]) throw new Error(`no rule for ${selector}`);
  return hit[1];
}

describe("the Coach token layer", () => {
  test("index.css imports coach.css last", () => {
    const imports = [...read("index.css").matchAll(/@import\s+"([^"]+)"/g)].map((m) => m[1]);
    expect(imports.at(-1)).toBe("./coach.css");
  });

  test("coach tokens have the spec's values", () => {
    const root = rule(coach, ":root");
    const expected: Record<string, string> = {
      "--coach-navy": "#192332",
      "--coach-ink": "#33404F",
      "--coach-muted": "#545F70",
      "--coach-teal": "#2E7D6B",
      "--coach-teal-deep": "#1F5A4D",
      "--coach-mint": "#E9F5F1",
      "--coach-control-border": "#7F8999",
      "--coach-radius-control": "10px",
      "--coach-radius-button": "14px",
      "--coach-radius-card": "16px",
      "--coach-radius-panel": "20px",
      "--coach-h-button": "48px",
      "--coach-h-control": "42px",
    };
    for (const [name, value] of Object.entries(expected)) {
      // Biome lowercases hex digits in CSS, so compare case-insensitively.
      expect(root.toLowerCase()).toContain(`${name}: ${value.toLowerCase()};`);
    }
  });

  test("motion and depth tokens have the spec's values", () => {
    const root = rule(coach, ":root");
    const expected: Record<string, string> = {
      "--coach-curve": "cubic-bezier(0.2, 0.8, 0.2, 1)",
      "--coach-dur-fast": "180ms",
      "--coach-dur-dialog": "200ms",
      "--coach-dur-sheet": "320ms",
      "--coach-dur-count": "900ms",
      "--coach-settle-step": "48ms",
      "--coach-shadow-1": "0 1px 2px rgba(25, 35, 50, 0.06), 0 4px 16px rgba(25, 35, 50, 0.06)",
      "--coach-shadow-2": "0 2px 4px rgba(25, 35, 50, 0.06), 0 12px 32px rgba(25, 35, 50, 0.1)",
      "--coach-ease": "var(--coach-dur-fast) var(--coach-curve)",
      "--coach-ease-sheet": "var(--coach-dur-sheet) var(--coach-curve)",
    };
    for (const [name, value] of Object.entries(expected)) expect(root).toContain(`${name}: ${value};`);
  });

  test("panels and toasts stay mounted for exactly the sheet duration the stylesheet animates", () => {
    expect(rule(coach, ":root")).toContain(`--coach-dur-sheet: ${SHEET_MS}ms;`);
  });

  test("page settle: 6 steps of the settle token plus the fast fade end within 420ms, and reduced motion zeroes the step", () => {
    const step = Number.parseInt(/--coach-settle-step:\s*(\d+)ms/.exec(rule(coach, ":root"))?.[1] ?? "", 10);
    expect(5 * step + 180).toBeLessThanOrEqual(420);
    expect(rule(coach, ".mb-settle")).toContain("calc(var(--settle-i, 0) * var(--coach-settle-step))");
    expect(coach).toMatch(/prefers-reduced-motion: reduce\) \{\s*:root \{[^}]*--coach-settle-step: 0ms;/);
  });

  test("the bars' grow ends with the 900ms count-up: 600ms plus 5 steps of 60ms, all zeroed under reduced motion", () => {
    const root = rule(coach, ":root");
    const ms = (name: string): number => Number.parseInt(new RegExp(`${name}:\\s*(\\d+)ms`).exec(root)?.[1] ?? "", 10);
    expect(ms("--coach-dur-bars") + 5 * ms("--coach-bars-step")).toBe(ms("--coach-dur-count"));
    const home = read("home.css");
    expect(rule(home, ".mb-bars[data-grow] .mb-bars__bar")).toContain(
      "animation: mb-bars-grow var(--coach-dur-bars) var(--coach-curve) backwards;",
    );
    for (const n of [2, 3, 4, 5, 6]) {
      expect(rule(home, `.mb-bars[data-grow] .mb-bars__slot:nth-child(${n}) .mb-bars__bar`)).toContain(
        `animation-delay: calc(var(--coach-bars-step) * ${n - 1});`,
      );
    }
    for (const name of ["--coach-dur-bars", "--coach-bars-step"]) {
      expect(coach).toMatch(new RegExp(`prefers-reduced-motion: reduce\\) \\{\\s*:root \\{[^}]*${name}: 0ms;`));
    }
  });

  test("the cash line draws in by a clip that grows (transform only), so the resting line carries no dash", () => {
    // A dash on a non-scaling stroke is sized from the viewBox, not the drawn width: at 1440 a resting
    // `stroke-dasharray` left the line ~10% short of today. The reveal is a clip rect scaled from 0 to full width.
    const home = read("home.css");
    expect(home).not.toMatch(/stroke-dash/);
    expect(rule(home, ".mb-area__reveal")).toContain(
      "animation: mb-area-draw var(--coach-dur-count) var(--coach-curve) backwards;",
    );
    expect(rule(home, ".mb-cash[data-switched] .mb-area__reveal")).toContain(
      "animation-duration: var(--coach-dur-sheet);",
    );
    const frames = /@keyframes mb-area-draw \{([\s\S]*?)\n\}/.exec(home)?.[1] ?? "";
    expect(frames).toMatch(/from \{\s*transform: scaleX\(0\);\s*\}/);
    expect(frames).toMatch(/to \{\s*transform: scaleX\(1\);\s*\}/);
    expect(frames.replace(/transform: scaleX\([01]\);/g, "")).not.toMatch(/[a-z-]+:/);
  });

  test("links are teal and the focus ring is the Maslow teal with a navy inner line", () => {
    expect(rule(coach, ":root")).toContain("--action-link: var(--coach-teal);");
    const focus = rule(coach, ":focus-visible");
    expect(focus).toContain("outline: 3px solid var(--focus-ring);");
    expect(focus).toContain("box-shadow: 0 0 0 1px var(--coach-navy);");
  });

  test("no pink signal remains in the app layer", () => {
    for (const css of [app, coach]) {
      expect(css).not.toContain("--action-signal");
      expect(css).not.toContain("hot-pink");
    }
  });

  test("vendored Maslow files are untouched", () => {
    const source = read("maslow/SOURCE.md");
    const pins = [...source.matchAll(/^([0-9a-f]{64})\s+(\S+)$/gm)];
    expect(pins.length).toBeGreaterThan(0);
    for (const [, sha, file] of pins) {
      const bytes = readFileSync(resolve(themeDir, "maslow", file as string));
      expect(createHash("sha256").update(bytes).digest("hex"), file).toBe(sha);
    }
  });
});
