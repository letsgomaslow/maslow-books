/* Maslow Books prototype — report engine (MB.ledger). Cash basis, integer cents, computed from entry lines. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const S = () => MB.store;

  /** Iterate every posted line with its entry, optional date range [from, to]. */
  function* lines({ from, to } = {}) {
    for (const e of S().entries()) {
      if (e.pending || e.voided) continue;
      if (from && e.date < from) continue;
      if (to && e.date > to) continue;
      for (const ln of e.lines) yield [ln, e];
    }
  }
  /** Raw debit-positive sum for a ledger. */
  function raw(ledgerId, range) { let s = 0; for (const [ln] of lines(range)) if (ln.ledgerId === ledgerId) s += ln.amount; return s; }
  /** Balance in the ledger's normal direction (assets/expenses +, others +). */
  function balance(ledgerId, range) { const l = S().ledger(ledgerId); return l ? raw(ledgerId, range) * S().normal(l) : 0; }

  function sumsByLedger(range) {
    const m = new Map();
    for (const [ln] of lines(range)) m.set(ln.ledgerId, (m.get(ln.ledgerId) || 0) + ln.amount);
    return m;
  }

  /** Statement balance of a source account (bank: money you have; card/loan: amount owed). */
  function accountBalance(accountId, asOf) {
    const a = S().account(accountId);
    if (!a) return 0;
    const r = raw(a.ledgerId, asOf ? { to: asOf } : undefined);
    return a.kind === "creditCard" || a.kind === "loan" ? -r : r;
  }
  const cashAccounts = () => S().accounts().filter((a) => ["checking", "savings", "cash"].includes(a.kind) && !a.archived);
  const cashOnHand = (asOf) => U.sum(cashAccounts(), (a) => accountBalance(a.id, asOf));

  /* --------------------------------------------------------------- P&L */
  const isPL = (l) => l.type === "income" || l.type === "expense";
  function pnl(from, to) {
    const sums = sumsByLedger({ from, to });
    const rows = S().ledgers().filter(isPL).map((l) => ({ ledger: l, amount: (sums.get(l.id) || 0) * -1 * (l.type === "expense" ? -1 : 1) }))
      .filter((r) => r.amount !== 0);
    const income = rows.filter((r) => r.ledger.type === "income");
    const cogs = rows.filter((r) => r.ledger.subtype === "cogs");
    const expenses = rows.filter((r) => r.ledger.type === "expense" && r.ledger.subtype !== "cogs");
    const ti = U.sum(income, (r) => r.amount), tc = U.sum(cogs, (r) => r.amount), te = U.sum(expenses, (r) => r.amount);
    return { income, cogs, expenses, totalIncome: ti, totalCogs: tc, grossProfit: ti - tc, totalExpenses: te, net: ti - tc - te };
  }
  /** Month keys between two ISO dates inclusive. */
  function monthsBetween(from, to) {
    const out = []; let k = U.monthKey(from); const end = U.monthKey(to);
    while (k <= end) { out.push(k); k = U.addMonths(k, 1); }
    return out;
  }
  /** P&L by month: [{key, ...pnl}] */
  function pnlByMonth(from, to) {
    return monthsBetween(from, to).map((k) => ({ key: k, ...pnl(`${k}-01` < from ? from : `${k}-01`, U.endOfMonth(k) > to ? to : U.endOfMonth(k)) }));
  }

  /* ---------------------------------------------------- Balance sheet */
  function balanceSheet(asOf) {
    const sums = sumsByLedger({ to: asOf });
    const row = (l) => ({ ledger: l, amount: (sums.get(l.id) || 0) * S().normal(l) });
    const L = S().ledgers();
    const assets = L.filter((l) => l.type === "asset").map(row).filter((r) => r.amount !== 0);
    const liabilities = L.filter((l) => l.type === "liability").map(row).filter((r) => r.amount !== 0);
    const equity = L.filter((l) => l.type === "equity").map(row).filter((r) => r.amount !== 0);
    // Net income to date rolls into equity as "Net income" (current year) + retained earnings (prior years).
    const yearStart = `${asOf.slice(0, 4)}-01-01`;
    const cur = pnl(yearStart, asOf).net;
    const prior = pnl("1900-01-01", U.addDays(yearStart, -1)).net;
    if (prior) equity.push({ ledger: { id: "re_prior", name: "Retained earnings (prior years)", code: "", type: "equity" }, amount: prior, computed: true });
    equity.push({ ledger: { id: "ni_cur", name: "Net income (this year)", code: "", type: "equity" }, amount: cur, computed: true });
    const ta = U.sum(assets, (r) => r.amount), tl = U.sum(liabilities, (r) => r.amount), te = U.sum(equity, (r) => r.amount);
    return { assets, liabilities, equity, totalAssets: ta, totalLiabilities: tl, totalEquity: te, balanced: ta === tl + te };
  }

  /* --------------------------------------------- Cash flow (direct, by category) */
  function cashFlow(from, to) {
    const cashLedgers = new Set(cashAccounts().map((a) => a.ledgerId));
    const by = new Map();
    let inflow = 0, outflow = 0;
    for (const e of S().entries()) {
      if (e.pending || e.voided || e.kind === "opening" || e.date < from || e.date > to) continue;
      const cashLine = e.lines.find((ln) => cashLedgers.has(ln.ledgerId));
      if (!cashLine) continue;
      for (const ln of e.lines) {
        if (cashLedgers.has(ln.ledgerId)) continue;
        const amt = -ln.amount; // money into cash is +
        const l = S().ledger(ln.ledgerId);
        const section = !l ? "Operating" : l.type === "equity" ? "Financing" : l.type === "liability" && (l.subtype === "loan-parent" || l.subtype === "loan") ? "Financing" : l.subtype === "fixed" ? "Investing" : "Operating";
        const key = `${section}|${ln.ledgerId}`;
        by.set(key, (by.get(key) || 0) + amt);
        if (amt > 0) inflow += amt; else outflow += amt;
      }
    }
    const sections = {};
    for (const [key, amt] of by) { const [sec, id] = key.split("|"); (sections[sec] ||= []).push({ ledger: S().ledger(id), amount: amt }); }
    for (const k in sections) sections[k].sort((a, b) => a.amount - b.amount);
    return { sections, inflow, outflow, net: inflow + outflow, start: cashOnHand(U.addDays(from, -1)), end: cashOnHand(to) };
  }

  /* -------------------------------------------------- General ledger */
  function generalLedger(ledgerId, from, to) {
    const l = S().ledger(ledgerId);
    let run = balance(ledgerId, { to: U.addDays(from, -1) });
    const opening = run;
    const rows = [];
    for (const e of [...S().entries()].sort((a, b) => a.date.localeCompare(b.date))) {
      if (e.pending || e.date < from || e.date > to) continue;
      for (const ln of e.lines) if (ln.ledgerId === ledgerId) { run += ln.amount * S().normal(l); rows.push({ entry: e, line: ln, debit: ln.amount > 0 ? ln.amount : 0, credit: ln.amount < 0 ? -ln.amount : 0, balance: run }); }
    }
    return { ledger: l, opening, rows, closing: run };
  }

  /* ------------------------------------------------- Trial balance */
  function trialBalance(asOf) {
    const sums = sumsByLedger({ to: asOf });
    const rows = S().ledgers().map((l) => { const s = sums.get(l.id) || 0; return { ledger: l, debit: s > 0 ? s : 0, credit: s < 0 ? -s : 0 }; }).filter((r) => r.debit || r.credit);
    const td = U.sum(rows, (r) => r.debit), tc = U.sum(rows, (r) => r.credit);
    return { rows, totalDebit: td, totalCredit: tc, balanced: td === tc };
  }

  /* ------------------------------------------------------- Insights */
  /** Average monthly net burn over the last n full months (positive = burning). */
  function burn(n = 3) {
    const end = U.endOfMonth(U.addMonths(U.monthKey(U.today()), -1));
    const start = `${U.addMonths(U.monthKey(end), -(n - 1))}-01`;
    const cf = cashFlow(start, end);
    const opOut = U.sum((cf.sections.Operating || []).filter((r) => r.amount < 0), (r) => r.amount);
    return { avgOut: -opOut / n, net: cf.net / n };
  }
  function runwayMonths() {
    const b = burn(3);
    if (b.net >= 0) return Infinity;
    return cashOnHand(U.today()) / -b.net;
  }
  /** Spending by ledger between two ranges, sorted by change. */
  function movers(curFrom, curTo, prevFrom, prevTo, limit = 6) {
    const a = sumsByLedger({ from: curFrom, to: curTo }), b = sumsByLedger({ from: prevFrom, to: prevTo });
    const ids = new Set([...a.keys(), ...b.keys()]);
    const out = [];
    for (const id of ids) {
      const l = S().ledger(id);
      if (!l || !isPL(l) || l.subtype === "uncategorized") continue;
      const sign = l.type === "income" ? -1 : 1;
      const cur = (a.get(id) || 0) * sign, prev = (b.get(id) || 0) * sign;
      if (cur === prev) continue;
      out.push({ ledger: l, cur, prev, delta: cur - prev });
    }
    return out.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta)).slice(0, limit);
  }
  /** Top payees by spend in a range. */
  function topPayees(from, to, limit = 5) {
    const m = new Map();
    for (const e of S().entries()) {
      if (!e.accountId || e.date < from || e.date > to || e.amount >= 0 || !e.payee) continue;
      const cat = S().categoryOf(e).ledger;
      if (cat && (cat.type === "asset" || cat.type === "liability" || cat.type === "equity")) continue;
      m.set(e.payee, (m.get(e.payee) || 0) - e.amount);
    }
    return [...m.entries()].map(([payee, amount]) => ({ payee, amount })).sort((a, b) => b.amount - a.amount).slice(0, limit);
  }

  /* -------------------------------------------------------- A/R aging */
  function arAging(asOf = U.today()) {
    const buckets = { current: [], "1-30": [], "31-60": [], "61-90": [], "90+": [] };
    for (const inv of S().invoices()) {
      if (!["sent", "overdue", "partial"].includes(inv.status)) continue;
      const due = U.daysBetween(inv.dueDate, asOf);
      const open = invoiceOpen(inv);
      const k = due <= 0 ? "current" : due <= 30 ? "1-30" : due <= 60 ? "31-60" : due <= 90 ? "61-90" : "90+";
      buckets[k].push({ invoice: inv, open, daysOver: Math.max(0, due) });
    }
    return buckets;
  }
  const invoiceTotal = (inv) => U.sum(inv.lines, (l) => Math.round(l.qty * l.rate));
  const invoicePaid = (inv) => U.sum(inv.payments || [], (p) => p.amount);
  const invoiceOpen = (inv) => invoiceTotal(inv) - invoicePaid(inv);

  /* ------------------------------------------------------------- Tax */
  /** Tax line for a ledger in a year: explicit override, else the ledger's suggested line. */
  function taxLine(l, year) {
    const m = S().d()?.taxMap || {};
    const o = m[`${l.id}|${year}`] ?? m[`${l.id}|*`];
    return { line: o !== undefined ? o : l.taxLine, source: o !== undefined ? "You chose" : "Suggested" };
  }
  function taxSummary(year) {
    const from = `${year}-01-01`, to = `${year}-12-31`;
    const sums = sumsByLedger({ from, to });
    const bal = sumsByLedger({ to });
    const lines = {};
    const unmapped = [];
    for (const l of S().ledgers()) {
      // P&L lines and distributions use the year's activity; Schedule L uses balances at Dec 31.
      const { line } = taxLine(l, year);
      const isL = !isPL(l) && l.subtype !== "distributions" && String(line || "").startsWith("L-");
      const s = isL ? bal.get(l.id) || 0 : sums.get(l.id) || 0;
      if (!s) continue;
      const amt = isPL(l) ? (l.type === "income" ? -s : s) : l.subtype === "distributions" ? s : s * S().normal(l);
      if (!line) { if (isPL(l) || l.subtype === "distributions") unmapped.push({ ledger: l, amount: amt }); continue; }
      (lines[line] ||= { line, items: [], amount: 0, deductible: 0 });
      let deductible = amt;
      let rule = null;
      if (l.taxCategory === "meals-50") { deductible = Math.round(amt / 2); rule = "Business meals are generally 50% deductible."; }
      if (l.taxCategory === "penalties") { deductible = 0; rule = "Fines and penalties aren't deductible."; }
      lines[line].items.push({ ledger: l, amount: amt, deductible, rule });
      lines[line].amount += amt; lines[line].deductible += deductible;
      if (l.taxCategory === "meals-50") {
        (lines["K-16c"] ||= { line: "K-16c", items: [], amount: 0, deductible: 0 });
        lines["K-16c"].items.push({ ledger: l, amount: amt - deductible, deductible: 0, rule: "The non-deductible half of meals." });
        lines["K-16c"].amount += amt - deductible;
      }
    }
    return { lines, unmapped };
  }

  MB.ledger = { lines, raw, balance, sumsByLedger, accountBalance, cashAccounts, cashOnHand, pnl, pnlByMonth, monthsBetween, balanceSheet, cashFlow,
    generalLedger, trialBalance, burn, runwayMonths, movers, topPayees, arAging, invoiceTotal, invoicePaid, invoiceOpen, taxLine, taxSummary };
})();
