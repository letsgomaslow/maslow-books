// Integration tour: every registered route × business (fern, demo, mirror) × width (1440, 390).
// Reports console/page errors, horizontal overflow and empty views. Optional --shots <dir> saves 1440 night shots.
// Run outside the sandbox (Chromium): node design-lab/prototype/tools/tour.mjs [--shots dir] [--mode day]
import { createRequire } from "node:module";
import { join } from "node:path";
const require = createRequire("/Users/kesh/Documents/CodeVault/maslow-books/package.json");
const { chromium } = require("playwright");
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i > -1 ? args[i + 1] : d; };
const shots = opt("shots", null), mode = opt("mode", "night");
const base = "http://localhost:5310/prototype/";
const browser = await chromium.launch();
const problems = [];
let checked = 0;
for (const width of [1440, 390]) {
  for (const company of ["fern", "demo", "mirror"]) {
    const ctx = await browser.newContext({ viewport: { width, height: width > 500 ? 900 : 844 } });
    const page = await ctx.newPage();
    let errors = [];
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(`${base}#today`);
    await page.evaluate(() => localStorage.clear());
    await page.reload(); await page.waitForTimeout(500);
    await page.evaluate(({ company, mode }) => { if (company === "demo") MB.store.openDemo(); if (company === "mirror") MB.store.switchTo("co_fern_m"); MB.store.setPref("mode", mode); }, { company, mode });
    const routes = await page.evaluate(() => Object.keys(MB.app.screens).filter((r) => !["welcome", "onboarding"].includes(r)));
    for (const r of routes) {
      errors = [];
      await page.evaluate((r) => { document.querySelectorAll(".scrim, .sheet, .dialog, .popover, .palette-wrap").forEach((n) => n.remove()); location.hash = r; }, r);
      await page.waitForTimeout(width > 500 ? 700 : 450);
      const info = await page.evaluate(() => ({ overflow: document.documentElement.scrollWidth > innerWidth + 1, text: (document.querySelector("#viewHost .view, #bare .view")?.innerText || "").trim().length, route: MB.app.current }));
      checked++;
      const tag = `${r} [${company}, ${width}px]`;
      if (errors.length) problems.push(`${tag}: ${errors.slice(0, 3).join(" | ")}`);
      if (info.overflow) problems.push(`${tag}: horizontal overflow`);
      if (info.text < 20) problems.push(`${tag}: view looks empty (${info.text} chars, route=${info.route})`);
      if (shots && width === 1440 && company === "fern") await page.screenshot({ path: join(shots, `tour-${r}-${mode}.png`) });
    }
    await ctx.close();
  }
}
await browser.close();
console.log(`checked ${checked} route renders`);
console.log(problems.length ? `PROBLEMS (${problems.length}):\n- ${problems.join("\n- ")}` : "no problems found");
