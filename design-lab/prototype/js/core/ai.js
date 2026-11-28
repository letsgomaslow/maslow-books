/* Maslow Books prototype — simulated AI (MB.ai).
   Everything is computed from the real prototype data. The "model" is deterministic heuristics so the
   prototype works offline; the UX (provider choice, consent, confidence, Why, review step) is the real design.
   Pipeline per the spec: rules → vendor memory → AI. Balance-sheet categories are never auto-accepted. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const S = () => MB.store;
  const delay = (ms) => new Promise((r) => setTimeout(r, U.reduced() ? 0 : ms));

  /* ------------------------------------------------------------ Providers */
  const cfg = () => S().providers();
  function providerFor(task) {
    const c = cfg();
    const id = c.tasks[task] || c.tasks.default;
    const p = c.providers.find((x) => x.id === id && x.on);
    return p || c.providers.find((x) => x.on) || null;
  }
  const anyOn = () => cfg().providers.some((p) => p.on);
  function logRun(task, provider, ok = true, size = 1) {
    cfg().runs.unshift({ at: new Date().toISOString(), provider: provider.id, task, tokensIn: Math.round(4000 + Math.random() * 9000 * size), tokensOut: Math.round(400 + Math.random() * 900 * size),
      cost: provider.group === "api" ? Math.round(2 + Math.random() * 30 * size) : null, ok, ms: Math.round(2500 + Math.random() * 6000) });
    if (cfg().runs.length > 200) cfg().runs.pop();
  }

  /* ------------------------------------------------------ Suggestions */
  const KEYWORDS = [
    [/AIR|AIRFARE|AIRLINE|HOTEL|LODG|RIDESHARE|TAXI|TRAVEL/, "61300", "Travel booking or transport."],
    [/BISTRO|CAFE|COFFEE|RESTAURANT|DINER|GRILL|EATS|KITCHEN/, "60800", "Restaurant or café."],
    [/LEGAL|LAW|LLP|ATTORNEY|CPA|ACCOUNTING/, "60700", "Legal or accounting firm."],
    [/HOSTING|CLOUD|AWS|SERVER/, "60500", "Hosting or cloud service."],
    [/SOFTWARE|\.IO|SUBSCR|APP|SAAS|STOCK IMAGES|FONTS|DESIGN TOOLS/, "60400", "Software, subscription or creative asset."],
    [/ADS|ADVERTIS|MARKETING|CAMPAIGN/, "60000", "Advertising platform."],
    [/INSURANCE|PREMIUM/, "60600", "Insurance premium."],
    [/OFFICE|SUPPLY|STAPLES|PAPER/, "60900", "Office supplies store."],
    [/PAYROLL/, "62100", "Payroll provider."],
    [/WIRE FEE|SERVICE FEE|BANK FEE|OVERDRAFT/, "60100", "Bank fee."],
    [/INTERNET|FIBER|PHONE|MOBILE|UTILIT/, "61400", "Internet or utilities."],
    [/COURSE|ACADEMY|WORKSHOP|TRAINING/, "61500", "Course or training."],
    [/INTEREST/, "42000", "Interest payment."],
    [/SHIPPING|POSTAGE|FEDEX|UPS|USPS/, "61600", "Shipping."],
  ];
  /** Vendor memory: the most common category for this payee among reviewed entries. */
  function vendorMemory(e) {
    const counts = new Map();
    for (const x of S().entries()) {
      if (x === e || !x.reviewed || x.payee !== e.payee || !x.accountId) continue;
      const cat = S().categoryOf(x);
      if (cat.split || !cat.ledger || cat.ledger.subtype === "uncategorized") continue;
      counts.set(cat.ledger.id, (counts.get(cat.ledger.id) || 0) + 1);
    }
    if (!counts.size) return null;
    const total = U.sum([...counts.values()]);
    const [ledgerId, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (n < 2) return null;
    return { ledgerId, confidence: Math.min(0.99, 0.6 + (n / total) * 0.3 + Math.min(n, 10) * 0.01), why: `You've put ${n} earlier ${e.payee} transactions in ${S().ledger(ledgerId).name}.`, by: "Vendor memory", evidence: n };
  }
  function suggest(e) {
    const rule = S().ruleFor(e);
    if (rule) return { ledgerId: rule.ledgerId, confidence: 1, why: `Rule: ${rule.name} (matched '${rule.contains[0]}')`, by: "Rule", ruleId: rule.id };
    const mem = vendorMemory(e);
    if (mem && mem.confidence >= 0.9) return mem;
    const text = `${e.desc} ${e.payee}`.toUpperCase();
    for (const [re, code, why] of KEYWORDS) {
      if (re.test(text)) {
        const dirOk = code.startsWith("4") ? e.amount > 0 : e.amount < 0;
        if (!dirOk) continue;
        // Keyword hints run locally; only label them as a provider's work when one is on.
        const prov = providerFor("categories");
        return { ledgerId: `l_${code}`, confidence: mem ? 0.9 : prov ? 0.78 + (text.length % 7) / 100 : 0.7, why: mem ? `${why} ${mem.why}` : why, by: prov ? prov.name : "Pattern match" };
      }
    }
    if (mem) return mem;
    if (e.amount > 0) {
      const inv = S().invoices().find((i) => ["sent", "overdue"].includes(i.status) && MB.ledger.invoiceOpen(i) === e.amount);
      if (inv) return { ledgerId: "l_40000", confidence: 0.99, why: `Matches invoice #${inv.number} to the cent.`, by: "Invoice match", invoiceId: inv.id };
    }
    return null;
  }
  /** Click-only "Suggest categories" (Plan 3 rule: suggestions prefill, never auto-apply). */
  async function suggestFor(entryIds) {
    const p = providerFor("categories");
    if (!p) throw new S().BooksError("NO_PROVIDER", "Turn on an AI provider in Settings → AI providers to get suggestions.");
    await delay(700 + entryIds.length * 60);
    const out = {};
    for (const id of entryIds) { const e = S().entry(id); const s = e && suggest(e); if (s) out[id] = s; }
    logRun("Suggesting categories", p, true, Math.max(1, entryIds.length / 5));
    return out;
  }
  /** Apply automation policy to fresh entries (used by import + sync). Returns counts. */
  function autoCategorize(data, entryList) {
    const a = cfg().automation;
    let auto = 0, suggested = 0;
    for (const e of entryList) {
      const s = suggest(e);
      if (!s) continue;
      const l = S().ledger(s.ledgerId);
      const bs = l && ["asset", "liability", "equity"].includes(l.type);
      const allowed = s.by === "Rule" || (a.level === "auto-high" && !bs && s.confidence * 100 >= a.threshold && (s.by === "Vendor memory" || s.evidence)) || (a.level === "auto-all" && !bs && s.confidence * 100 >= a.threshold);
      if (allowed) {
        const src = S().account(e.accountId)?.ledgerId;
        e.lines = [{ ledgerId: src, amount: e.amount }, { ledgerId: s.ledgerId, amount: -e.amount }];
        e.method = s.by === "Rule" ? "rule" : "ai"; e.confidence = s.confidence; e.why = { text: s.why, ruleId: s.ruleId }; e.suggestion = null;
        auto++;
      } else { e.suggestion = s; suggested++; }
    }
    return { auto, suggested };
  }

  /* ----------------------------------------------------------- Receipts */
  async function readReceipt(receipt) {
    const p = providerFor("receipts");
    if (!p) return null;
    await delay(900);
    logRun("Reading receipts", p);
    const cands = matchReceipt(receipt);
    return { merchant: receipt.merchant, date: receipt.date, total: receipt.total, tax: receipt.tax, candidates: cands };
  }
  /** Receipt matching rules from the spec: money-out only; exact/1%/≤$1 or +25% tip on merchant match; posted 0–5 days after. */
  function matchReceipt(r) {
    const out = [];
    for (const e of S().entries()) {
      if (!e.accountId || e.amount >= 0) continue;
      const amt = -e.amount;
      const days = U.daysBetween(r.date, e.date);
      if (days < 0 || days > 5) continue;
      const merchant = e.payee && r.merchant && (e.payee.toLowerCase().includes(r.merchant.toLowerCase().split(" ")[0]) || r.merchant.toLowerCase().includes(e.payee.toLowerCase().split(" ")[0]));
      const diff = amt - r.total;
      const close = Math.abs(diff) <= Math.max(100, Math.round(r.total * 0.01));
      const tip = merchant && diff >= 0 && diff <= r.total * 0.25;
      if (!close && !tip) continue;
      const score = (close ? 0.6 : 0.45) + (merchant ? 0.3 : 0) + (5 - days) * 0.02;
      out.push({ entryId: e.id, score: Math.min(1, score), reason: close ? (diff === 0 ? "Same amount" : "Amount within 1%") : `Includes a ${U.money(diff)} tip` });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, 5);
  }

  /* --------------------------------------------------------- Statements */
  async function readStatement(batch) {
    const p = providerFor("statements");
    if (!p || !p.caps.includes("pdf")) throw new S().BooksError("NO_PROVIDER", p ? `${p.name} can't read PDFs. Pick another provider for statements.` : "Turn on an AI provider in Settings → AI providers to read this file.");
    await delay(1600);
    logRun("Reading statements", p, true, 2);
    return true;
  }

  /* ----------------------------------------------------------- Anomalies */
  function anomalies() {
    const out = [];
    const today = U.today();
    const curM = U.monthKey(today), prevM = U.addMonths(curM, -1);
    // Recurring vendor price change
    const isExpense = (e) => { const c = S().categoryOf(e); return !c.split && c.ledger?.type === "expense" && c.ledger.subtype !== "uncategorized"; };
    const byPayee = U.groupBy(S().entries().filter((e) => e.accountId && e.amount < 0 && e.payee && isExpense(e)), (e) => e.payee);
    for (const [payee, list] of Object.entries(byPayee)) {
      const sorted = list.sort((a, b) => a.date.localeCompare(b.date));
      if (sorted.length < 4) continue;
      const last = sorted.at(-1), prev = sorted.at(-3);
      if (U.monthKey(last.date) < prevM) continue;
      const change = (last.amount - prev.amount) / prev.amount;
      const monthly = new Set(sorted.slice(-4).map((e) => U.monthKey(e.date))).size === 4;
      const steady = Math.abs(sorted.at(-4).amount - prev.amount) <= 100;
      if (monthly && steady && Math.abs(change) >= 0.15 && Math.abs(last.amount - prev.amount) >= 5000)
        out.push({ kind: "price", payee, entryIds: [last.id, prev.id], text: `${payee} went from ${U.money(-prev.amount)} to ${U.money(-last.amount)} a month (${change > 0 ? "+" : ""}${Math.round(change * 100)}%).`, since: last.date });
    }
    // New vendor, large charge
    for (const e of S().entries()) {
      if (!e.accountId || e.amount > -100000 || e.date < `${prevM}-01`) continue;
      if (S().entries().filter((x) => x.payee === e.payee).length === 1) out.push({ kind: "new-large", payee: e.payee, entryIds: [e.id], text: `First payment to ${e.payee}: ${U.money(-e.amount)}.`, since: e.date });
    }
    return out;
  }

  /* --------------------------------------------------------------- Ask */
  const QUARTERS = { q1: ["01-01", "03-31"], q2: ["04-01", "06-30"], q3: ["07-01", "09-30"], q4: ["10-01", "12-31"] };
  function parsePeriod(q) {
    const t = U.today(), y = t.slice(0, 4), m = U.monthKey(t);
    const s = q.toLowerCase();
    for (const [i, name] of U.MONTHS_LONG.entries()) if (s.includes(name.toLowerCase()) || new RegExp(`\\b${U.MONTHS[i].toLowerCase()}\\b`).test(s)) { const k = `${y}-${String(i + 1).padStart(2, "0")}`; return { from: `${k}-01`, to: U.endOfMonth(k), label: `${name} ${y}` }; }
    for (const [k, [a, b]] of Object.entries(QUARTERS)) if (s.includes(k)) return { from: `${y}-${a}`, to: `${y}-${b}`, label: `${k.toUpperCase()} ${y}` };
    if (s.includes("last month")) { const k = U.addMonths(m, -1); return { from: `${k}-01`, to: U.endOfMonth(k), label: U.monthLabel(k, true) }; }
    if (s.includes("this month")) return { from: `${m}-01`, to: t, label: U.monthLabel(m, true) };
    if (s.includes("last quarter")) { const qn = Math.floor((Number(m.slice(5)) - 1) / 3); const [a, b] = Object.values(QUARTERS)[(qn + 3) % 4]; return { from: `${y}-${a}`, to: `${y}-${b}`, label: `Q${((qn + 3) % 4) + 1} ${y}` }; }
    if (s.includes("this quarter")) { const qn = Math.floor((Number(m.slice(5)) - 1) / 3); const [a] = Object.values(QUARTERS)[qn]; return { from: `${y}-${a}`, to: t, label: `Q${qn + 1} ${y} so far` }; }
    if (s.includes("last year") || s.includes("2025")) return { from: "2025-01-01", to: "2025-12-31", label: "2025" };
    return { from: `${y}-01-01`, to: t, label: `${y} so far` };
  }
  function findLedger(q) {
    const s = q.toLowerCase();
    const syn = { software: "60400", subscriptions: "60400", hosting: "60500", cloud: "60500", meals: "60800", food: "60800", travel: "61300", rent: "61000", insurance: "60600", contractors: "60200", contractor: "60200", payroll: "62100", salary: "62000", advertising: "60000", ads: "60000", marketing: "60000", legal: "60700", office: "60900", internet: "61400", education: "61500", training: "61500" };
    for (const [w, code] of Object.entries(syn)) if (s.includes(w)) return S().ledgerByCode(code);
    return S().ledgers().find((l) => (l.type === "expense" || l.type === "income") && s.includes(l.name.toLowerCase()));
  }
  function findPayee(q) {
    const s = q.toLowerCase();
    const names = [...new Set(S().entries().map((e) => e.payee).filter(Boolean))];
    return names.find((n) => s.includes(n.toLowerCase()) || s.includes(n.toLowerCase().split(" ")[0]) && n.length > 4 && n.toLowerCase().split(" ")[0].length > 4);
  }
  function monthlyBars(filterFn, from, to) {
    return MB.ledger.monthsBetween(from, to).map((k) => ({ label: U.monthLabel(k), value: U.sum(S().entries().filter((e) => U.monthKey(e.date) === k && filterFn(e)), (e) => Math.abs(e.amount)) }));
  }

  /**
   * ask("How much did we spend on hosting this year?") →
   * { text, table?: {cols, rows}, bars?: [{label,value}], entryIds?: [], link?: {label, route}, followups?: [] }
   */
  async function ask(question) {
    const p = providerFor("ask");
    if (!cfg().automation.ask) return { text: "Ask your books is turned off in Settings → AI.", followups: [] };
    if (!p) return { text: "Turn on an AI provider in Settings → AI providers to ask questions. Your data stays on this Mac until you do.", followups: [], link: { label: "Open AI providers", route: "settings/ai" } };
    await delay(500);
    const q = question.trim();
    const s = q.toLowerCase();
    const per = parsePeriod(q);
    const inRange = (e) => e.date >= per.from && e.date <= per.to;
    logRun("Answering a question", p, true, 0.5);
    const L = MB.ledger;

    if (/runway|how long|burn/.test(s)) {
      const cash = L.cashOnHand(U.today()), rw = L.runwayMonths(), b = L.burn(3);
      return { text: rw === Infinity ? `You have ${U.money(cash, { dp: 0 })} in cash and the business is cash-positive over the last 3 months (averaging ${U.money(b.net, { dp: 0, sign: true })} a month), so there's no burn to measure.` : `At your 3-month average burn of ${U.money(-b.net, { dp: 0 })}, ${U.money(cash, { dp: 0 })} in cash lasts about ${rw.toFixed(1)} months.`, followups: ["What were our biggest expenses last month?", "How much cash came in this quarter?"] };
    }
    if (/cash|bank balance|how much (money )?do we have/.test(s) && !/flow|came in/.test(s)) {
      const rows = L.cashAccounts().map((a) => [a.name, U.money(L.accountBalance(a.id, U.today()))]);
      return { text: `You have ${U.money(L.cashOnHand(U.today()))} across ${rows.length} cash accounts as of today.`, table: { cols: ["Account", "Balance"], rows }, followups: ["What's our runway?", "How much do customers owe us?"] };
    }
    if (/owe us|receivable|overdue|unpaid invoice|outstanding/.test(s)) {
      const open = S().invoices().filter((i) => ["sent", "overdue"].includes(i.status));
      const total = U.sum(open, (i) => L.invoiceOpen(i));
      const rows = open.map((i) => [`#${i.number}`, S().customers().find((c) => c.id === i.customerId)?.name, U.fmtDate(i.dueDate), i.status === "overdue" ? "Overdue" : "Sent", U.money(L.invoiceOpen(i))]);
      return { text: `Customers owe ${U.money(total)} on ${open.length} invoices. ${open.filter((i) => i.status === "overdue").length} ${open.filter((i) => i.status === "overdue").length === 1 ? "is" : "are"} overdue.`, table: { cols: ["Invoice", "Customer", "Due", "Status", "Open"], rows }, link: { label: "Open invoices", route: "invoices" }, followups: ["Which client paid fastest?"] };
    }
    if (/paid fastest|pays fastest|days to pay/.test(s)) {
      const by = {};
      for (const i of S().invoices()) for (const pmt of i.payments || []) { const d = U.daysBetween(i.issueDate, pmt.date); (by[i.customerId] ||= []).push(d); }
      const rows = Object.entries(by).map(([id, ds]) => [S().customers().find((c) => c.id === id)?.name, (U.sum(ds) / ds.length).toFixed(0), String(ds.length)]).sort((a, b) => a[1] - b[1]);
      return { text: `${rows[0][0]} pays fastest, in ${rows[0][1]} days on average. ${rows.at(-1)[0]} is slowest at ${rows.at(-1)[1]} days.`, table: { cols: ["Customer", "Avg days to pay", "Invoices"], rows }, followups: ["How much do customers owe us?"] };
    }
    if (/1099|contractor/.test(s) && !/spend|spent/.test(s)) {
      return { text: "Open 1099 contractors to see who needs a 1099-NEC this year. Payments by card are excluded automatically.", link: { label: "Open 1099 contractors", route: "taxes/1099" }, followups: ["How much did we pay contractors this year?"] };
    }
    if (/review|uncategorized|inbox|to do|need(s)? (my|me)/.test(s)) {
      const n = S().inbox().length;
      return { text: `${n} items are waiting in your inbox: transactions to review and cleanup tasks.`, link: { label: "Open inbox", route: "inbox" }, followups: [] };
    }
    if (/profit|net income|make money|margin/.test(s)) {
      const r = L.pnl(per.from, per.to);
      const bars = L.pnlByMonth(per.from, per.to).map((x) => ({ label: U.monthLabel(x.key), value: x.net }));
      return { text: `Profit for ${per.label} is ${U.money(r.net, { dp: 0 })} on ${U.money(r.totalIncome, { dp: 0 })} of income (${r.totalIncome ? Math.round((r.net / r.totalIncome) * 100) : 0}% margin).`, bars, link: { label: "Open profit and loss", route: "reports/pnl" }, followups: ["What were our biggest expenses last month?", "How much revenue came from Northlight Co.?"] };
    }
    if (/biggest|largest|top/.test(s)) {
      const lp = /month/.test(s) ? parsePeriod(s.includes("this") ? "this month" : "last month") : per;
      const top = L.pnl(lp.from, lp.to).expenses.sort((a, b) => b.amount - a.amount).slice(0, 6);
      return { text: `Your biggest expense in ${lp.label} was ${top[0]?.ledger.name} at ${U.money(top[0]?.amount || 0, { dp: 0 })}.`, table: { cols: ["Category", "Amount"], rows: top.map((r) => [r.ledger.name, U.money(r.amount, { dp: 0 })]) }, followups: ["What changed since last month?"] };
    }
    if (/changed|moved|different|compare/.test(s)) {
      const cur = U.addMonths(U.monthKey(U.today()), -1), prev = U.addMonths(cur, -1);
      const mv = L.movers(`${cur}-01`, U.endOfMonth(cur), `${prev}-01`, U.endOfMonth(prev), 6);
      return { text: `Here's what moved most between ${U.monthLabel(prev, true)} and ${U.monthLabel(cur, true)}.`, table: { cols: ["Category", U.monthLabel(prev), U.monthLabel(cur), "Change"], rows: mv.map((x) => [x.ledger.name, U.money(x.prev, { dp: 0 }), U.money(x.cur, { dp: 0 }), U.money(x.delta, { dp: 0, sign: true })]) }, followups: [] };
    }
    const payee = findPayee(q);
    const led = findLedger(q);
    if (payee || led || /spend|spent|cost|pay|paid|revenue|income|earn|came in/.test(s)) {
      let filter, label;
      if (payee) { filter = (e) => e.payee === payee; label = payee; }
      else if (led) { filter = (e) => S().categoryLines(e).some((ln) => ln.ledgerId === led.id); label = led.name; }
      else if (/revenue|income|earn|came in/.test(s)) { filter = (e) => e.accountId && e.amount > 0 && S().categoryLines(e).some((ln) => S().ledger(ln.ledgerId)?.type === "income"); label = "income"; }
      else { filter = (e) => e.accountId && e.amount < 0 && S().categoryLines(e).some((ln) => S().ledger(ln.ledgerId)?.type === "expense"); label = "expenses"; }
      const list = S().entries().filter((e) => inRange(e) && filter(e) && e.accountId);
      const total = U.sum(list, (e) => Math.abs(e.amount));
      const verb = list.some((e) => e.amount > 0) && !list.some((e) => e.amount < 0) ? "received from" : "spent on";
      return { text: list.length ? `You ${verb} ${label} ${U.money(total)} in ${per.label}, across ${list.length} transaction${list.length === 1 ? "" : "s"}.` : `I found no ${label} transactions in ${per.label}.`,
        bars: monthlyBars((e) => filter(e) && e.accountId, per.from, per.to).filter((b, i, arr) => arr.length <= 12), entryIds: list.map((e) => e.id), followups: [`What changed since last month?`] };
    }
    return { text: "I can answer questions about spending, income, profit, cash, runway, invoices, contractors and what changed. Try one of these.", followups: ["How much did we spend on software this year?", "What's our runway?", "Which client paid fastest?", "What changed since last month?"] };
  }

  /** Natural-language filter → typed filter schema (never SQL). */
  function parseFilter(text) {
    const f = {};
    const s = text.toLowerCase();
    const per = parsePeriod(text);
    if (/(this|last) (month|quarter|year)|q[1-4]|january|february|march|april|may|june|july|august|september|october|november|december/.test(s)) { f.from = per.from; f.to = per.to; f.periodLabel = per.label; }
    const over = s.match(/(over|above|more than|>)\s*\$?([\d,]+)/); if (over) f.min = Number(over[2].replace(/,/g, "")) * 100;
    const under = s.match(/(under|below|less than|<)\s*\$?([\d,]+)/); if (under) f.max = Number(under[2].replace(/,/g, "")) * 100;
    if (/uncategori/.test(s)) f.uncategorized = true;
    if (/unreviewed|to review|not reviewed/.test(s)) f.reviewed = false;
    if (/card/.test(s)) f.kind = "creditCard";
    if (/income|deposit|money in/.test(s)) f.direction = "in";
    if (/expense|spend|money out|charge/.test(s)) f.direction = "out";
    const led = findLedger(text); if (led) f.ledgerId = led.id;
    const payee = findPayee(text); if (payee) f.payee = payee;
    return f;
  }

  MB.ai = { providerFor, anyOn, logRun, suggest, suggestFor, vendorMemory, autoCategorize, readReceipt, matchReceipt, readStatement, anomalies, ask, parseFilter, parsePeriod };
})();
