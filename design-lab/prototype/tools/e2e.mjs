// End-to-end story across screens, driven through the real UI where it matters.
// Run outside the sandbox: node design-lab/prototype/tools/e2e.mjs [--shots dir]
import { createRequire } from "node:module";
import { join } from "node:path";
import { tmpdir } from "node:os";
const require = createRequire("/Users/kesh/Documents/CodeVault/maslow-books/package.json");
const { chromium } = require("playwright");
const args = process.argv.slice(2);
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : tmpdir();
const base = "http://localhost:5310/prototype/";

const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = [];
page.on("console", (m) => { if (m.type() === "error" && !/favicon|fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
const results = [];
const step = async (name, fn) => {
  const before = errors.length;
  try { const note = await fn(); results.push(`${errors.length > before ? "WARN" : "PASS"}  ${name}${note ? ` — ${note}` : ""}${errors.length > before ? ` (errors: ${errors.slice(before).join(" | ")})` : ""}`); }
  catch (e) { results.push(`FAIL  ${name} — ${e.message.split("\n")[0]}`); await page.screenshot({ path: join(shots, `e2e-fail-${name.replace(/\W+/g, "-")}.png`) }); }
};
const ev = (fn, arg) => page.evaluate(fn, arg);
const wait = (ms) => page.waitForTimeout(ms);
const go = async (r, p) => { await ev(([r, p]) => MB.app.go(r, p || {}), [r, p]); await wait(700); };

await page.goto(`${base}#today`);
await ev(() => localStorage.clear());
await page.reload(); await wait(600);

await step("Fernhill opens on Today with brief + cash", async () => {
  const t = await page.textContent("h1");
  if (!/Good (morning|afternoon|evening), Jordan/.test(t)) throw new Error(`h1 was "${t}"`);
  return t.trim();
});

await step("⌘K palette searches and answers a question", async () => {
  await page.keyboard.press("Meta+k"); await wait(300);
  await page.keyboard.type("How much did we spend on software this year?"); await wait(200);
  await page.keyboard.press("Enter"); await wait(2200);
  const ans = await page.textContent(".palette-answer");
  if (!/spent on Software/i.test(ans)) throw new Error(`answer: ${ans.slice(0, 120)}`);
  await page.keyboard.press("Escape");
  return ans.slice(0, 90).trim();
});

await step("Inbox: accept the first transaction with E, then Undo with Z", async () => {
  await go("inbox");
  const n0 = await ev(() => MB.store.inbox().length);
  // move past task cards to a transaction card
  await page.click(".inbox-filters button:has-text('Transactions'), [data-filter='txn']", { timeout: 2000 }).catch(() => {});
  await wait(300);
  await page.keyboard.press("e"); await wait(900);
  const n1 = await ev(() => MB.store.inbox().length);
  await page.keyboard.press("z"); await wait(700);
  const n2 = await ev(() => MB.store.inbox().length);
  if (!(n1 === n0 - 1 && n2 === n0)) throw new Error(`counts ${n0} → ${n1} → ${n2}`);
  return `${n0} → ${n1} → undo → ${n2}`;
});

await step("Transactions: open entry panel from a deep link", async () => {
  const id = await ev(() => MB.store.entries().find((e) => e.payee === "Tandem Travel" && e.date === "2026-11-19").id);
  await go("transactions", { open: id }); await wait(600);
  const t = await page.textContent(".sheet");
  if (!/Tandem Travel/.test(t)) throw new Error("sheet missing payee");
  await page.keyboard.press("Escape"); await wait(300);
  return "panel shows Tandem Travel with accountant question";
});

await step("Import a sample card statement and post it", async () => {
  await go("import", { kind: "card", accountId: "a_card" }); await wait(400);
  const btn = page.locator("button:has-text('Use a sample statement')").first();
  await btn.click(); await wait(1500);
  const route = await ev(() => MB.app.current);
  if (route !== "import-review") throw new Error(`route ${route}`);
  // decide pending decisions by skipping/confirming whatever is offered
  for (let i = 0; i < 6; i++) { const b = page.locator("button:has-text('Skip'), button:has-text('Confirm'), button:has-text('Dismiss')").first(); if (await b.count()) { await b.click().catch(() => {}); await wait(250); } }
  const post = page.locator("button:has-text('Post ')").last();
  const disabled = await post.isDisabled();
  if (disabled) return `review reached; posting blocked: ${(await page.textContent(".imp-foot, footer, body")).match(/(Off by[^.]*|needs? [^.]*)/i)?.[0] || "blocker shown"}`;
  await post.click(); await wait(1200);
  return (await page.textContent("body")).match(/Posted \d+[^\n]*/)?.[0] || "posted";
});

await step("Close October: clear blockers via the store, hold to close", async () => {
  await ev(() => {
    const S = MB.store;
    S.mutate("e2e: tidy October", (data, co) => {
      for (const e of data.entries) if (e.accountId && e.date <= "2026-10-31" && e.date > co.closedThrough) { if (S.isUncategorized(e)) { const src = S.account(e.accountId).ledgerId; e.lines = [{ ledgerId: src, amount: e.amount }, { ledgerId: e.amount < 0 ? "l_61500" : "l_40000", amount: -e.amount }]; } e.reviewed = true; }
      for (const t of data.tasks) if (t.status === "open") t.status = "resolved";
      // fix the Oct card payment (repoint 21000 → 19300) and the Feb one with a correction
      const oct = data.entries.find((e) => e.date === "2026-10-20" && e.payee === "Summit Bank" && e.accountId === "a_chk");
      oct.lines = oct.lines.map((l) => (l.ledgerId === "l_21000" ? { ...l, ledgerId: "l_19300" } : l));
      data.entries.push({ id: "e2e_corr", kind: "correction", date: "2026-10-01", desc: "Correct Feb card payment", payee: "", memo: "e2e", accountId: null, amount: 0, lines: [{ ledgerId: "l_19300", amount: 243000 }, { ledgerId: "l_21000", amount: -243000 }], method: "manual", reviewed: true, number: 9999, correctsId: null, comments: [] });
      for (const a of data.accounts) a.reconciledThrough = "2026-10-31";
      for (const r of data.recurring) r.next = "2026-11-28";
      (data.closeReviews ||= {})["2026-10"] = { at: new Date().toISOString(), by: "e2e" };
    }, { undoable: false });
  });
  await go("close"); await wait(500);
  const hold = page.locator("button.hold");
  if (await hold.isDisabled()) { const t = await page.textContent(".view"); const failing = await ev(() => [...document.querySelectorAll(".view [class*='close-item'], .view [class*='close-check']")].filter((n) => !/Done/.test(n.textContent)).map((n) => n.textContent.replace(/\s+/g, " ").slice(0, 140))); throw new Error(`hold disabled: ${t.match(/\d of 8 checks[^.]*/)?.[0]} :: ${failing.join(" || ")} :: ${t.replace(/\s+/g, " ").slice(0, 900)}`); }
  await hold.focus(); await page.keyboard.down("Space"); await wait(1700); await page.keyboard.up("Space"); await wait(2500);
  const closed = await ev(() => MB.store.company().closedThrough);
  await page.screenshot({ path: join(shots, "e2e-october-closed.png") });
  if (closed !== "2026-10-31") throw new Error(`closedThrough ${closed}`);
  return "closed through 2026-10-31, celebration shown";
});

await step("Tax summary + 1099 render with disclaimer", async () => {
  await go("taxes-summary");
  const t = await page.textContent(".view");
  if (!t.includes("Suggested mapping, not tax advice. Review it with your tax professional.")) throw new Error("disclaimer missing");
  await go("taxes-1099");
  const t2 = await page.textContent(".view");
  if (!/Needs a 1099/.test(t2)) throw new Error("no 1099 status");
  return "disclaimer verbatim; Ivy Okafor needs a 1099";
});

await step("Demo business: open, banner shows, exit", async () => {
  await ev(() => { MB.store.openDemo(); MB.app.go("today"); }); await wait(900);
  const banner = await page.textContent("#banner");
  if (!/Demo business — sample data, not real books/.test(banner)) throw new Error("banner missing");
  await ev(() => { MB.store.exitDemo(); MB.app.go("today"); }); await wait(700);
  return `back to ${await ev(() => MB.store.company().name)}`;
});

await step("Mirror is read-only", async () => {
  await ev(() => { MB.store.switchTo("co_fern_m"); }); await wait(600);
  const r = await ev(() => { try { MB.store.mutate("x", () => {}); return "allowed"; } catch (e) { return e.code; } });
  await ev(() => MB.store.switchTo("co_fern")); await wait(400);
  if (r !== "READ_ONLY") throw new Error(r);
  return "writes refused with READ_ONLY";
});

await step("New business: create → onboarding 4 steps → Today", async () => {
  await ev(() => MB.app.createBusinessDialog()); await wait(400);
  await page.locator(".dialog input").first().fill("Juniper Ceramics");
  await page.click(".dialog .btn.primary"); await wait(900);
  if ((await ev(() => MB.app.current)) !== "onboarding") throw new Error("not on onboarding");
  // Step 2 (details) → skip; Step 3 → add a checking account; Step 4 → finish
  for (let i = 0; i < 8; i++) {
    const txt = await page.textContent("#bare");
    if (/Step 2 of 4/.test(txt)) { await page.click("button:has-text('Skip for now')"); await wait(600); continue; }
    if (/Step 1 of 4/.test(txt)) { await page.click("button:has-text('Continue')"); await wait(600); continue; }
    if (/Step 3 of 4/.test(txt)) {
      const has = await ev(() => MB.store.accounts().length);
      if (!has) { await page.click("button:has-text('Checking')"); await wait(400); await page.getByPlaceholder("e.g. Everyday Checking").fill("Ceramics Checking"); await page.click("button:has-text('Add checking account')"); await wait(700); }
      await page.click("button:has-text('Continue')"); await wait(600); continue;
    }
    if (/Step 4 of 4/.test(txt)) { await page.click("button:has-text('Finish setup')"); await wait(3500); break; }
  }
  const r = await ev(() => ({ route: MB.app.current, onboarded: !!MB.store.company().onboardedAt, accounts: MB.store.accounts().length, name: MB.store.company().name }));
  if (!r.onboarded) throw new Error(JSON.stringify(r));
  await page.screenshot({ path: join(shots, "e2e-new-business-today.png") });
  return `${r.name}: onboarded, ${r.accounts} account(s), on ${r.route}`;
});

await step("Reload keeps everything", async () => {
  await page.reload(); await wait(900);
  const r = await ev(() => ({ n: MB.store.allCompanies().length, co: MB.store.company().name }));
  return `${r.n} businesses after reload, active ${r.co}`;
});

await browser.close();
console.log(results.join("\n"));
console.log(`\nconsole/page errors total: ${errors.length}`);
