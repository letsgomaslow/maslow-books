// Headless checker for the prototype. Each run gets its own browser, so parallel builders don't collide.
// Usage:
//   node design-lab/prototype/tools/check.mjs <route> [route...] [--company fern|demo|mirror] [--mode night|day]
//        [--width 1440] [--height 900] [--shot <dir>] [--reduced] [--eval "<js run after load, result printed>"]
// Prints console errors / page errors per route, and saves screenshots to --shot dir (default $TMPDIR).
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
const require = createRequire("/Users/kesh/Documents/CodeVault/maslow-books/package.json");
const { chromium } = require("playwright");

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i > -1 ? args[i + 1] : d; };
const flag = (k) => args.includes(`--${k}`);
const routes = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && !["--reduced"].includes(args[i - 1])));
const base = opt("base", "http://localhost:5310/prototype/");
const shotDir = opt("shot", tmpdir());
const company = opt("company", "fern");
const mode = opt("mode", "night");
const width = Number(opt("width", 1440)), height = Number(opt("height", 900));
const evalJs = opt("eval", null);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: flag("reduced") ? "reduce" : "no-preference" });
const page = await ctx.newPage();
let errors = [];
page.on("console", (m) => { if (m.type() === "error" && !/favicon|fonts\.g/.test(m.text())) errors.push(`console: ${m.text()}`); });
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
await page.goto(`${base}#today`);
await page.evaluate(({ company, mode }) => {
  localStorage.clear();
}, { company, mode });
await page.reload();
await page.waitForTimeout(400);
await page.evaluate(({ company, mode }) => {
  if (company === "demo") window.MB.store.openDemo();
  if (company === "mirror") window.MB.store.switchTo("co_fern_m");
  window.MB.store.setPref("mode", mode);
}, { company, mode });
for (const r of routes.length ? routes : ["today"]) {
  errors = [];
  await page.evaluate((r) => { location.hash = r; }, r);
  await page.waitForTimeout(1600);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  const file = join(shotDir, `check-${r}-${company}-${mode}-${width}.png`);
  await page.screenshot({ path: file, fullPage: false });
  let evalOut = "";
  if (evalJs) { try { evalOut = JSON.stringify(await page.evaluate(evalJs)); } catch (e) { evalOut = `eval error: ${e.message}`; } }
  console.log(`\n# ${r} (${company}, ${mode}, ${width}px)\n  screenshot: ${file}\n  horizontal overflow: ${overflow ? "YES" : "no"}\n  errors: ${errors.length ? `\n    ${errors.join("\n    ")}` : "none"}${evalOut ? `\n  eval: ${evalOut}` : ""}`);
}
await browser.close();
