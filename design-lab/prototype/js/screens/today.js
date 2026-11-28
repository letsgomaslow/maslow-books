/* Today — the daily brief. Owner: lead. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { h, esc, icon, money } = U;
  const S = MB.store, L = MB.ledger;

  let range = "90D";

  /** End-of-day cash balances for the last n days. */
  function cashSeries(days) {
    const cashLedgers = new Set(L.cashAccounts().map((a) => a.ledgerId));
    const end = U.today(), start = U.addDays(end, -days);
    let bal = L.cashOnHand(U.addDays(start, -1));
    const byDay = new Map();
    for (const e of S.entries()) {
      if (e.pending || e.date < start || e.date > end) continue;
      for (const ln of e.lines) if (cashLedgers.has(ln.ledgerId)) byDay.set(e.date, (byDay.get(e.date) || 0) + ln.amount);
    }
    const out = [];
    for (let d = start; d <= end; d = U.addDays(d, 1)) { bal += byDay.get(d) || 0; out.push(bal); }
    // thin to ~45 points
    const step = Math.max(1, Math.floor(out.length / 45));
    return out.filter((_, i) => i % step === 0 || i === out.length - 1);
  }

  function greeting() {
    const hr = new Date().getHours();
    return hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
  }

  function headline() {
    const c = S.company();
    const inbox = S.inbox().length;
    const next = MB.app.nextCloseMonth();
    const nextName = U.monthLabel(next, true).split(" ")[0];
    const monthOver = U.endOfMonth(next) < U.today();
    const first = S.user().name.split(" ")[0];
    if (!S.entries().some((e) => e.accountId)) return [`${greeting()}, ${first}.`, "Your books are ready for transactions. Import a statement or connect Mercury to get started."];
    const cur = U.monthKey(U.today()), prev = U.addMonths(cur, -1);
    const inNow = L.pnl(`${prev}-01`, U.endOfMonth(prev)).totalIncome, inBefore = L.pnl(`${U.addMonths(prev, -1)}-01`, U.endOfMonth(U.addMonths(prev, -1))).totalIncome;
    const trend = inNow >= inBefore ? `${U.monthLabel(prev, true).split(" ")[0]} income came in ${money(inNow - inBefore, { dp: 0 })} above the month before` : `${U.monthLabel(prev, true).split(" ")[0]} income was ${money(inBefore - inNow, { dp: 0 })} below the month before`;
    const h1 = monthOver ? (inbox ? `${nextName} is almost ready to close.` : `${nextName} is ready to close.`) : inbox ? "A few things need you today." : "Your books are up to date.";
    const sub = `${trend}. ${inbox ? `${inbox} item${inbox === 1 ? "" : "s"} in your inbox, ` : "Nothing in your inbox, "}${monthOver ? `then you can lock ${nextName}.` : "and nothing else is due."}`;
    return [`${greeting()}, ${first}. ${h1}`, c.kind === "demo" ? `${sub} This is sample data.` : sub];
  }

  function gettingStarted() {
    const d = S.d(), c = S.company();
    if (d.gettingStarted?.dismissed || c.kind !== "working") return null;
    const steps = [
      ["Business details", !!(c.legalName && c.structure && c.taxClass !== "unknown"), "settings-business"],
      ["Accounts added", S.accounts().length > 0, "accounts"],
      ["First statement imported", S.batches().some((b) => b.status === "posted") || d.mercury.connected, "import"],
      ["Transactions reviewed", S.entries().some((e) => e.accountId) && !S.entries().some((e) => e.accountId && !e.reviewed), "inbox"],
      ["Rules created", S.rules().length > 0, "rules"],
    ];
    const done = steps.filter((s) => s[1]).length;
    if (done === steps.length) return null;
    const card = h("article.card.glass.today-start", { style: { "--i": 1 } });
    const head = h("div.card-head", h("h3", "Getting started"), h("span.faint.small", `${done} of ${steps.length} done`), h("span.spacer"));
    head.append(MB.ui.btn("", { icon: "x", kind: "ghost", sm: true, title: "Dismiss getting started", onClick: () => S.act("Dismissed getting started", (data) => { data.gettingStarted.dismissed = true; }, "Getting started hidden") }));
    card.append(head, h("div.progress", { style: { "--w": `${(done / steps.length) * 100}%` } }, h("i")));
    const list = h("div.today-steps");
    for (const [label, ok, route] of steps) {
      const b = h(`button.today-step${ok ? ".is-done" : ""}`, { type: "button", onclick: () => MB.app.go(route) });
      b.innerHTML = `<span class="today-check">${ok ? icon("check") : ""}</span><span>${esc(label)}</span>${ok ? "" : icon("arrow")}`;
      list.append(b);
    }
    card.append(list);
    return card;
  }

  function hero() {
    const cash = L.cashOnHand(U.today());
    const lastMonthEnd = U.endOfMonth(U.addMonths(U.monthKey(U.today()), -1));
    const delta = cash - L.cashOnHand(lastMonthEnd);
    const rw = L.runwayMonths(), b = L.burn(3);
    const card = h("article.card.glass.today-hero", { style: { "--i": 2 }, "aria-label": "Cash on hand" });
    const amount = h("div.today-amount.num");
    const segEl = MB.ui.seg(["30D", "90D", "1Y"], range, (r) => { range = r; sparkHost.innerHTML = ""; sparkHost.append(MB.ui.spark(cashSeries(r === "30D" ? 30 : r === "90D" ? 90 : 365))); }, { ariaLabel: "Chart range" });
    const top = h("div.today-hero-top",
      h("div", h("h3", "Cash on hand"), amount, h("div.today-meta", h("span", { class: `delta ${delta >= 0 ? "pos" : "neg"}` }, `${delta >= 0 ? "▲" : "▼"} ${money(Math.abs(delta), { dp: 0 })}`), h("span", `since ${U.fmtDate(lastMonthEnd)}`))),
      h("div.today-runway", segEl, h("div", !S.entries().some((e) => e.accountId) ? [h("b.num", "No activity yet"), h("small.muted", "Runway appears after your first month of transactions")] : rw === Infinity ? [h("b.num", "Cash positive"), h("small.muted", `${money(b.net, { dp: 0, sign: true })} a month on average`)] : [h("b.num", `${rw.toFixed(1)} mo`), h("small.muted", "runway at current burn")])));
    const sparkHost = h("div.today-spark");
    sparkHost.append(MB.ui.spark(cashSeries(range === "30D" ? 30 : range === "90D" ? 90 : 365)));
    card.append(top, sparkHost);
    requestAnimationFrame(() => MB.ui.odometer(amount, cash));
    return card;
  }

  function needsYou() {
    const items = [];
    const inbox = S.inbox();
    const txns = inbox.filter((i) => i.type === "txn").length, cleanup = inbox.filter((i) => i.type === "task").length;
    if (txns) items.push({ tone: "var(--m-purple)", icon: "inbox", title: `${txns} transaction${txns === 1 ? "" : "s"} to review`, sub: `${inbox.filter((i) => i.type === "txn" && (i.entry.suggestion || i.entry.method === "rule")).length} have a suggested category`, go: "inbox" });
    if (cleanup) { const t = inbox.find((i) => i.type === "task").task; items.push({ tone: "var(--m-orange)", icon: S.taskMeta(t.kind).icon, title: `${cleanup} cleanup task${cleanup === 1 ? "" : "s"}`, sub: t.text, go: "inbox" }); }
    const q = S.entries().flatMap((e) => (e.comments || []).filter((c) => c.role === "accountant" && !c.answered).map((c) => ({ e, c })));
    if (q.length) items.push({ tone: "var(--m-teal)", icon: "users", title: `${q[0].c.who} asked a question`, sub: q[0].c.text, go: "transactions", params: { open: q[0].e.id } });
    const next = MB.app.nextCloseMonth();
    const hasActivity = S.entries().some((e) => e.accountId);
    if (hasActivity && U.endOfMonth(next) < U.today() && !S.isReadOnly()) {
      const blockers = S.canClose(next);
      items.push({ tone: "var(--m-hot-pink)", icon: "lock", title: `Close ${U.monthLabel(next, true).split(" ")[0]}`, sub: blockers.length ? `Waiting on ${blockers.join(", ")}` : "Every check passes. Ready to lock.", go: "close" });
    }
    const overdue = S.invoices().filter((i) => i.status === "overdue");
    if (overdue.length) items.push({ tone: "var(--m-tan)", icon: "invoice", title: `${overdue.length} overdue invoice${overdue.length === 1 ? "" : "s"}`, sub: `${money(U.sum(overdue, (i) => L.invoiceOpen(i)), { dp: 0 })} from ${S.customers().find((c) => c.id === overdue[0].customerId)?.name}`, go: "invoices" });
    const wrap = h("div.today-needs", { style: { "--i": 3 } }, h("h2", "Needs you"));
    if (!items.length) wrap.append(h("div.card.glass", MB.ui.empty({ title: "Nothing needs you", text: "Everything is reviewed and up to date.", orb: false })));
    for (const it of items.slice(0, 4)) {
      const b = h("button.today-task.glass", { type: "button", style: { "--c": it.tone }, onclick: () => MB.app.go(it.go, it.params || {}) });
      b.innerHTML = `<span class="today-ico">${icon(it.icon)}</span><span class="today-task-text"><b>${esc(it.title)}</b><small>${esc(it.sub)}</small></span>${icon("arrow", "today-go")}`;
      wrap.append(b);
    }
    return wrap;
  }

  function trio() {
    const cur = U.monthKey(U.today());
    const months = [...Array(6)].map((_, i) => U.addMonths(cur, i - 5));
    const p = months.map((k) => L.pnl(`${k}-01`, U.endOfMonth(k)));
    const last = p.at(-1), prev = p.at(-2);
    const metric = (label, val, prevVal, series, color, goodUp = true) => {
      const d = val - prevVal;
      const good = goodUp ? d >= 0 : d <= 0;
      return h("article.card.glass.today-metric", { style: { "--c": color } },
        h("h3", `${label} · ${U.monthLabel(cur, true).split(" ")[0]} so far`), h("div.today-val.num", money(val, { dp: 0 })),
        h("div.small", h("span", { class: `delta ${good ? "pos" : "neg"}` }, `${d >= 0 ? "+" : "−"}${money(Math.abs(d), { dp: 0 }).slice(1)}`), h("span.faint", ` vs all of ${U.monthLabel(U.addMonths(cur, -1), true).split(" ")[0]}`)),
        MB.ui.miniBars(series, color));
    };
    return h("div.today-trio", { style: { "--i": 4 } },
      metric("Money in", last.totalIncome, prev.totalIncome, p.map((x) => x.totalIncome), "var(--m-teal)"),
      metric("Money out", last.totalExpenses + last.totalCogs, prev.totalExpenses + prev.totalCogs, p.map((x) => x.totalExpenses + x.totalCogs), "var(--m-purple)", false),
      metric("Profit", last.net, prev.net, p.map((x) => x.net), "var(--m-orange)"));
  }

  function insights() {
    const out = [];
    for (const a of MB.ai.anomalies().slice(0, 2)) out.push({ c: "var(--ai)", title: a.kind === "price" ? `${a.payee} costs changed` : `New: ${a.payee}`, text: a.text, action: ["See the charges", () => MB.app.go("transactions", { ids: a.entryIds, label: a.payee })] });
    const cur = U.addMonths(U.monthKey(U.today()), -1), prev = U.addMonths(cur, -1);
    const mv = L.movers(`${cur}-01`, U.endOfMonth(cur), `${prev}-01`, U.endOfMonth(prev), 1)[0];
    if (mv) out.push({ c: "var(--m-teal)", title: `${mv.ledger.name} ${mv.delta > 0 ? "rose" : "fell"} in ${U.monthLabel(cur, true).split(" ")[0]}`, text: `${money(mv.prev, { dp: 0 })} → ${money(mv.cur, { dp: 0 })}, the biggest change of any category.`, action: ["Open profit and loss", () => MB.app.go("reports-pnl")] });
    if (!out.length) return null;
    const wrap = h("div.today-insights", { style: { "--i": 5 } });
    for (const i of out.slice(0, 3)) {
      const card = h("article.card.glass.today-insight", { style: { "--c": i.c } });
      card.innerHTML = `<span class="today-glyph">${icon("sparkle")}</span>`;
      const body = h("div", h("h3", i.title), h("p", i.text), h("button.link", { type: "button", onclick: i.action[1] }, i.action[0]));
      card.append(body);
      wrap.append(card);
    }
    return wrap;
  }

  function lower() {
    const wrap = h("div.today-lower", { style: { "--i": 6 } });
    // Cash by account
    const acc = h("article.card.data");
    acc.append(h("div.card-head", h("h3", "Accounts"), h("span.spacer"), h("button.link.small", { type: "button", onclick: () => MB.app.go("accounts") }, "All accounts")));
    for (const a of S.accounts().filter((x) => !x.archived)) {
      const bal = L.accountBalance(a.id, U.today());
      const owed = a.kind === "creditCard" || a.kind === "loan";
      const row = h("div.list-row", MB.ui.monoAvatar(a.name), h("div.grow", h("b", a.name), h("small", `${a.institution} ••${a.mask} · ${a.source === "mercury" ? "Mercury sync" : "CSV uploads"}`)), h("div.right", h("b.num", money(bal)), h("small.faint", owed ? "owed" : "available")));
      acc.append(row);
    }
    if (!S.accounts().length) acc.append(MB.ui.empty({ title: "No accounts yet", text: "Add the bank and card accounts this business uses.", action: MB.ui.btn("Add an account", { kind: "primary", onClick: () => MB.app.go("accounts", { new: true }) }), orb: false }));
    // Receivables
    const ar = h("article.card.data");
    const open = S.invoices().filter((i) => ["sent", "overdue", "partial"].includes(i.status));
    const aging = L.arAging();
    ar.append(h("div.card-head", h("h3", "Customers owe you"), h("span.spacer"), h("button.link.small", { type: "button", onclick: () => MB.app.go("invoices") }, "Invoices")));
    ar.append(h("div.today-val.num", money(U.sum(open, (i) => L.invoiceOpen(i)), { dp: 0 })), h("p.small.muted", `${open.length} open invoice${open.length === 1 ? "" : "s"} · ${aging["1-30"].length + aging["31-60"].length + aging["61-90"].length + aging["90+"].length} overdue`));
    const buckets = h("div.today-aging");
    for (const [k, list] of Object.entries(aging)) buckets.append(h("div", h("i", { style: { "--w": `${Math.min(100, (U.sum(list, (x) => x.open) / Math.max(1, U.sum(open, (i) => L.invoiceOpen(i)))) * 100)}%` } }), h("small", k === "current" ? "Not due" : `${k} days`), h("b.num.small", money(U.sum(list, (x) => x.open), { dp: 0 }))));
    ar.append(buckets);
    // Taxes + sync
    const side = h("article.card.data");
    const c = S.company();
    const dates = ["2026-04-15", "2026-06-15", "2026-09-15", "2027-01-15"];
    const nextTax = dates.find((d) => d >= U.today());
    side.append(h("div.card-head", h("h3", "Estimated tax dates"), h("span.spacer"), h("button.link.small", { type: "button", onclick: () => MB.app.go("taxes-dates") }, "Details")));
    side.append(h("div.today-val.num", U.fmtDate(nextTax, { year: true })), h("p.small.muted", c.taxClass === "s_corp_1120s" || c.taxClass === "partnership_1065" ? "The business itself usually doesn't pay estimated income tax; its owners do." : "Next IRS estimated tax due date."), h("p.xs.faint", "These are IRS due dates only. Maslow Books doesn't calculate tax."));
    const m = S.d().mercury;
    side.append(h("hr", { style: { border: 0, borderTop: "1px solid var(--line)", margin: "14px 0" } }));
    side.append(h("div.row", h("span", { class: `status`, style: { "--c": m.connected ? (m.schedulerOn ? "var(--pos)" : "var(--warn)") : "var(--text-3)" } }, m.connected ? (m.schedulerOn ? "Daily Mercury sync on" : "Mercury connected · daily sync off") : "Mercury not connected"), h("span.spacer"),
      h("button.link.small", { type: "button", onclick: () => MB.app.go("settings-mercury") }, m.connected ? "Sync settings" : "Connect")));
    if (m.connected) side.append(h("p.xs.faint", { style: { marginTop: "6px" } }, `Last synced ${MB.app.timeAgo(m.lastSync)}${m.newSinceLast ? ` · ${m.newSinceLast} new` : ""}`));
    wrap.append(acc, ar, side);
    return wrap;
  }

  MB.screen("today", {
    title: "Today",
    icon: "today",
    render(view) {
      const [h1, p] = headline();
      view.append(h("div.page-head.enter", h("div", h("h1", { style: { "--i": 0 } }, h1), h("p", { style: { "--i": 1 } }, p))));
      const grid = h("div.today-grid.enter");
      const gs = gettingStarted();
      if (gs) grid.append(gs);
      grid.append(hero(), needsYou(), trio());
      const ins = insights();
      if (ins) grid.append(ins);
      grid.append(lower());
      view.append(grid);
    },
  });
})();
