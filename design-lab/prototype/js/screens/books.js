/* Maslow Books prototype — Books screens: reports (P&L, balance sheet, cash flow, general ledger, trial balance,
   prior-period corrections, by tag), journal entries (incl. recurring + correcting entries) and the chart of accounts.
   Every figure comes from MB.ledger / MB.store. Every amount drills to the entries behind it, and the drawer's total
   is computed from those entries, so a mismatch is visible, never hidden. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { h, icon, money } = U;
  const S = () => MB.store;
  const LG = () => MB.ledger;
  const go = (r, p) => MB.app.go(r, p);

  /* ------------------------------------------------ Screen-local state */
  const st = {
    pnl: { cols: "total", compare: "none", open: {} },
    bs: { asOf: null, compare: true, open: {} },
    cf: { view: "direct", open: {} },
    gl: { ledgerId: null, q: "", open: {} },
    tb: { asOf: null },
    tags: { group: "all", open: {} },
    jr: { tab: "entries", kind: "all", q: "" },
    coa: { q: "", type: "all", archived: false },
  };
  // The orchestrated entrance plays when you arrive, not on every store refresh.
  let lastShown = null;
  U.on("route", (r) => { lastShown = r; });
  U.on("company", () => { st.gl.ledgerId = null; st.gl.q = ""; st.gl.open = {}; st.bs.asOf = null; st.tb.asOf = null; st.tags.group = "all"; st.jr.q = ""; st.coa.q = ""; });
  const enterCls = (id) => (lastShown !== id ? ".enter" : "");

  /* ------------------------------------------------------- Small helpers */
  const period = () => MB.app.period;
  const fmtY = (d) => U.fmtDate(d, { year: true });
  const rangeLabel = (a, b) => `${U.fmtDate(a, { year: a.slice(0, 4) !== b.slice(0, 4) })} – ${fmtY(b)}`;
  const m0 = (c) => money(c, { dp: 0 });
  const shiftYear = (d, n) => { let s = `${Number(d.slice(0, 4)) + n}${d.slice(4)}`; if (s.endsWith("-02-29")) s = s.replace("-02-29", "-02-28"); return s; };
  const prevRange = (from, to) => { const days = U.daysBetween(from, to); const pt = U.addDays(from, -1); return { from: U.addDays(pt, -days), to: pt }; };
  const booksStart = () => S().company()?.booksStart || "2026-01-01";
  const readOnly = () => S().isReadOnly();
  const RO_TEXT = "The Mercury mirror is read-only. Switch to your books to make changes.";
  const lname = (id) => S().ledger(id)?.name || "Unknown category";
  const isPL = (l) => l && (l.type === "income" || l.type === "expense");
  const plSign = (l) => (l.type === "income" ? -1 : 1);
  const TYPE_LABEL = { asset: "Assets", liability: "Liabilities", equity: "Equity", income: "Income", expense: "Expenses" };
  const TYPE_ONE = { asset: "Asset", liability: "Liability", equity: "Equity", income: "Income", expense: "Expense" };
  const TYPE_ORDER = ["asset", "liability", "equity", "income", "expense"];
  const byCode = (a, b) => String(a.code).localeCompare(String(b.code));
  const lockSvg = () => h("span.rpt-lock", { title: "Closed period: locked", html: icon("lock") });
  const entryLabel = (e) => (e.accountId ? e.payee || e.desc : `#${e.number || "—"} ${e.memo || e.desc || "Journal entry"}`);
  const debitTotal = (e) => U.sum(e.lines.filter((l) => l.amount > 0), (l) => l.amount);
  const firstOpenDay = () => { const c = S().company()?.closedThrough; return c ? U.addDays(c, 1) : booksStart(); };

  function openEntry(e) {
    if (!e) return;
    if (e.accountId) go("transactions", { open: e.id });
    else go("journal", { open: e.id });
  }

  /* ---------------------------------------------------------------- CSV */
  const csvCell = (v) => { const s = String(v ?? ""); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csvMoney = (c) => (c == null ? "" : (c / 100).toFixed(2));
  const toCsv = (rows) => `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const a = h("a", { href: url, download: name, hidden: true });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    const ta = h("textarea", { style: { position: "fixed", left: "-9999px", opacity: 0 }, "aria-hidden": "true" });
    ta.value = text; document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
  /** [Copy CSV] [Export CSV] for a report. getCsv() -> {name, rows:[[...]]} */
  function csvButtons(getCsv) {
    const exp = MB.ui.btn("Export CSV", { icon: "download", onClick: () => {
      const { name, rows } = getCsv();
      download(name, toCsv(rows));
      MB.ui.toast(`Saved ${name}. It was made on this computer; nothing was uploaded.`);
    } });
    const cp = MB.ui.btn("Copy CSV", { icon: "copy", kind: "ghost", onClick: async () => {
      const { rows } = getCsv();
      const text = toCsv(rows);
      if (await copyText(text)) { MB.ui.toast(`Copied ${rows.length - 1} rows. Paste them into a spreadsheet.`); return; }
      const ta = h("textarea.textarea.rpt-copy-area", { readonly: true, "aria-label": "CSV text" }); ta.value = text;
      MB.ui.dialog({ title: "Copy the CSV", wide: true, body: h("div.stack", h("p.muted", "Your browser blocked the clipboard. Select the text below and copy it."), ta),
        foot: (api) => [MB.ui.btn("Done", { kind: "primary", onClick: () => api.close() })] });
      setTimeout(() => ta.select(), 60);
    } });
    return [cp, exp];
  }

  /* ------------------------------------------------- Drill-down drawer */
  /** Lines in a ledger set, amounts in the report's direction. mult(ledger) -> ±1 */
  function gather(ids, { from, to } = {}, mult = () => 1, filter) {
    const set = ids instanceof Set ? ids : new Set(ids);
    const out = [];
    for (const [ln, e] of LG().lines({ from, to })) {
      if (!set.has(ln.ledgerId)) continue;
      if (filter && !filter(e, ln)) continue;
      const l = S().ledger(ln.ledgerId);
      out.push({ e, amount: ln.amount * mult(l), ledgerId: ln.ledgerId });
    }
    return out;
  }
  /** Cash-moving lines, as cashFlowX counts them (money into cash is +). Opening balances are starting cash, not flow. */
  function gatherCash(ids, from, to) {
    const cash = new Set(LG().cashAccounts().map((a) => a.ledgerId));
    const set = ids instanceof Set ? ids : new Set(ids);
    const out = [];
    for (const e of S().entries()) {
      if (e.pending || e.kind === "opening" || e.date < from || e.date > to) continue;
      if (!e.lines.some((ln) => cash.has(ln.ledgerId))) continue;
      for (const ln of e.lines) if (!cash.has(ln.ledgerId) && set.has(ln.ledgerId)) out.push({ e, amount: -ln.amount, ledgerId: ln.ledgerId });
    }
    return out;
  }

  const DRILL_LIMIT = 250;
  /** Open the drawer. items: [{e, amount, ledgerId}]. total: the clicked cell, to prove the lines add up. */
  function drill({ title, sub, items, total, note }) {
    const by = new Map();
    for (const it of items) {
      let r = by.get(it.e.id);
      if (!r) by.set(it.e.id, (r = { e: it.e, amount: 0, ledgers: new Set() }));
      r.amount += it.amount; r.ledgers.add(it.ledgerId);
    }
    const rows = [...by.values()].sort((a, b) => a.e.date.localeCompare(b.e.date) || (a.e.number || 0) - (b.e.number || 0));
    let run = 0;
    rows.forEach((r) => { run += r.amount; r.run = run; });
    const sum = run;
    const ok = total == null || sum === total;
    const shown = rows.slice(-DRILL_LIMIT).reverse();
    const earlier = rows.slice(0, Math.max(0, rows.length - DRILL_LIMIT));
    let sheet;
    const body = h("div.stack");
    const summary = h("div.rpt-drill-sum",
      h("div", h("small.muted", "Report amount"), h("b.num", total == null ? money(sum) : money(total))),
      h("div", h("small.muted", "Entries"), h("b.num", String(rows.length))),
      h("div", h("small.muted", "Lines add up to"), h("b.num", { "data-drill-total": String(sum) }, money(sum))),
      ok ? h("span.chip.ok", { html: `${icon("check")} Matches the report` }) : h("span.chip.err", "Doesn't match"));
    body.append(summary);
    if (!ok) body.append(MB.ui.callout("err", `The lines end at ${money(sum)}, not ${money(total)}.`, "This is shown so a mismatch is never hidden. Check the entries below."));
    if (note) body.append(h("p.small.muted", note));
    if (!rows.length) body.append(MB.ui.empty({ title: "No entries here", text: "Nothing posted to this line in this range.", orb: false }));
    else {
      const t = h("table.t.rpt-drill-t");
      t.innerHTML = "<thead><tr><th>Date</th><th>Payee or memo</th><th>Category</th><th class=\"num\">Amount</th><th class=\"num\">Running total</th></tr></thead>";
      const tb = h("tbody");
      for (const r of shown) {
        const e = r.e;
        const acct = e.accountId ? S().account(e.accountId) : null;
        const tr = h("tr.clickable", { tabindex: "0", onclick: () => { sheet.close(); openEntry(e); }, onkeydown: (ev) => { if (ev.key === "Enter") { sheet.close(); openEntry(e); } } },
          h("td", h("span.rpt-date", U.fmtDate(e.date)), S().isLocked(e.date) ? lockSvg() : null),
          h("td.rpt-drill-who", h("b", entryLabel(e)), h("small.faint", acct ? `${acct.name}${acct.mask ? ` ••${acct.mask}` : ""}` : e.kind === "correction" ? "Prior-period correction" : e.kind === "opening" ? "Opening balance" : "Journal entry")),
          h("td.ellipsis", [...r.ledgers].map(lname).join(", ")),
          h(`td.num${r.amount < 0 ? ".neg" : ""}`, money(r.amount)),
          h("td.num.faint", money(r.run)));
        tb.append(tr);
      }
      if (earlier.length) tb.append(h("tr.rpt-drill-earlier", h("td", { colspan: "3" }, `${earlier.length} earlier entries`, h("small.faint", " · open the general ledger to see every line")), h("td.num", money(U.sum(earlier, (r) => r.amount))), h("td.num.faint", money(earlier.at(-1).run))));
      t.append(tb);
      t.append(h("tfoot", h("tr.total", h("td", { colspan: "3" }, "Total"), h("td.num", money(sum)), h("td"))));
      body.append(h("div.table-wrap.rpt-drill-wrap", t));
      body.append(h("p.xs.faint", "Click a row to open the entry. Bank entries open in Transactions; journal entries open here in Books."));
    }
    sheet = MB.ui.sheet({ title, sub, wide: true, body, foot: (api) => [MB.ui.btn("Close", { onClick: () => api.close() })] });
    return sheet;
  }

  /* ------------------------------------------------ Statement renderer */
  /*
    model = { cols:[{label, sub}], blocks:[block], firstCol }
    block = {kind:"section", id, label, cells, rows, note} | {kind:"total", label, cells, strong, extra} | {kind:"row", ...row} | {kind:"gap"}
    row   = {label, code, cells, tone:"uncat"|"flag"|"computed", extra:Node, note}
    cell  = {v:cents|null, drill:fn, signed, tone:"good"|"bad", fmt:"pct", text}
  */
  function fmtCell(c) {
    if (!c || c.v == null) return { txt: c?.text || "", cls: "" };
    if (c.fmt === "pct") return { txt: `${c.v > 0 ? "+" : c.v < 0 ? "−" : ""}${Math.abs(c.v * 100).toFixed(Math.abs(c.v) < 0.1 ? 1 : 0)}%`, cls: c.tone === "good" ? ".pos" : c.tone === "bad" ? ".neg" : "" };
    const txt = c.v === 0 ? "—" : money(c.v, { sign: !!c.signed });
    const cls = c.tone === "good" ? ".pos" : c.tone === "bad" ? ".neg" : c.v < 0 ? ".neg" : c.v === 0 ? ".faint" : "";
    return { txt, cls };
  }
  function cellEl(c, label, col) {
    const { txt, cls } = fmtCell(c);
    if (c && c.drill && c.v) {
      const b = h(`button.rpt-amt.num${cls}`, { type: "button", "data-drill": "", "data-amount": String(c.v), title: "Show the entries behind this amount", "aria-label": `${label}, ${col}: ${txt}. Show entries`, onclick: c.drill }, txt);
      return h("div.rpt-c.num", { role: "cell" }, b);
    }
    return h(`div.rpt-c.num${cls}`, { role: "cell" }, txt);
  }
  function labelEl(r) {
    return h(`div.rpt-c.rpt-label${r.note || r.extra ? ".can-wrap" : ""}`, { role: "rowheader" },
      r.code ? h("span.rpt-code", r.code) : null,
      h("span.rpt-name", r.label),
      r.note ? h("small.rpt-note", r.note) : null,
      r.extra || null);
  }
  function rowEl(r, cols) {
    const el = h(`div.rpt-row${r.tone ? `.is-${r.tone}` : ""}`, { role: "row", "data-label": r.label });
    el.append(labelEl(r), ...r.cells.map((c, i) => cellEl(c, r.label, cols[i]?.label || "")));
    return el;
  }
  function renderStatement(model, open = {}, { lw = 250, cw = 124 } = {}) {
    const cols = model.cols;
    const grid = h(`div.rpt-grid${cols.length > 3 ? ".is-wide" : ""}`, { role: "table", "aria-label": model.label || "Report", style: `--cols:${cols.length};--lw:${lw}px;--cw:${cw}px` });
    const head = h("div.rpt-row.rpt-head", { role: "row" }, h("div.rpt-c.rpt-label", { role: "columnheader" }, model.firstCol || "Category"),
      ...cols.map((c) => h("div.rpt-c.num", { role: "columnheader" }, h("span", c.label), c.sub ? h("small", c.sub) : null)));
    grid.append(head);
    for (const b of model.blocks) {
      if (b.kind === "gap") { grid.append(h("div.rpt-gap", { "aria-hidden": "true" })); continue; }
      if (b.kind === "row") { grid.append(rowEl(b, cols)); continue; }
      if (b.kind === "total") {
        const r = rowEl({ ...b, tone: b.strong ? "strong" : "total" }, cols);
        grid.append(r); continue;
      }
      // section
      const isOpen = open[b.id] ?? true;
      const sec = h("div.rpt-sec", { "data-open": String(isOpen), "data-id": b.id });
      const kids = h("div.rpt-kids", h("div.rpt-kids-in", ...(b.rows.length ? b.rows.map((r) => rowEl(r, cols)) : [h("div.rpt-row.is-empty", { role: "row" }, h("div.rpt-c.rpt-label.faint", { role: "cell" }, b.emptyText || "Nothing here in this range"))])));
      kids.inert = !isOpen;
      const tog = h("button.rpt-toggle", { type: "button", "aria-expanded": String(isOpen), onclick: () => setOpen(sec, !(sec.dataset.open === "true"), open) });
      tog.innerHTML = `${icon("chev")}<span>${U.esc(b.label)}</span>${b.rows.length ? `<small>${b.rows.length}</small>` : ""}`;
      const headRow = h("div.rpt-row.rpt-sec-head", { role: "row", "data-label": b.label }, h("div.rpt-c.rpt-label", { role: "rowheader" }, tog, b.extra || null), ...b.cells.map((c, i) => cellEl(c, b.label, cols[i]?.label || "")));
      sec.append(headRow, kids);
      grid.append(sec);
    }
    return h("div.rpt-scroll", { tabindex: "0", "aria-label": "Scrollable report" }, grid);
  }
  function setOpen(sec, val, open) {
    sec.dataset.open = String(val);
    open[sec.dataset.id] = val;
    sec.querySelector(".rpt-toggle").setAttribute("aria-expanded", String(val));
    sec.querySelector(".rpt-kids").inert = !val;
  }
  function expandButtons(host, open) {
    const all = (v) => host.querySelectorAll(".rpt-sec").forEach((s) => setOpen(s, v, open));
    return [MB.ui.btn("Expand all", { sm: true, kind: "ghost", onClick: () => all(true) }), MB.ui.btn("Collapse all", { sm: true, kind: "ghost", onClick: () => all(false) })];
  }
  function cellCsv(c) {
    if (c && "csv" in c) return c.csv;
    if (!c || c.v == null) return c?.text && c.text !== "—" ? c.text : "";
    if (c.fmt === "pct") return `${(c.v * 100).toFixed(1)}%`;
    return csvMoney(c.v);
  }
  function modelCsv(model) {
    const rows = [[model.firstCol || "Account", ...model.cols.map((c) => c.label)]];
    const push = (label, cells, depth = 0) => rows.push([`${"  ".repeat(depth)}${label}`, ...cells.map(cellCsv)]);
    for (const b of model.blocks) {
      if (b.kind === "gap") continue;
      if (b.kind === "section") { push(b.label, b.cells); b.rows.forEach((r) => push(r.code ? `${r.code} ${r.label}` : r.label, r.cells, 1)); }
      else push(b.code ? `${b.code} ${b.label}` : b.label, b.cells);
    }
    return rows;
  }

  /* ---------------------------------------------------- Report chrome */
  const REPORTS = [
    ["reports-pnl", "P&L", "Profit and loss"], ["reports-balance", "Balance sheet", "Balance sheet"], ["reports-cashflow", "Cash flow", "Cash flow"],
    ["reports-gl", "General ledger", "General ledger"], ["reports-tb", "Trial balance", "Trial balance"],
    ["reports-corrections", "Corrections", "Prior-period corrections"], ["reports-tags", "By tag", "Profit and loss by tag"],
  ];
  /** Page head + report switcher. Returns the .page element to fill. */
  function reportShell(view, id, { lede, csv, meta }) {
    const title = REPORTS.find((r) => r[0] === id)[2];
    view.append(h("div.page-head", h("div", h("h1", title), lede ? h("p.rpt-lede", lede) : null), h("div.actions", csv ? csvButtons(csv) : null)));
    const page = h(`div.page.rpt-page${enterCls(id)}`);
    const sw = MB.ui.seg(REPORTS.map(([v, l]) => ({ value: v, label: l })), id, (v) => go(v), { ariaLabel: "Choose a report" });
    page.append(h("div.rpt-bar", { style: "--i:0" }, h("div.rpt-switch", sw), meta ? h("span.rpt-meta", meta) : null));
    view.append(page);
    return page;
  }
  const basisMeta = (from, to) => `${rangeLabel(from, to)} · Cash basis`;
  function noActivity(page, text) {
    page.append(h("div.card.data", { style: "--i:1" }, MB.ui.empty({ title: "Nothing in this period yet", text, action: h("div.row.wrap", { style: { justifyContent: "center" } },
      MB.ui.btn("Show year to date", { onClick: () => MB.app.setPreset("ytd") }), MB.ui.btn("Show all time", { kind: "ghost", onClick: () => MB.app.setPreset("all") })) })));
  }

  /* ============================================================ P&L */
  function plColumns(from, to, mode) {
    if (mode === "total") return [{ label: "Total", sub: rangeLabel(from, to), from, to, total: true }];
    const months = LG().monthsBetween(from, to);
    const multi = from.slice(0, 4) !== to.slice(0, 4);
    const clip = (a, b) => ({ from: a < from ? from : a, to: b > to ? to : b });
    const subFor = (r, a, b) => (r.from !== a || r.to !== b ? `${U.fmtDate(r.from)} – ${U.fmtDate(r.to)}` : "");
    let cols;
    if (mode === "monthly") cols = months.map((k) => { const a = `${k}-01`, b = U.endOfMonth(k), r = clip(a, b); return { label: `${U.monthLabel(k)}${multi ? ` ${k.slice(0, 4)}` : ""}`, sub: subFor(r, a, b), ...r }; });
    else {
      const qs = [];
      for (const k of months) {
        const y = k.slice(0, 4), q = Math.floor((Number(k.slice(5)) - 1) / 3) + 1, key = `${y}Q${q}`;
        if (!qs.length || qs.at(-1).key !== key) qs.push({ key, label: `Q${q} ${y}`, a: `${k}-01`, b: U.endOfMonth(k), firstM: k });
        else qs.at(-1).b = U.endOfMonth(k);
      }
      cols = qs.map((q) => { const qa = `${q.key.slice(0, 4)}-${String((Number(q.key.slice(5)) - 1) * 3 + 1).padStart(2, "0")}-01`; const qb = U.endOfMonth(U.addMonths(qa.slice(0, 7), 2)); const r = clip(qa, qb); return { label: q.label, sub: subFor(r, qa, qb), ...r }; });
    }
    cols.push({ label: "Total", sub: rangeLabel(from, to), from, to, total: true });
    return cols;
  }
  function compareRange(from, to, mode) {
    if (mode === "prev") return { ...prevRange(from, to), label: "Previous period" };
    if (mode === "lastyear") return { from: shiftYear(from, -1), to: shiftYear(to, -1), label: "Same period last year" };
    return null;
  }
  const deltaTone = (d, goodWhenUp) => (!d ? null : (d > 0) === goodWhenUp ? "good" : "bad");
  function deltaCells(cur, prev, goodWhenUp) {
    const d = cur - prev;
    return [{ v: d, signed: true, tone: deltaTone(d, goodWhenUp) }, prev ? { v: d / Math.abs(prev), fmt: "pct", tone: deltaTone(d, goodWhenUp) } : { v: null, text: "—" }];
  }

  /** Build the P&L statement model for the current settings. */
  function pnlModel(from, to) {
    const cols = plColumns(from, to, st.pnl.cols);
    const cmp = compareRange(from, to, st.pnl.compare);
    const rangeCols = [...cols];
    if (cmp) {
      rangeCols.push({ label: cmp.label, sub: rangeLabel(cmp.from, cmp.to), from: cmp.from, to: cmp.to, cmp: true });
    }
    const sums = rangeCols.map((c) => LG().sumsByLedger({ from: c.from, to: c.to }));
    const tIdx = cols.length - 1, cIdx = cmp ? cols.length : -1;
    const allCols = cmp ? [...rangeCols, { label: "$ change", delta: true }, { label: "% change", pct: true }] : rangeCols;
    const L = S().ledgers().filter(isPL);
    const v = (l, i) => (sums[i].get(l.id) || 0) * plSign(l);
    const keep = (l) => sums.some((s) => (s.get(l.id) || 0) !== 0);
    const ttl = (c) => `${c.label} · ${rangeLabel(c.from, c.to)}`;
    const drillSet = (ids, mult, title) => (i) => () => { const c = rangeCols[i]; drill({ title, sub: ttl(c), items: gather(ids, c, mult), total: valueOfSet(ids, mult, i) }); };
    // Value of a ledger set in a column, in the set's direction.
    const valueOfSet = (ids, mult, i) => U.sum([...ids], (id) => { const l = S().ledger(id); return (sums[i].get(id) || 0) * mult(l); });
    const cellsFor = (ids, mult, title, goodWhenUp) => {
      const cs = rangeCols.map((c, i) => ({ v: valueOfSet(ids, mult, i), drill: drillSet(ids, mult, title)(i) }));
      if (cmp) cs.push(...deltaCells(cs[tIdx].v, cs[cIdx].v, goodWhenUp));
      return cs;
    };
    const rowFor = (l) => {
      const goodUp = l.type === "income";
      const ids = [l.id];
      const r = { label: l.name, code: l.code, cells: cellsFor(ids, plSign, l.name, goodUp) };
      if (l.subtype === "uncategorized") {
        r.tone = "uncat";
        r.extra = h("button.link.rpt-inline-link", { type: "button", onclick: () => go("inbox") }, "Review in Inbox");
      }
      return r;
    };
    const inc = L.filter((l) => l.type === "income" && keep(l)).sort(byCode);
    const cogs = L.filter((l) => l.type === "expense" && l.subtype === "cogs" && keep(l)).sort(byCode);
    const exp = L.filter((l) => l.type === "expense" && l.subtype !== "cogs" && keep(l)).sort(byCode);
    // Uncategorized goes last in its section so it stands out.
    const uncatLast = (a, b) => (a.subtype === "uncategorized") - (b.subtype === "uncategorized");
    inc.sort(uncatLast); exp.sort(uncatLast);
    const neg = () => -1;
    const allInc = L.filter((l) => l.type === "income").map((l) => l.id);
    const allCogs = L.filter((l) => l.type === "expense" && l.subtype === "cogs").map((l) => l.id);
    const allExp = L.filter((l) => l.type === "expense" && l.subtype !== "cogs").map((l) => l.id);
    const blocks = [
      { kind: "section", id: "inc", label: "Income", rows: inc.map(rowFor), cells: cellsFor(allInc, plSign, "Income", true), emptyText: "No income in this range" },
      { kind: "section", id: "cogs", label: "Cost of goods sold", rows: cogs.map(rowFor), cells: cellsFor(allCogs, plSign, "Cost of goods sold", false), emptyText: "No cost of goods sold in this range" },
      { kind: "total", label: "Gross profit", cells: cellsFor([...allInc, ...allCogs], neg, "Gross profit", true) },
      { kind: "gap" },
      { kind: "section", id: "exp", label: "Expenses", rows: exp.map(rowFor), cells: cellsFor(allExp, plSign, "Expenses", false), emptyText: "No expenses in this range" },
      { kind: "gap" },
      { kind: "total", label: "Net income", strong: true, cells: cellsFor([...allInc, ...allCogs, ...allExp], neg, "Net income", true) },
    ];
    return { label: "Profit and loss", cols: allCols, blocks, cmp, cmpEmpty: cmp ? !sums[cIdx].size : false };
  }

  /** Which ranges "What moved" compares: the previous period, or the last full month when there are no books before. */
  function moverRanges(from, to) {
    const p = prevRange(from, to);
    if (p.to >= booksStart()) return { cur: { from, to }, prev: p, label: `Compared with ${rangeLabel(p.from, p.to)}` };
    let k = U.monthKey(to);
    if (U.endOfMonth(k) !== to) k = U.addMonths(k, -1);
    const pk = U.addMonths(k, -1);
    if (`${k}-01` < from || `${pk}-01` < booksStart()) return null;
    return { cur: { from: `${k}-01`, to: U.endOfMonth(k) }, prev: { from: `${pk}-01`, to: U.endOfMonth(pk) }, label: `${U.monthLabel(k, true).split(" ")[0]} compared with ${U.monthLabel(pk, true).split(" ")[0]}`, month: k };
  }
  function moverReason(m, r) {
    const sign = plSign(m.ledger);
    const by = (range) => { const map = new Map(); for (const [ln, e] of LG().lines(range)) if (ln.ledgerId === m.ledger.id) { const k = e.payee || e.memo || "Journal entries"; map.set(k, (map.get(k) || 0) + ln.amount * sign); } return map; };
    const a = by(r.cur), b = by(r.prev);
    const top = (map) => [...map].sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 2).map((x) => x[0]);
    if (!m.prev) return `New this time: ${top(a).join(" and ")}.`;
    if (!m.cur) return `Nothing this time. Before, it was mostly ${top(b)[0]}.`;
    const pct = Math.round((Math.abs(m.delta) / Math.abs(m.prev)) * 100);
    const dir = m.delta > 0 ? "Up" : "Down";
    let best = null;
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const d = (a.get(k) || 0) - (b.get(k) || 0);
      if (Math.sign(d) === Math.sign(m.delta) && (!best || Math.abs(d) > Math.abs(best.d))) best = { k, d };
    }
    if (!best) return `${dir} ${pct}% from ${m0(m.prev)}.`;
    const pa = a.get(best.k) || 0, pb = b.get(best.k) || 0;
    if (!pb) return `${dir} ${pct}%. New: ${best.k} (${m0(pa)}).`;
    if (!pa) return `${dir} ${pct}%. No ${best.k} this time (was ${m0(pb)}).`;
    return `${dir} ${pct}%, mostly ${best.k}: ${m0(pb)} → ${m0(pa)}.`;
  }

  function renderPnl(view) {
    const { from, to } = period();
    const cur = LG().pnl(from, to);
    const co = S().company();
    const out = cur.totalCogs + cur.totalExpenses;
    const has = cur.totalIncome || out;
    const uncatIds = S().ledgers().filter((l) => isPL(l) && l.subtype === "uncategorized").map((l) => l.id);
    const uncat = gather(uncatIds, { from, to }, plSign);
    const uncatN = new Set(uncat.map((x) => x.e.id)).size;
    let lede = has
      ? `${co.name} brought in ${m0(cur.totalIncome)} and spent ${m0(out)} from ${rangeLabel(from, to)}, ${cur.net >= 0 ? `a profit of ${m0(cur.net)}${cur.totalIncome ? ` (${Math.round((cur.net / cur.totalIncome) * 100)}% margin)` : ""}` : `a loss of ${m0(-cur.net)}`}.`
      : `No income or expenses between ${rangeLabel(from, to)}.`;
    if (uncatN) lede += ` ${uncatN} transaction${uncatN === 1 ? " is" : "s are"} still uncategorized, so these figures may move.`;
    const model = pnlModel(from, to);
    const page = reportShell(view, "reports-pnl", { lede, meta: basisMeta(from, to), csv: () => ({ name: `profit-and-loss_${from}_${to}.csv`, rows: modelCsv(model) }) });
    if (!has) { noActivity(page, "Choose a period with activity to see the story and the statement."); return; }

    // ---- Story: chart + what moved
    const months = LG().pnlByMonth(from, to);
    const multi = from.slice(0, 4) !== to.slice(0, 4);
    const chart = MB.ui.barChart({
      data: months.map((m) => ({ label: `${U.monthLabel(m.key)}${multi ? ` ’${m.key.slice(2, 4)}` : ""}`, values: [m.totalIncome, m.totalCogs + m.totalExpenses] })),
      series: [{ label: "Money in", color: "var(--chart-1)" }, { label: "Money out", color: "var(--chart-2)" }],
      line: months.map((m) => m.net), height: 240,
      onPick: (k) => { const m = months[k]; const a = `${m.key}-01` < from ? from : `${m.key}-01`, b = U.endOfMonth(m.key) > to ? to : U.endOfMonth(m.key); drill({ title: `Net income, ${U.monthLabel(m.key, true)}`, sub: rangeLabel(a, b), items: gather(S().ledgers().filter(isPL).map((l) => l.id), { from: a, to: b }, () => -1), total: m.net }); },
    });
    const chartCard = h("div.card.data.rpt-chart-card", { style: "--i:1" }, h("div.card-head", h("h3", "Money in and out by month"), h("span.spacer"), h("small.faint", "Click a month to see its entries")), chart);
    const movedCard = h("div.card.data.rpt-moved", { style: "--i:2" });
    const mr = moverRanges(from, to);
    if (!mr) movedCard.append(h("div.card-head", h("h3", "What moved")), h("p.muted.small", "There's no earlier period in these books to compare with yet."));
    else {
      const mv = LG().movers(mr.cur.from, mr.cur.to, mr.prev.from, mr.prev.to, 5);
      movedCard.append(h("div.card-head", h("h3", mr.month ? `What moved in ${U.monthLabel(mr.month, true).split(" ")[0]}` : "What moved"), h("span.spacer")), h("p.xs.faint.rpt-moved-sub", mr.label));
      if (!mv.length) movedCard.append(h("p.muted.small", "Nothing changed by category between the two periods."));
      for (const m of mv) {
        const good = m.ledger.type === "income" ? m.delta > 0 : m.delta < 0;
        movedCard.append(h("button.rpt-mover", { type: "button", onclick: () => drill({ title: m.ledger.name, sub: `${rangeLabel(mr.cur.from, mr.cur.to)} (this time)`, items: gather([m.ledger.id], mr.cur, plSign), total: m.cur }) },
          h("span.rpt-mover-top", h("b", m.ledger.name), h(`span.delta.${good ? "pos" : "neg"}`, `${m.delta > 0 ? "▲" : "▼"} ${m0(Math.abs(m.delta))}`)),
          h("small", moverReason(m, mr))));
      }
    }
    page.append(h("div.rpt-story", { style: "--i:1" }, chartCard, movedCard));

    // ---- Statement
    const card = h("div.card.data.rpt-statement", { style: "--i:2" });
    const controls = h("div.rpt-controls",
      h("div.rpt-ctl", h("span.rpt-ctl-l", "Columns"), MB.ui.seg([{ value: "total", label: "Total" }, { value: "monthly", label: "Monthly" }, { value: "quarterly", label: "Quarterly" }], st.pnl.cols, (v) => { st.pnl.cols = v; MB.app.refresh(); }, { ariaLabel: "Columns" })),
      h("div.rpt-ctl", h("span.rpt-ctl-l", "Compare"), MB.ui.seg([{ value: "none", label: "None" }, { value: "prev", label: "Previous period" }, { value: "lastyear", label: "Same period last year" }], st.pnl.compare, (v) => { st.pnl.compare = v; MB.app.refresh(); }, { ariaLabel: "Compare with" })),
      h("span.spacer"), ...expandButtons(card, st.pnl.open));
    card.append(h("div.card-head", h("h3", "Statement"), h("span.spacer"), h("small.faint", "Click any amount to see the entries behind it")), controls);
    if (model.cmp && model.cmpEmpty) card.append(h("p.small.muted.rpt-cmp-note", `There are no entries from ${rangeLabel(model.cmp.from, model.cmp.to)} in these books (they start ${fmtY(booksStart())}), so the comparison column is empty and % change shows a dash.`));
    card.append(renderStatement(model, st.pnl.open));
    page.append(card);
  }

  MB.screen("reports-pnl", { title: "Profit and loss", icon: "reports", nav: "reports-pnl", period: true, render: (v) => renderPnl(v) });

  /* ===================================================== Balance sheet */
  const periodEnd = () => { const t = period().to; return t > U.today() ? U.today() : t; };
  function asOfControl(stateObj, label = "As of") {
    const inp = h("input.input", { type: "date", value: stateObj.asOf || periodEnd(), "aria-label": label, max: "2099-12-31" });
    inp.addEventListener("change", () => { if (inp.value) { stateObj.asOf = inp.value; MB.app.refresh(); } });
    return h("div.rpt-ctl", h("span.rpt-ctl-l", label), inp,
      stateObj.asOf ? MB.ui.btn("Use period end", { sm: true, kind: "ghost", onClick: () => { stateObj.asOf = null; MB.app.refresh(); } }) : null);
  }
  function bsModel(asOf, prevEnd) {
    const dates = prevEnd ? [asOf, prevEnd] : [asOf];
    const sheets = dates.map((d) => LG().balanceSheet(d));
    const plIds = S().ledgers().filter(isPL).map((l) => l.id);
    const normal = (l) => S().normal(l);
    const yStart = (d) => `${d.slice(0, 4)}-01-01`;
    const cols = [{ label: `As of ${U.fmtDate(asOf, { year: true })}` }];
    if (prevEnd) cols.push({ label: U.fmtDate(prevEnd, { year: true }), sub: "Previous month-end" }, { label: "Change" });
    const withDelta = (cs) => (prevEnd ? [...cs, { v: cs[0].v - cs[1].v, signed: true }] : cs);
    const drillFor = (id, d) => {
      if (id === "re_prior") return () => drill({ title: "Retained earnings (prior years)", sub: `Net income before ${fmtY(yStart(d))}`, items: gather(plIds, { to: U.addDays(yStart(d), -1) }, () => -1), total: valueAt(id, d) });
      if (id === "ni_cur") return () => drill({ title: "Net income (this year)", sub: rangeLabel(yStart(d), d), items: gather(plIds, { from: yStart(d), to: d }, () => -1), total: valueAt(id, d) });
      return () => drill({ title: lname(id), sub: `Balance from books start to ${fmtY(d)}`, items: gather([id], { to: d }, normal), total: valueAt(id, d) });
    };
    const maps = sheets.map((s) => { const m = new Map(); for (const k of ["assets", "liabilities", "equity"]) s[k].forEach((r) => m.set(r.ledger.id, r.amount)); return m; });
    const valueAt = (id, d) => maps[dates.indexOf(d)].get(id) || 0;
    const sec = (key, label, type) => {
      const ids = new Set(); const meta = new Map();
      sheets.forEach((s) => s[key].forEach((r) => { ids.add(r.ledger.id); meta.set(r.ledger.id, r); }));
      if (key === "equity") { ids.add("re_prior"); ids.add("ni_cur"); }
      const ordered = [...ids].map((id) => meta.get(id)?.ledger || S().ledger(id) || { id, name: id === "re_prior" ? "Retained earnings (prior years)" : "Net income (this year)", code: "" })
        .sort((a, b) => (a.code ? 0 : 1) - (b.code ? 0 : 1) || byCode(a, b) || (a.id === "re_prior" ? -1 : 1));
      const rows = ordered.map((l) => {
        const r = { label: l.name, code: l.code, cells: withDelta(dates.map((d) => ({ v: valueAt(l.id, d), drill: drillFor(l.id, d) }))) };
        if (!l.code) { r.tone = "computed"; r.note = l.id === "re_prior" ? "Computed: net income before this year" : "Computed: net income from Jan 1 to the column end"; }
        if (l.subtype === "clearing" && r.cells[0].v) {
          r.tone = "flag";
          r.extra = h("span.row", { style: { gap: "8px" } }, MB.ui.chip("Should be $0", { kind: "err" }), h("button.link.rpt-inline-link", { type: "button", onclick: () => go("inbox") }, "Find the missing side"));
        }
        return r;
      });
      const setIds = key === "equity" ? [...S().ledgers().filter((l) => l.type === "equity").map((l) => l.id), ...plIds] : S().ledgers().filter((l) => l.type === type).map((l) => l.id);
      const mult = key === "assets" ? () => 1 : () => -1;
      const cells = withDelta(dates.map((d, i) => ({ v: sheets[i][`total${label}`], drill: () => drill({ title: `Total ${label.toLowerCase()}`, sub: `As of ${fmtY(d)}`, items: gather(setIds, { to: d }, mult), total: sheets[i][`total${label}`] }) })));
      return { kind: "section", id: key, label, rows, cells, emptyText: `No ${label.toLowerCase()} on this date` };
    };
    const allLE = [...S().ledgers().filter((l) => l.type === "liability" || l.type === "equity").map((l) => l.id), ...plIds];
    const blocks = [sec("assets", "Assets", "asset"), { kind: "gap" }, sec("liabilities", "Liabilities", "liability"), { kind: "gap" }, sec("equity", "Equity", "equity"),
      { kind: "total", label: "Total liabilities and equity", cells: withDelta(dates.map((d, i) => ({ v: sheets[i].totalLiabilities + sheets[i].totalEquity, drill: () => drill({ title: "Total liabilities and equity", sub: `As of ${fmtY(d)}`, items: gather(allLE, { to: d }, () => -1), total: sheets[i].totalLiabilities + sheets[i].totalEquity }) }))) },
      { kind: "total", strong: true, label: "Check: Assets − (Liabilities + Equity)", cells: withDelta(sheets.map((s) => ({ v: null, text: s.balanced ? "0.00 ✓" : money(s.totalAssets - s.totalLiabilities - s.totalEquity), csv: csvMoney(s.totalAssets - s.totalLiabilities - s.totalEquity) }))).map((c, i) => (i === 2 ? { v: null, text: "" } : c)) }];
    return { label: "Balance sheet", cols, blocks, sheets };
  }
  function renderBalance(view) {
    const asOf = st.bs.asOf || periodEnd();
    const prevEnd = st.bs.compare ? U.endOfMonth(U.addMonths(U.monthKey(asOf), -1)) : null;
    const model = bsModel(asOf, prevEnd);
    const bs = model.sheets[0];
    const co = S().company();
    const lede = `On ${fmtY(asOf)}, ${co.name} had ${m0(bs.totalAssets)} in assets, ${m0(bs.totalLiabilities)} in liabilities and ${m0(bs.totalEquity)} in equity.`;
    const page = reportShell(view, "reports-balance", { lede, meta: `As of ${fmtY(asOf)} · Cash basis`, csv: () => ({ name: `balance-sheet_${booksStart()}_${asOf}.csv`, rows: modelCsv(model) }) });
    const check = bs.balanced
      ? h("div.rpt-check.is-ok", { style: "--i:1" }, h("span.rpt-check-ico", { html: icon("check") }), h("div", h("b", "Assets = Liabilities + Equity"), h("span.num.muted", `${money(bs.totalAssets)} = ${money(bs.totalLiabilities)} + ${money(bs.totalEquity)}`)))
      : h("div.rpt-check.is-bad", { style: "--i:1" }, h("span.rpt-check-ico", { html: icon("alert") }), h("div", h("b", `Out of balance by ${money(bs.totalAssets - bs.totalLiabilities - bs.totalEquity)}`), h("span.muted", "Assets should equal liabilities plus equity. Check recent journal entries.")));
    const clearing = bs.assets.filter((r) => r.ledger.subtype === "clearing" && r.amount);
    const card = h("div.card.data.rpt-statement", { style: "--i:2" });
    card.append(h("div.card-head", h("h3", "Statement"), h("span.spacer"), h("small.faint", "Click any amount to see the entries behind it")),
      h("div.rpt-controls", asOfControl(st.bs), h("label.rpt-ctl", MB.ui.toggle(st.bs.compare, (v) => { st.bs.compare = v; MB.app.refresh(); }, "Compare to previous month-end"), h("span.small", "Compare to previous month-end")), h("span.spacer"), ...expandButtons(card, st.bs.open)));
    if (clearing.length) card.append(MB.ui.callout("err", `${clearing.map((r) => r.ledger.name).join(" and ")} ${clearing.length > 1 ? "aren't" : "isn't"} zero`, "Clearing categories hold money in transit between your own accounts. A balance means one side of a transfer or card payment is missing or went to the wrong category."));
    card.append(renderStatement(model, st.bs.open, { lw: 280 }));
    page.append(check, card);
  }
  MB.screen("reports-balance", { title: "Balance sheet", icon: "reports", nav: "reports-balance", period: true, render: (v) => renderBalance(v) });

  /* ========================================================= Cash flow */
  const cfSection = (l) => (!l ? "Operating" : l.type === "equity" || l.subtype === "loan" || l.subtype === "loan-parent" ? "Financing" : l.subtype === "fixed" ? "Investing" : "Operating");
  /** MB.ledger.cashFlow's direct method, except opening-balance entries count as starting cash (not as money in)
      and loan ledgers are financing. Start + net always equals end; the check row proves it. */
  function cashFlowX(from, to) {
    const cash = new Set(LG().cashAccounts().map((a) => a.ledgerId));
    const by = new Map();
    let opening = 0;
    for (const e of S().entries()) {
      if (e.pending || e.date < from || e.date > to) continue;
      if (!e.lines.some((ln) => cash.has(ln.ledgerId))) continue;
      if (e.kind === "opening") { opening += U.sum(e.lines.filter((ln) => cash.has(ln.ledgerId)), (ln) => ln.amount); continue; }
      for (const ln of e.lines) if (!cash.has(ln.ledgerId)) by.set(ln.ledgerId, (by.get(ln.ledgerId) || 0) - ln.amount);
    }
    const sections = {};
    for (const [id, amount] of by) { const l = S().ledger(id); (sections[cfSection(l)] ||= []).push({ ledger: l, amount }); }
    const net = U.sum([...by.values()]);
    const start = LG().cashOnHand(U.addDays(from, -1)) + opening;
    return { sections, net, start, end: LG().cashOnHand(to), opening };
  }
  const cfRows = (cf) => ["Operating", "Investing", "Financing"].flatMap((sec) => (cf.sections[sec] || []).filter((r) => r.amount && r.ledger).map((r) => ({ ...r, sec })));
  const startCashItems = (from, to) => [...gather(LG().cashAccounts().map((a) => a.ledgerId), { to: U.addDays(from, -1) }), ...gather(LG().cashAccounts().map((a) => a.ledgerId), { from, to }, () => 1, (e) => e.kind === "opening")];
  function cfDirectModel(from, to, cf) {
    const cashIds = LG().cashAccounts().map((a) => a.ledgerId);
    const rows = cfRows(cf);
    const one = (label) => [{ label: "Amount", sub: label }];
    const cell = (v, title, items) => ({ v, drill: () => drill({ title, sub: rangeLabel(from, to), items, total: v }) });
    const blocks = [{ kind: "row", label: "Starting cash", note: cf.opening ? "Includes the opening balances you entered when the books started" : "", cells: [{ v: cf.start, drill: () => drill({ title: "Starting cash", sub: `Cash in your bank accounts at the start of ${fmtY(from)}`, items: startCashItems(from, to), total: cf.start }) }], tone: "total" }, { kind: "gap" }];
    for (const sec of ["Operating", "Investing", "Financing"]) {
      for (const [dir, label] of [[1, "money in"], [-1, "money out"]]) {
        const rs = rows.filter((r) => r.sec === sec && Math.sign(r.amount) === dir).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
        if (!rs.length) continue;
        const ids = rs.map((r) => r.ledger.id), tot = U.sum(rs, (r) => r.amount);
        blocks.push({ kind: "section", id: `${sec}-${dir}`, label: `${sec}: ${label}`, cells: [cell(tot, `${sec}: ${label}`, gatherCash(ids, from, to))],
          rows: rs.map((r) => ({ label: r.ledger.name, code: r.ledger.code, tone: r.ledger.subtype === "uncategorized" ? "uncat" : null, cells: [cell(r.amount, r.ledger.name, gatherCash([r.ledger.id], from, to))] })) });
      }
    }
    const allIds = new Set(S().ledgers().map((l) => l.id));
    blocks.push({ kind: "gap" }, { kind: "total", label: "Net change in cash", cells: [cell(cf.net, "Net change in cash", gatherCash(allIds, from, to))] },
      { kind: "row", tone: "total", label: "Ending cash", cells: [{ v: cf.end, drill: () => drill({ title: "Ending cash", sub: `Cash in your bank accounts on ${fmtY(to)}`, items: gather(cashIds, { to }), total: cf.end }) }] },
      { kind: "total", strong: true, label: "Check: starting cash + net change − ending cash", cells: [{ v: null, text: cf.start + cf.net === cf.end ? "0.00 ✓" : money(cf.start + cf.net - cf.end), csv: csvMoney(cf.start + cf.net - cf.end) }] });
    return { label: "Cash flow by category", cols: one(rangeLabel(from, to)), blocks };
  }
  /** GAAP indirect method, computed from balance changes: Δcash = net income − Σ Δ(non-cash balance-sheet ledgers). */
  function cfIndirectModel(from, to, cf) {
    const cash = new Set(LG().cashAccounts().map((a) => a.ledgerId));
    const noOpen = (e) => e.kind !== "opening";
    const sums = new Map();
    for (const [ln, e] of LG().lines({ from, to })) if (noOpen(e)) sums.set(ln.ledgerId, (sums.get(ln.ledgerId) || 0) + ln.amount);
    const pl = LG().pnl(from, to);
    const plIds = S().ledgers().filter(isPL).map((l) => l.id);
    const groups = { op: [], inv: [], fin: [] };
    for (const l of S().ledgers()) {
      if (isPL(l) || cash.has(l.id)) continue;
      const v = -(sums.get(l.id) || 0);
      if (!v) continue;
      const g = l.type === "equity" || l.subtype === "loan" || l.subtype === "loan-parent" ? "fin" : l.subtype === "fixed" ? "inv" : "op";
      const label = l.subtype === "contra" ? `Add back ${l.name.toLowerCase()} (non-cash)` : g === "op" ? `Change in ${l.name}` : l.name;
      groups[g].push({ l, v, label });
    }
    const cell = (v, title, ids) => ({ v, drill: () => drill({ title, sub: rangeLabel(from, to), items: gather(ids, { from, to }, () => -1, noOpen), total: v }) });
    const rowOf = (x) => ({ label: x.label, code: x.l.code, cells: [cell(x.v, x.label, [x.l.id])] });
    const opIds = [...plIds, ...groups.op.map((x) => x.l.id)];
    const op = pl.net + U.sum(groups.op, (x) => x.v);
    const blocks = [
      { kind: "section", id: "i-op", label: "Operating activities", cells: [cell(op, "Net cash from operating activities", opIds)],
        rows: [{ label: "Net income", cells: [cell(pl.net, "Net income", plIds)], note: "From the profit and loss for the same dates" }, ...groups.op.sort((a, b) => (a.l.subtype === "contra" ? -1 : 0) - (b.l.subtype === "contra" ? -1 : 0) || byCode(a.l, b.l)).map(rowOf)] },
      { kind: "section", id: "i-inv", label: "Investing activities", cells: [cell(U.sum(groups.inv, (x) => x.v), "Net cash from investing activities", groups.inv.map((x) => x.l.id))], rows: groups.inv.map(rowOf), emptyText: "No equipment or other long-term assets bought or sold" },
      { kind: "section", id: "i-fin", label: "Financing activities", cells: [cell(U.sum(groups.fin, (x) => x.v), "Net cash from financing activities", groups.fin.map((x) => x.l.id))], rows: groups.fin.map(rowOf), emptyText: "No owner or loan activity" },
      { kind: "gap" },
      { kind: "total", label: "Net change in cash", cells: [cell(cf.end - cf.start, "Net change in cash", [...plIds, ...[...groups.op, ...groups.inv, ...groups.fin].map((x) => x.l.id)])] },
      { kind: "row", tone: "total", label: "Starting cash", cells: [{ v: cf.start }] },
      { kind: "row", tone: "total", label: "Ending cash", cells: [{ v: cf.end }] },
      { kind: "total", strong: true, label: "Check: activities − change in cash", cells: [(() => { const d = op + U.sum(groups.inv, (x) => x.v) + U.sum(groups.fin, (x) => x.v) - (cf.end - cf.start); return { v: null, text: d === 0 ? "0.00 ✓" : money(d), csv: csvMoney(d) }; })()] },
    ];
    return { label: "Cash flow, indirect method", cols: [{ label: "Amount", sub: rangeLabel(from, to) }], blocks };
  }
  function renderCashflow(view) {
    const { from, to } = period();
    const cf = cashFlowX(from, to);
    const rows = cfRows(cf);
    const has = rows.length || cf.start || cf.end;
    const biggestOut = rows.filter((r) => r.amount < 0 && r.ledger.subtype !== "clearing").sort((a, b) => a.amount - b.amount)[0];
    const lede = has ? `Cash went from ${m0(cf.start)} to ${m0(cf.end)} between ${rangeLabel(from, to)}, ${cf.net >= 0 ? "up" : "down"} ${m0(Math.abs(cf.net))}.${biggestOut ? ` The biggest use of cash was ${biggestOut.ledger.name} (${m0(-biggestOut.amount)}).` : ""}` : "No cash moved in this period.";
    const model = st.cf.view === "indirect" ? cfIndirectModel(from, to, cf) : cfDirectModel(from, to, cf);
    const page = reportShell(view, "reports-cashflow", { lede, meta: basisMeta(from, to), csv: () => ({ name: `cash-flow${st.cf.view === "indirect" ? "-indirect" : ""}_${from}_${to}.csv`, rows: modelCsv(model) }) });
    if (!has) { noActivity(page, "Choose a period with bank activity to see where cash came from and went."); return; }
    const months = LG().monthsBetween(from, to).map((k) => { const a = `${k}-01` < from ? from : `${k}-01`, b = U.endOfMonth(k) > to ? to : U.endOfMonth(k); const c = cashFlowX(a, b); const rs = cfRows(c); return { k, a, b, c, inn: U.sum(rs.filter((r) => r.amount > 0), (r) => r.amount), out: -U.sum(rs.filter((r) => r.amount < 0), (r) => r.amount) }; });
    const allIds = new Set(S().ledgers().map((l) => l.id));
    const chart = MB.ui.barChart({ data: months.map((m) => ({ label: U.monthLabel(m.k), values: [m.inn, m.out] })), series: [{ label: "Cash in", color: "var(--chart-1)" }, { label: "Cash out", color: "var(--chart-3)" }], line: months.map((m) => m.c.net), height: 220,
      onPick: (k) => { const m = months[k]; drill({ title: `Net change in cash, ${U.monthLabel(m.k, true)}`, sub: rangeLabel(m.a, m.b), items: gatherCash(allIds, m.a, m.b), total: m.c.net }); } });
    const accts = LG().cashAccounts();
    const acctCard = h("div.card.data.rpt-cash-accts", h("div.card-head", h("h3", "Cash by account")),
      ...accts.map((a) => { const s0 = LG().accountBalance(a.id, U.addDays(from, -1)) + U.sum(gather([a.ledgerId], { from, to }, () => 1, (e) => e.kind === "opening"), (x) => x.amount), s1 = LG().accountBalance(a.id, to); return h("div.list-row", h("div.grow", h("b", a.name), h("small", `${a.institution || ""}${a.mask ? ` ••${a.mask}` : ""}`)), h("div.right", h("b.num", money(s1)), h(`small.num.${s1 - s0 >= 0 ? "pos" : "neg"}`, money(s1 - s0, { sign: true })))); }),
      h("div.list-row", h("div.grow", h("b", "Total")), h("div.right", h("b.num", money(cf.end)), h(`small.num.${cf.net >= 0 ? "pos" : "neg"}`, money(cf.net, { sign: true })))),
      h("p.xs.faint", { style: { marginTop: "8px" } }, "Change since the start of the period."));
    page.append(h("div.rpt-story", { style: "--i:1" }, h("div.card.data.rpt-chart-card", h("div.card-head", h("h3", "Cash in and out by month"), h("span.spacer"), h("small.faint", "Transfers between your own accounts are left out")), chart), acctCard));
    const card = h("div.card.data.rpt-statement", { style: "--i:2" });
    card.append(h("div.card-head", h("h3", st.cf.view === "indirect" ? "Statement of cash flows (indirect)" : "Cash flow by category"), h("span.spacer"), h("small.faint", "Click any amount to see the entries behind it")),
      h("div.rpt-controls", h("div.rpt-ctl", h("span.rpt-ctl-l", "View"), MB.ui.seg([{ value: "direct", label: "By category (direct)" }, { value: "indirect", label: "GAAP indirect" }], st.cf.view, (v) => { st.cf.view = v; MB.app.refresh(); }, { ariaLabel: "Cash flow view" })), h("span.spacer"), ...expandButtons(card, st.cf.open)));
    if (st.cf.view === "indirect") card.append(MB.ui.callout("info", "GAAP indirect method, computed from your books", "Starts from net income and adds back what didn't move cash (depreciation), then changes in card balances, transfers in transit, equipment and owner activity. These books are cash basis, so there are no receivables or payables unless you posted them in a journal entry."));
    else card.append(h("p.small.muted.rpt-cmp-note", "Mercury's direct view: every dollar in or out of your bank accounts, grouped by the category on the other side."));
    card.append(renderStatement(model, st.cf.open, { lw: 300 }));
    page.append(card);
  }
  MB.screen("reports-cashflow", { title: "Cash flow", icon: "reports", nav: "reports-cashflow", period: true, render: (v) => renderCashflow(v) });

  /* =================================================== General ledger */
  function otherSide(e, ledgerId) {
    const others = [...new Set(e.lines.filter((l) => l.ledgerId !== ledgerId).map((l) => l.ledgerId))];
    return others.length > 2 ? `${lname(others[0])} +${others.length - 1} more` : others.map(lname).join(", ");
  }
  function glTable(gl, { showLedger = false } = {}) {
    const l = gl.ledger;
    const t = h("table.t.rpt-gl-t");
    t.innerHTML = `<thead><tr><th>Date</th><th>Entry</th><th>Payee or memo</th><th>Other side</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>`;
    const tb = h("tbody");
    tb.append(h("tr.rpt-gl-open", h("td", { colspan: "6" }, h("b", "Opening balance"), h("small.faint", ` · ${l.code} ${l.name}`)), h("td.num", h("b", money(gl.opening)))));
    for (const r of gl.rows) {
      const e = r.entry;
      const q = `${e.payee || ""} ${e.memo || ""} ${e.desc || ""} ${e.number || ""} ${otherSide(e, l.id)} ${(Math.abs(r.line.amount) / 100).toFixed(2)}`.toLowerCase();
      tb.append(h("tr.clickable", { tabindex: "0", "data-q": q, onclick: () => openEntry(e), onkeydown: (ev) => { if (ev.key === "Enter") openEntry(e); } },
        h("td", h("span.rpt-date", U.fmtDate(e.date, { year: true })), S().isLocked(e.date) ? lockSvg() : null),
        h("td.faint", e.accountId ? (S().account(e.accountId)?.name || "Bank") : `#${e.number || "—"}`),
        h("td.ellipsis", e.accountId ? e.payee || e.desc : e.memo || e.desc || "Journal entry", r.line.memo ? h("small.faint", ` · ${r.line.memo}`) : null),
        h("td.ellipsis.muted", otherSide(e, l.id)),
        h("td.num", r.debit ? money(r.debit) : ""), h("td.num", r.credit ? money(r.credit) : ""),
        h(`td.num${r.balance < 0 ? ".neg" : ""}`, money(r.balance))));
    }
    if (!gl.rows.length) tb.append(h("tr", h("td.faint", { colspan: "7" }, "No activity in this period.")));
    tb.append(h("tr.total", h("td", { colspan: "4" }, "Closing balance"), h("td.num", money(U.sum(gl.rows, (r) => r.debit))), h("td.num", money(U.sum(gl.rows, (r) => r.credit))), h("td.num", money(gl.closing))));
    t.append(tb);
    return h("div.table-wrap.rpt-gl-wrap", t);
  }
  function glCsvRows(gls, from, to) {
    const rows = [["Ledger", "Date", "Entry", "Payee or memo", "Other side", "Debit", "Credit", "Balance"]];
    for (const gl of gls) {
      const name = `${gl.ledger.code} ${gl.ledger.name}`;
      rows.push([name, from, "", "Opening balance", "", "", "", csvMoney(gl.opening)]);
      for (const r of gl.rows) rows.push([name, r.entry.date, r.entry.accountId ? S().account(r.entry.accountId)?.name || "" : `#${r.entry.number || ""}`, r.entry.accountId ? r.entry.payee || r.entry.desc : r.entry.memo || r.entry.desc, otherSide(r.entry, gl.ledger.id), r.debit ? csvMoney(r.debit) : "", r.credit ? csvMoney(r.credit) : "", csvMoney(r.balance)]);
      rows.push([name, to, "", "Closing balance", "", "", "", csvMoney(gl.closing)]);
    }
    return rows;
  }
  function applyGlFilter(host) {
    const q = st.gl.q.trim().toLowerCase();
    host.querySelectorAll("tr[data-q]").forEach((tr) => { tr.hidden = !!q && !tr.dataset.q.includes(q); });
    if (q) host.querySelectorAll(".rpt-gl-sec").forEach((s) => { const hit = s.querySelector("tr[data-q]:not([hidden])"); s.hidden = !hit; if (hit) { s.open = true; } });
    else host.querySelectorAll(".rpt-gl-sec").forEach((s) => { s.hidden = false; });
  }
  function renderGL(view, params) {
    if (params.ledgerId) { st.gl.ledgerId = params.ledgerId; delete params.ledgerId; }
    const { from, to } = period();
    const sel = st.gl.ledgerId ? S().ledger(st.gl.ledgerId) : null;
    if (st.gl.ledgerId && !sel) st.gl.ledgerId = null;
    const order = (l) => TYPE_ORDER.indexOf(l.type);
    const gls = (sel ? [sel] : S().ledgers().slice().sort((a, b) => order(a) - order(b) || byCode(a, b))).map((l) => LG().generalLedger(l.id, from, to)).filter((g) => sel || g.rows.length || g.opening);
    const nLines = U.sum(gls, (g) => g.rows.length);
    const lede = sel ? `${sel.code} ${sel.name}: ${money(gls[0].opening)} at the start, ${gls[0].rows.length} line${gls[0].rows.length === 1 ? "" : "s"} in this period, ${money(gls[0].closing)} at the end.` : `Every line posted to every category, ${nLines} in this period across ${gls.length} categories.`;
    const page = reportShell(view, "reports-gl", { lede, meta: basisMeta(from, to), csv: () => ({ name: `general-ledger${sel ? `-${sel.code}` : ""}_${from}_${to}.csv`, rows: glCsvRows(gls, from, to) }) });
    const pick = h("button.pill-btn.rpt-ledger-pick", { type: "button", "aria-haspopup": "listbox", onclick: (ev) => MB.ui.ledgerPicker(ev.currentTarget, { onPick: (it) => { st.gl.ledgerId = it.id; MB.app.refresh(); } }) });
    pick.innerHTML = `${icon("tree")}<span>${sel ? `${U.esc(sel.code)} ${U.esc(sel.name)}` : "All categories"}</span>${icon("chevDown")}`;
    const search = h("input.input.rpt-search", { type: "search", placeholder: "Filter lines by payee, memo or amount", value: st.gl.q, "aria-label": "Filter lines" });
    const card = h("div.card.data", { style: "--i:1" });
    search.addEventListener("input", () => { st.gl.q = search.value; applyGlFilter(card); });
    card.append(h("div.rpt-controls", h("div.rpt-ctl", h("span.rpt-ctl-l", "Category"), pick), sel ? MB.ui.btn("Show all categories", { sm: true, kind: "ghost", onClick: () => { st.gl.ledgerId = null; MB.app.refresh(); } }) : null, h("span.spacer"), search));
    if (sel) {
      const g = gls[0];
      card.append(h("div.rpt-gl-sum", ...[["Opening", g.opening], ["Debits", U.sum(g.rows, (r) => r.debit)], ["Credits", U.sum(g.rows, (r) => r.credit)], ["Closing", g.closing]].map(([k, v]) => h("div", h("small.muted", k), h("b.num", money(v))))),
        sel.archived ? MB.ui.callout("info", "This category is archived", "It's out of the pickers, but its history stays in every report.") : null, glTable(g));
    } else if (!gls.length) card.append(MB.ui.empty({ title: "No lines in this period", text: "Pick a wider period to see posted lines.", orb: false }));
    else {
      for (const g of gls) {
        const d = U.sum(g.rows, (r) => r.debit), c = U.sum(g.rows, (r) => r.credit);
        const det = h("details.rpt-gl-sec", { open: st.gl.open[g.ledger.id] || null });
        const sum = h("summary", h("span.rpt-gl-name", icon ? h("span.rpt-gl-chev", { html: icon("chev") }) : null, h("span.rpt-code", g.ledger.code), h("b", g.ledger.name), h("small.faint", `${g.rows.length} line${g.rows.length === 1 ? "" : "s"}`)),
          h("span.rpt-gl-fig", h("small", "Opening"), h("span.num", money(g.opening))), h("span.rpt-gl-fig", h("small", "Debits"), h("span.num", money(d))), h("span.rpt-gl-fig", h("small", "Credits"), h("span.num", money(c))), h("span.rpt-gl-fig", h("small", "Closing"), h(`b.num${g.closing < 0 ? ".neg" : ""}`, money(g.closing))));
        det.append(sum);
        const fill = () => { if (!det.dataset.filled) { det.dataset.filled = "1"; det.append(glTable(g), h("div.rpt-gl-foot", MB.ui.btn("Open this category on its own", { sm: true, kind: "ghost", icon: "arrow", onClick: () => { st.gl.ledgerId = g.ledger.id; MB.app.refresh(); } }))); applyGlFilter(card); } };
        det.addEventListener("toggle", () => { st.gl.open[g.ledger.id] = det.open; if (det.open) fill(); });
        if (det.open || st.gl.q) fill();
        card.append(det);
      }
    }
    card.append(h("p.xs.faint", { style: { marginTop: "12px" } }, "Click a line to open its entry. Balances are on each category's normal side."));
    page.append(card);
    if (st.gl.q) applyGlFilter(card);
  }
  MB.screen("reports-gl", { title: "General ledger", icon: "reports", nav: "reports-gl", period: true, render: (v, p) => renderGL(v, p) });

  /* ===================================================== Trial balance */
  function renderTB(view) {
    const asOf = st.tb.asOf || periodEnd();
    const tb = LG().trialBalance(asOf);
    const rows = tb.rows.slice().sort((a, b) => TYPE_ORDER.indexOf(a.ledger.type) - TYPE_ORDER.indexOf(b.ledger.type) || byCode(a.ledger, b.ledger));
    const lede = tb.balanced ? `Debits and credits both total ${money(tb.totalDebit)} on ${fmtY(asOf)}. The books balance.` : `Debits and credits are out of balance by ${money(Math.abs(tb.totalDebit - tb.totalCredit))} on ${fmtY(asOf)}.`;
    const csv = () => ({ name: `trial-balance_${asOf}.csv`, rows: [["Code", "Account", "Debit", "Credit"], ...rows.map((r) => [r.ledger.code, r.ledger.name, r.debit ? csvMoney(r.debit) : "", r.credit ? csvMoney(r.credit) : ""]), ["", "Total", csvMoney(tb.totalDebit), csvMoney(tb.totalCredit)]] });
    const page = reportShell(view, "reports-tb", { lede, meta: `As of ${fmtY(asOf)} · Cash basis`, csv });
    const card = h("div.card.data", { style: "--i:1" });
    card.append(h("div.rpt-controls", asOfControl(st.tb), h("span.spacer"), tb.balanced ? h("span.chip.ok.rpt-badge", { html: `${icon("check")} Balanced` }) : h("span.chip.err.rpt-badge", `Out of balance by ${money(Math.abs(tb.totalDebit - tb.totalCredit))}`)));
    if (!tb.balanced) card.append(MB.ui.callout("err", `Out of balance by ${money(Math.abs(tb.totalDebit - tb.totalCredit))}`, "Every entry should balance. Look for a journal entry that was edited outside the app."));
    card.append(h("p.small.muted", "P&L accounts show activity since books start (not closed into retained earnings)."));
    if (!rows.length) card.append(MB.ui.empty({ title: "No balances yet", text: "Nothing is posted on or before this date.", orb: false }));
    else {
      const t = h("table.t.rpt-tb-t");
      t.innerHTML = `<thead><tr><th>Code</th><th>Category</th><th>Type</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>`;
      const body = h("tbody");
      let lastType = null;
      for (const r of rows) {
        if (r.ledger.type !== lastType) { lastType = r.ledger.type; body.append(h("tr.group.rpt-tb-group", h("td", { colspan: "5" }, TYPE_LABEL[lastType]))); }
        const open = () => go("reports-gl", { ledgerId: r.ledger.id });
        body.append(h(`tr.clickable${r.ledger.subtype === "clearing" ? ".rpt-tr-flag" : ""}`, { tabindex: "0", title: "Open in the general ledger", onclick: open, onkeydown: (e) => { if (e.key === "Enter") open(); } },
          h("td.faint.num-code", r.ledger.code), h("td", r.ledger.name, r.ledger.archived ? h("small.faint", " · archived") : null), h("td.muted", TYPE_ONE[r.ledger.type]),
          h("td.num", r.debit ? money(r.debit) : ""), h("td.num", r.credit ? money(r.credit) : "")));
      }
      t.append(body, h("tfoot", h("tr.total", h("td", { colspan: "3" }, "Total"), h("td.num", money(tb.totalDebit)), h("td.num", money(tb.totalCredit)))));
      card.append(h("div.table-wrap", t), h("p.xs.faint", { style: { marginTop: "10px" } }, "Click a row to see its lines in the general ledger."));
    }
    page.append(card);
  }
  MB.screen("reports-tb", { title: "Trial balance", icon: "reports", nav: "reports-tb", period: true, render: (v) => renderTB(v) });

  /* ======================================= Prior-period corrections */
  const correctionNote = (e) => { const m = /^Correction of .*?": ([\s\S]*)$/.exec(e.memo || ""); return m ? m[1] : e.memo || ""; };
  function correctionEffect(e) {
    const orig = S().entry(e.correctsId);
    const net = new Map();
    e.lines.forEach((l) => net.set(l.ledgerId, (net.get(l.ledgerId) || 0) + l.amount));
    const moved = [...net].filter(([, v]) => v);
    const origIds = new Set(orig ? S().categoryLines(orig).map((l) => l.ledgerId) : []);
    const fromL = moved.filter(([id]) => origIds.has(id)).map(([id]) => lname(id));
    const toL = moved.filter(([id]) => !origIds.has(id)).map(([id]) => lname(id));
    if (fromL.length && toL.length) return `From ${fromL.join(", ")} to ${toL.join(", ")}`;
    return moved.map(([id, v]) => `${lname(id)} ${money(v, { sign: true })}`).join(" · ") || "No net change";
  }
  function lockedCandidates() {
    return S().entries().filter((e) => S().isLocked(e.date) && !e.correctedBy && e.kind !== "opening" && e.kind !== "correction").sort((a, b) => b.date.localeCompare(a.date));
  }
  function pickLockedEntry(anchor) {
    const items = lockedCandidates().map((e) => ({ id: e.id, label: `${entryLabel(e)} · ${money(e.accountId ? e.amount : debitTotal(e))}`, hint: U.fmtDate(e.date, { year: true }), group: e.accountId ? "Bank and card transactions" : "Journal entries" }));
    MB.ui.picker(anchor, items.sort((a, b) => a.group.localeCompare(b.group)), { placeholder: "Find a locked entry", width: 420, onPick: (it) => go("journal", { correct: it.id }) });
  }
  function renderCorrections(view) {
    const list = S().entries().filter((e) => e.correctsId || e.kind === "correction").sort((a, b) => b.date.localeCompare(a.date) || (b.number || 0) - (a.number || 0));
    const co = S().company();
    const lede = list.length ? `${list.length} prior-period correction${list.length === 1 ? "" : "s"}, ${money(U.sum(list, debitTotal))} in total. Each one fixes a locked entry without changing it, so your accountant can see exactly what moved and why.` : "No prior-period corrections yet. When a locked entry is wrong, you fix it here with a correcting entry in an open month; the original never changes.";
    const csv = () => ({ name: "prior-period-corrections.csv", rows: [["Date", "Entry", "Corrects date", "Corrects", "Note", "Effect", "Amount"], ...list.map((e) => { const o = S().entry(e.correctsId); return [e.date, `#${e.number || ""}`, o?.date || "", o ? entryLabel(o) : "", correctionNote(e), correctionEffect(e), csvMoney(debitTotal(e))]; })] });
    const page = reportShell(view, "reports-corrections", { lede, meta: co.closedThrough ? `Books closed through ${fmtY(co.closedThrough)}` : "No closed periods yet", csv });
    const card = h("div.card.data", { style: "--i:1" });
    if (!list.length) card.append(MB.ui.empty({ title: "Nothing corrected yet", text: co.closedThrough ? "Corrections you post for locked entries will be listed here for your accountant." : "Once you close a month, its entries lock. Fixes to them show up here.", orb: false }));
    else {
      const t = h("table.t");
      t.innerHTML = `<thead><tr><th>Date</th><th>Entry</th><th>Corrects</th><th>Note</th><th>Effect</th><th class="num">Amount</th></tr></thead>`;
      const tb = h("tbody");
      for (const e of list) {
        const o = S().entry(e.correctsId);
        tb.append(h("tr.clickable", { tabindex: "0", onclick: (ev) => { if (!ev.target.closest("button")) go("journal", { open: e.id }); }, onkeydown: (ev) => { if (ev.key === "Enter") go("journal", { open: e.id }); } },
          h("td.rpt-date", U.fmtDate(e.date, { year: true })), h("td.faint", `#${e.number || "—"}`),
          h("td", o ? h("button.link.rpt-orig", { type: "button", onclick: () => openEntry(o), title: "Open the original (locked) entry" }, h("span", { html: icon("lock") }), `${U.fmtDate(o.date, { year: true })} · ${entryLabel(o)}`) : h("span.faint", "Original not found")),
          h("td.rpt-wrap", correctionNote(e)), h("td.muted.rpt-wrap", correctionEffect(e)), h("td.num", money(debitTotal(e)))));
      }
      t.append(tb);
      card.append(h("div.table-wrap", t));
    }
    page.append(card);
    // How to make one
    const open = S().tasks().filter((t) => t.entryIds?.some((id) => { const x = S().entry(id); return x && S().isLocked(x.date) && !x.correctedBy; }));
    const how = h("div.card.data.rpt-how", { style: "--i:2" },
      h("div.card-head", h("h3", "How to make a prior-period correction")),
      h("ol.rpt-steps",
        h("li", h("b", "Find the locked entry. "), "Use Transactions, Journal entries, or a cleanup task in the Inbox. Locked entries show a lock."),
        h("li", h("b", "Choose Post correcting entry. "), "Maslow reverses the original's category lines and lets you choose where they should have gone."),
        h("li", h("b", "Date it in an open month and add a note. "), co.closedThrough ? `The first open day is ${fmtY(firstOpenDay())}. ` : "", "The original stays exactly as it was; the note is kept for your accountant.")));
    if (readOnly()) how.append(MB.ui.callout("info", "Read-only", RO_TEXT));
    else if (!co.closedThrough) how.append(h("p.small.muted", "These books have no closed months yet, so every entry can still be edited directly."));
    else how.append(h("div.row.wrap", MB.ui.btn("Correct a locked entry", { kind: "primary", icon: "journal", onClick: (ev) => pickLockedEntry(ev.currentTarget) })));
    if (open.length && !readOnly()) {
      how.append(h("div.rpt-how-tasks", h("small.muted", `${open.length} cleanup task${open.length === 1 ? "" : "s"} point at locked entries:`),
        ...open.map((t) => { const x = S().entry(t.entryIds.find((id) => S().isLocked(S().entry(id)?.date || "9999"))); return h("div.list-row", h("div.grow", h("b", S().taskMeta(t.kind).title), h("small", t.text)), x ? MB.ui.btn("Correct", { sm: true, onClick: () => go("journal", { correct: x.id }) }) : null); })));
    }
    page.append(how);
  }
  MB.screen("reports-corrections", { title: "Prior-period corrections", icon: "reports", nav: "reports-corrections", render: (v) => renderCorrections(v) });

  /* ============================================================ By tag */
  function renderTags(view) {
    const { from, to } = period();
    const tags = S().tags();
    const groups = [...new Set(tags.map((t) => t.group || "Other"))];
    if (st.tags.group !== "all" && !groups.includes(st.tags.group)) st.tags.group = "all";
    const sel = st.tags.group === "all" ? tags : tags.filter((t) => (t.group || "Other") === st.tags.group);
    const selIds = new Set(sel.map((t) => t.id));
    const tagsOf = (e, ln) => new Set([...(e.tags || []), ...(ln.tags || [])]);
    const colDefs = [...sel.map((t) => ({ label: t.name, sub: t.group || "", test: (e, ln) => tagsOf(e, ln).has(t.id), tag: t })),
      { label: "Untagged", sub: st.tags.group === "all" ? "No tags" : `No ${st.tags.group} tag`, test: (e, ln) => ![...tagsOf(e, ln)].some((id) => selIds.has(id)) },
      { label: "Total", sub: rangeLabel(from, to), test: () => true }];
    const plL = S().ledgers().filter(isPL);
    const plSet = new Set(plL.map((l) => l.id));
    const sums = colDefs.map(() => new Map());
    for (const [ln, e] of LG().lines({ from, to })) {
      if (!plSet.has(ln.ledgerId)) continue;
      const l = S().ledger(ln.ledgerId);
      colDefs.forEach((c, i) => { if (c.test(e, ln)) sums[i].set(l.id, (sums[i].get(l.id) || 0) + ln.amount * plSign(l)); });
    }
    const totalIdx = colDefs.length - 1;
    const cellFor = (ids, mult, title) => colDefs.map((c, i) => {
      const v = U.sum(ids, (id) => (sums[i].get(id) || 0) * (mult === "net" ? (S().ledger(id).type === "income" ? 1 : -1) : 1));
      return { v, drill: () => drill({ title, sub: `${c.label} · ${rangeLabel(from, to)}`, items: gather(ids, { from, to }, mult === "net" ? () => -1 : plSign, c.test), total: v }) };
    });
    const keep = (l) => sums[totalIdx].get(l.id);
    const lastU = (a, b) => (a.subtype === "uncategorized") - (b.subtype === "uncategorized") || byCode(a, b);
    const inc = plL.filter((l) => l.type === "income" && keep(l)).sort(lastU), exp = plL.filter((l) => l.type === "expense" && keep(l)).sort(lastU);
    const rowOf = (l) => ({ label: l.name, code: l.code, tone: l.subtype === "uncategorized" ? "uncat" : null, cells: cellFor([l.id], "pl", l.name) });
    const model = { label: "Profit and loss by tag", cols: colDefs.map((c) => ({ label: c.label, sub: c.sub })), blocks: [
      { kind: "section", id: "t-inc", label: "Income", rows: inc.map(rowOf), cells: cellFor(plL.filter((l) => l.type === "income").map((l) => l.id), "pl", "Income") },
      { kind: "section", id: "t-exp", label: "Expenses", rows: exp.map(rowOf), cells: cellFor(plL.filter((l) => l.type === "expense").map((l) => l.id), "pl", "Expenses") },
      { kind: "gap" },
      { kind: "total", strong: true, label: "Net income", cells: cellFor(plL.map((l) => l.id), "net", "Net income") }] };
    const nets = model.blocks.at(-1).cells;
    const best = sel.map((t, i) => ({ t, v: nets[i].v })).filter((x) => x.v).sort((a, b) => b.v - a.v)[0];
    const lede = !tags.length ? "Tags let you see profit by project, client or event. You don't have any tags yet." : best ? `${best.t.name} ${best.v >= 0 ? `earned ${m0(best.v)} in profit` : `ran at a loss of ${m0(-best.v)}`} between ${rangeLabel(from, to)}, the ${best.v >= 0 ? "most" : "least"} of any tag${st.tags.group === "all" ? "" : ` in ${st.tags.group}`}.` : `Nothing tagged between ${rangeLabel(from, to)}.`;
    const page = reportShell(view, "reports-tags", { lede, meta: basisMeta(from, to), csv: tags.length ? () => ({ name: `profit-and-loss-by-tag_${from}_${to}.csv`, rows: modelCsv(model) }) : null });
    const card = h("div.card.data", { style: "--i:1" });
    if (!tags.length) {
      card.append(MB.ui.empty({ title: "No tags yet", text: "Create tags and tag groups in Settings, then tag transactions to see profit for each project or client side by side.", action: MB.ui.btn("Set up tags", { kind: "primary", icon: "settings", onClick: () => go("settings-tags") }) }));
      page.append(card); return;
    }
    card.append(h("div.card-head", h("h3", "Profit and loss by tag"), h("span.spacer"), h("button.link.small", { type: "button", onclick: () => go("settings-tags") }, "Manage tags in Settings")),
      h("div.rpt-controls", h("div.rpt-ctl", h("span.rpt-ctl-l", "Tag group"), MB.ui.seg([{ value: "all", label: "All groups" }, ...groups.map((g) => ({ value: g, label: g }))], st.tags.group, (v) => { st.tags.group = v; MB.app.refresh(); }, { ariaLabel: "Tag group" })), h("span.spacer"), ...expandButtons(card, st.tags.open)),
      h("p.small.muted.rpt-cmp-note", "A transaction with two tags counts in both columns, so tag columns can add up to more than the total. Untagged has everything without a tag in this group."),
      renderStatement(model, st.tags.open, { lw: 230, cw: 130 }));
    page.append(card);
  }
  MB.screen("reports-tags", { title: "Profit and loss by tag", icon: "reports", nav: "reports-tags", period: true, render: (v) => renderTags(v) });

  /* ==================================================== Journal entries */
  const jeKind = (e) => (e.correctsId || e.kind === "correction" ? "correction" : e.kind === "opening" ? "opening" : e.recurringId ? "recurring" : "journal");
  const KIND_LABEL = { journal: "Journal", opening: "Opening", correction: "Correction", recurring: "Recurring" };
  const KIND_CHIP = { journal: "", opening: "rule", correction: "warn", recurring: "ai" };
  const SOURCE_LABEL = { journal: "Manual entry", opening: "Opening balance", correction: "Prior-period correction", recurring: "Recurring entry" };
  const kindChip = (e) => { const k = jeKind(e); return MB.ui.chip(KIND_LABEL[k], { kind: KIND_CHIP[k] || undefined }); };
  const recurringList = () => S().d()?.recurring || [];
  const tplLines = (t) => (t.lines || []).map((x) => (Array.isArray(x) ? { ledgerId: S().ledgerByCode(x[0])?.id || null, amount: x[1], memo: x[2] || "" } : { ledgerId: x.ledgerId, amount: x.amount, memo: x.memo || "" }));
  const toTplLines = (lines) => lines.map((l) => [S().ledger(l.ledgerId).code, l.amount, ...(l.memo ? [l.memo] : [])]);
  const clampDay = (k, day) => `${k}-${String(Math.min(day, Number(U.endOfMonth(k).slice(8)))).padStart(2, "0")}`;
  const nextMonthly = (date, day) => clampDay(U.addMonths(U.monthKey(date), 1), day);
  const ordinal = (n) => `${n}${[, "st", "nd", "rd"][(n % 100 >> 3 ^ 1) && n % 10] || "th"}`;
  function linesSummary(e) {
    const f = (arr) => { const u = [...new Set(arr.map((l) => lname(l.ledgerId)))]; return u.length > 1 ? `${u[0]} +${u.length - 1}` : u[0] || "—"; };
    return { dr: f(e.lines.filter((l) => l.amount > 0)), cr: f(e.lines.filter((l) => l.amount < 0)) };
  }
  const fromCents = (c) => (c ? (Math.abs(c) / 100).toFixed(2) : "");
  const blankLine = () => ({ ledgerId: null, debit: "", credit: "", memo: "" });
  const toEditLines = (lines) => lines.map((l) => ({ ledgerId: l.ledgerId, debit: l.amount > 0 ? fromCents(l.amount) : "", credit: l.amount < 0 ? fromCents(l.amount) : "", memo: l.memo || "" }));

  /** Debit/credit totals, problems and the debit-positive lines to post. */
  function evalLines(lines) {
    let dr = 0, cr = 0, missing = false, bad = false;
    const out = [];
    for (const ln of lines) {
      const d = ln.debit.trim() ? U.parseMoney(ln.debit) : 0, c = ln.credit.trim() ? U.parseMoney(ln.credit) : 0;
      if (!ln.ledgerId) missing = true;
      if (!Number.isFinite(d) || !Number.isFinite(c) || d < 0 || c < 0 || (!d && !c) || (d && c)) bad = true;
      dr += Number.isFinite(d) && d > 0 ? d : 0; cr += Number.isFinite(c) && c > 0 ? c : 0;
      out.push({ ledgerId: ln.ledgerId, amount: (Number.isFinite(d) ? d : 0) - (Number.isFinite(c) ? c : 0), ...(ln.memo?.trim() ? { memo: ln.memo.trim() } : {}) });
    }
    return { dr, cr, diff: dr - cr, missing, bad, out };
  }
  function balanceIndicator(ev) {
    const ok = ev.diff === 0 && ev.dr > 0;
    return h("div.jr-balance", h("span.num.muted", `Debits ${money(ev.dr)} · Credits ${money(ev.cr)}`),
      ok ? h("span.chip.ok", { html: `${icon("check")} Debits = credits` }) : h("span.chip.warn", ev.dr || ev.cr ? `Off by ${money(Math.abs(ev.diff))}` : "Enter amounts"));
  }
  /** Editable lines table. Fixed lines (correction reversals) are shown as text. */
  function lineEditor(lines, onChange) {
    const wrap = h("div.jr-lines");
    const draw = (focusLast) => {
      wrap.innerHTML = "";
      const t = h("table.t.jr-lines-t");
      t.innerHTML = `<thead><tr><th>Category</th><th class="num">Debit</th><th class="num">Credit</th><th>Line memo</th><th><span class="sr-only">Remove</span></th></tr></thead>`;
      const tb = h("tbody");
      lines.forEach((ln, i) => {
        if (ln.fixed) {
          tb.append(h("tr.jr-fixed", h("td", h("span", { html: icon("lock") }), h("b", lname(ln.ledgerId)), h("small.faint", " reversal")), h("td.num", ln.debit ? money(U.parseMoney(ln.debit)) : ""), h("td.num", ln.credit ? money(U.parseMoney(ln.credit)) : ""), h("td.muted", ln.memo || "Reverses the original line"), h("td")));
          return;
        }
        const l = ln.ledgerId ? S().ledger(ln.ledgerId) : null;
        const pick = h(`button.jr-pick${l ? "" : ".is-empty"}`, { type: "button", "aria-label": `Category, line ${i + 1}`, onclick: (ev) => MB.ui.ledgerPicker(ev.currentTarget, { onPick: (it) => { ln.ledgerId = it.id; draw(); onChange(); }, suggested: ln.suggested ? [ln.suggested] : undefined }) });
        pick.innerHTML = l ? `<span class="dot" style="--c:${MB.store.ledgerColor(l)}"></span><span>${U.esc(l.code)} ${U.esc(l.name)}</span>` : `<span>${ln.placeholder || "Choose a category"}</span>`;
        const dr = h("input.input.num", { inputmode: "decimal", placeholder: "Debit", value: ln.debit, "aria-label": `Debit, line ${i + 1}` });
        const cr = h("input.input.num", { inputmode: "decimal", placeholder: "Credit", value: ln.credit, "aria-label": `Credit, line ${i + 1}` });
        const memo = h("input.input", { placeholder: "Line memo (optional)", value: ln.memo, "aria-label": `Memo, line ${i + 1}` });
        dr.addEventListener("input", () => { ln.debit = dr.value; if (dr.value) { ln.credit = ""; cr.value = ""; } onChange(); });
        cr.addEventListener("input", () => { ln.credit = cr.value; if (cr.value) { ln.debit = ""; dr.value = ""; } onChange(); });
        memo.addEventListener("input", () => { ln.memo = memo.value; });
        const rm = h("button.btn.ghost.icon.sm", { type: "button", "aria-label": `Remove line ${i + 1}`, title: "Remove line", onclick: () => { lines.splice(i, 1); draw(); onChange(); } });
        rm.innerHTML = icon("x");
        tb.append(h("tr", h("td.jr-cat", pick), h("td.jr-amt", dr), h("td.jr-amt", cr), h("td.jr-memo", memo), h("td.jr-rm", rm)));
      });
      t.append(tb);
      wrap.append(h("div.table-wrap.jr-lines-wrap", t), h("div.row", MB.ui.btn("Add line", { sm: true, kind: "ghost", icon: "plus", onClick: () => { lines.push(blankLine()); draw(true); onChange(); } })));
      if (focusLast) setTimeout(() => [...wrap.querySelectorAll(".jr-pick")].pop()?.focus(), 20);
    };
    draw();
    return wrap;
  }

  /** Post a new manual entry. Repeat and reverse ride along in one non-undoable follow-up, so a single Undo reverts it all. */
  function postJournal({ date, memo, lines, repeat, reverse }) {
    let e;
    try { e = S().addJournal({ date, memo, lines }); } catch (err) { S().report(err); return null; }
    const extras = [];
    if (repeat || reverse) {
      try {
        S().mutate(`${repeat ? "Set entry to repeat monthly" : ""}${repeat && reverse ? " and " : ""}${reverse ? "posted its reversal" : ""}`, (data) => {
          const je = data.entries.find((x) => x.id === e.id);
          if (repeat) {
            const id = U.uid("rec"), day = Number(date.slice(8));
            data.recurring ||= [];
            data.recurring.push({ id, name: memo || `Journal entry #${je.number}`, every: "month", day, memo: memo || "", lines: toTplLines(lines), next: nextMonthly(date, day), active: true, createdAt: new Date().toISOString(), lastPosted: date });
            je.recurringId = id;
            extras.push(`repeats on the ${ordinal(day)}`);
          }
          if (reverse) {
            const rd = `${U.addMonths(U.monthKey(date), 1)}-01`;
            S().guardOpen(rd, "The reversal date");
            const rev = { id: U.uid("je"), kind: "journal", date: rd, desc: `Reversal of #${je.number}`, memo: `Reversal of #${je.number}${memo ? `: ${memo}` : ""}`, payee: "", accountId: null, amount: 0, lines: lines.map((l) => ({ ...l, amount: -l.amount })), method: "manual", reviewed: true, correctsId: null, reversesId: je.id, number: data.nextJe++, createdAt: new Date().toISOString() };
            data.entries.push(rev);
            je.reversedBy = rev.id;
            extras.push(`reversal #${rev.number} on ${U.fmtDate(rd, { year: true })}`);
          }
        }, { undoable: false });
      } catch (err) { S().report(err); }
    }
    MB.ui.toast(`Journal entry #${e.number} posted${extras.length ? `, ${extras.join(", ")}` : ""}`, { undo: () => S().undo() });
    return e;
  }

  /** New / edit journal entry sheet. */
  function jeSheet(entry) {
    if (readOnly()) { MB.ui.toast(RO_TEXT, { kind: "err" }); return; }
    const edit = !!entry;
    const f = { date: entry?.date || U.today(), memo: entry?.memo || "", repeat: false, reverse: false };
    const lines = entry ? toEditLines(entry.lines) : [blankLine(), blankLine()];
    const date = h("input.input", { type: "date", value: f.date, "aria-label": "Date" });
    const memo = h("input.input", { value: f.memo, placeholder: "e.g. Accrue November design retainer", "aria-label": "Description" });
    const status = h("div.jr-status");
    const hint = h("p.jr-hint", { role: "status" });
    const rep = h("input", { type: "checkbox" }), rev = h("input", { type: "checkbox" });
    const repHint = h("small"), revHint = h("small");
    let saveBtn;
    const blockers = () => {
      const ev = evalLines(lines);
      const c = S().company()?.closedThrough;
      if (!f.date) return [ev, "Enter the entry's date."];
      if (c && f.date <= c) return [ev, `Books are closed through ${fmtY(c)}: pick a later date.`];
      if (lines.length < 2) return [ev, "Add at least two lines."];
      if (ev.missing) return [ev, "Choose a ledger account on every line."];
      if (ev.bad) return [ev, "Enter a positive debit or credit on every line."];
      if (ev.diff) return [ev, "Debits and credits must be equal."];
      return [ev, null];
    };
    const update = () => {
      const [ev, why] = blockers();
      status.innerHTML = ""; status.append(balanceIndicator(ev));
      hint.textContent = why || (edit ? "Ready to save." : "Ready to post.");
      hint.classList.toggle("is-ok", !why);
      if (saveBtn) saveBtn.disabled = !!why;
      const day = Number((f.date || U.today()).slice(8));
      repHint.textContent = `Saves a template that posts on the ${ordinal(day)} of each month. Find it under Recurring.`;
      revHint.textContent = f.date ? `Also posts the opposite entry on ${fmtY(`${U.addMonths(U.monthKey(f.date), 1)}-01`)}. Use it for accruals.` : "Also posts the opposite entry on the first of next month.";
    };
    date.addEventListener("input", () => { f.date = date.value; update(); });
    memo.addEventListener("input", () => { f.memo = memo.value; });
    rep.addEventListener("change", () => { f.repeat = rep.checked; });
    rev.addEventListener("change", () => { f.reverse = rev.checked; });
    const save = () => {
      const [ev, why] = blockers();
      if (why) { hint.classList.add("shake"); setTimeout(() => hint.classList.remove("shake"), 400); return; }
      if (edit) {
        const done = S().act(`Edited journal entry #${entry.number}`, (data) => {
          const e = data.entries.find((x) => x.id === entry.id);
          if (!e) S().fail("NOT_FOUND", "That entry no longer exists.");
          S().guardOpen(e.date); S().guardOpen(f.date, "The entry date"); S().assertBalanced(ev.out);
          if (ev.out.length < 2) S().fail("TOO_FEW_LINES", "A journal entry needs at least two lines.");
          Object.assign(e, { date: f.date, memo: f.memo, desc: f.memo || "Journal entry", lines: ev.out.map((l) => ({ ...l })), editedAt: new Date().toISOString() });
          return true;
        }, "Journal entry saved");
        if (done) sh.close();
      } else if (postJournal({ date: f.date, memo: f.memo.trim(), lines: ev.out, repeat: f.repeat, reverse: f.reverse })) sh.close();
    };
    const body = h("div.stack",
      h("div.form-grid", MB.ui.field("Date", date), MB.ui.field("Description", memo)),
      h("div.jr-lines-host", lineEditor(lines, update)),
      status, hint,
      edit ? null : h("div.jr-options",
        h("label.check", rep, h("span", h("b", "Repeat monthly"), repHint)),
        h("label.check", rev, h("span", h("b", "Reverse on the first day of next month"), revHint))),
      h("p.xs.faint", "Typing a debit clears the credit on that line. Press ⌘ Enter (Ctrl Enter) to post."));
    const sh = MB.ui.sheet({ title: edit ? `Edit journal entry #${entry.number}` : "New journal entry", sub: edit ? "Only manual entries in open periods can change." : "Every entry needs at least two lines, and debits must equal credits.", wide: true, body,
      foot: (api) => [MB.ui.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), (saveBtn = MB.ui.btn(edit ? "Save changes" : "Post entry", { kind: "primary", onClick: save }))] });
    sh.el.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } });
    update();
    return sh;
  }

  /** Correcting entry for a locked entry (journal {correct: id}). */
  function correctionSheet(id) {
    const o = S().entry(id);
    if (!o) { MB.ui.toast("That entry wasn't found. It may have been removed.", { kind: "err" }); return; }
    const co = S().company();
    const close = (api) => [MB.ui.btn("Close", { onClick: () => api.close() })];
    if (readOnly()) return MB.ui.sheet({ title: "Post correcting entry", body: MB.ui.callout("info", "Read-only", RO_TEXT), foot: close });
    if (!S().isLocked(o.date)) return MB.ui.sheet({ title: "Post correcting entry", body: h("div.stack", MB.ui.callout("info", "This entry is in an open period: edit it directly instead of posting a correction.", `It's dated ${fmtY(o.date)}${co.closedThrough ? ` and the books are closed through ${fmtY(co.closedThrough)}` : " and no months are closed yet"}.`)),
      foot: (api) => [MB.ui.btn("Close", { kind: "ghost", onClick: () => api.close() }), MB.ui.btn("Open the entry", { kind: "primary", onClick: () => { api.close(); openEntry(o); } })] });
    const cat = o.accountId ? S().categoryLines(o) : o.lines;
    if (!cat.length) return MB.ui.sheet({ title: "Post correcting entry", body: MB.ui.callout("warn", "This entry has no category lines to correct."), foot: close });
    const task = S().tasks().find((t) => t.entryIds?.includes(o.id));
    const suggest = (ln) => (task?.kind === "cardPaymentToCardPayable" ? S().ledgerByCode("19300")?.id : o.accountId ? (o.suggestion?.ledgerId && S().ledger(ln.ledgerId)?.subtype === "uncategorized" ? o.suggestion.ledgerId : null) : ln.ledgerId);
    const lines = [];
    for (const ln of cat) {
      lines.push({ ledgerId: ln.ledgerId, fixed: true, debit: ln.amount < 0 ? fromCents(ln.amount) : "", credit: ln.amount > 0 ? fromCents(ln.amount) : "", memo: "Reverses the original line" });
      const sid = suggest(ln);
      lines.push({ ledgerId: sid || null, debit: ln.amount > 0 ? fromCents(ln.amount) : "", credit: ln.amount < 0 ? fromCents(ln.amount) : "", memo: ln.memo || "", placeholder: "Choose the correct ledger", suggested: sid || undefined });
    }
    const min = firstOpenDay();
    const f = { date: min, note: "" };
    const date = h("input.input", { type: "date", value: min, min, "aria-label": "Correction date" });
    const note = h("textarea.textarea", { placeholder: "What was wrong, and what this fixes. Your accountant sees this.", "aria-label": "Note", rows: 3 });
    const status = h("div.jr-status"), hint = h("p.jr-hint", { role: "status" });
    let postBtn, sh;
    const subText = () => `Your ${o.date.slice(0, 4)} books stay unchanged; this entry is dated ${f.date ? fmtY(f.date) : "—"} and flagged for your accountant.`;
    const blockers = () => {
      const ev = evalLines(lines);
      if (!f.date || f.date <= co.closedThrough) return [ev, `Choose a date after ${fmtY(co.closedThrough)}, the close date.`];
      const noLedger = ev.missing, noNote = !f.note.trim();
      if (ev.bad) return [ev, "Enter a positive amount on every line."];
      if (ev.diff) return [ev, `Out of balance by ${money(Math.abs(ev.diff))}.`];
      if (noLedger && noNote) return [ev, "Choose the correct ledger and add a note to post."];
      if (noLedger) return [ev, "Choose the correct ledger to post."];
      const net = new Map(); ev.out.forEach((l) => net.set(l.ledgerId, (net.get(l.ledgerId) || 0) + l.amount));
      if (![...net.values()].some(Boolean)) return [ev, "This correction doesn't change anything yet. Choose a different ledger or amount."];
      if (noNote) return [ev, "Add a note to post."];
      return [ev, null];
    };
    const update = () => {
      const [ev, why] = blockers();
      status.innerHTML = ""; status.append(balanceIndicator(ev));
      hint.textContent = why || "Balanced. Ready to post."; hint.classList.toggle("is-ok", !why);
      if (postBtn) postBtn.disabled = !!why;
      sh?.setTitle("Post correcting entry", subText());
    };
    date.addEventListener("input", () => { f.date = date.value; update(); });
    note.addEventListener("input", () => { f.note = note.value; update(); });
    const orig = h("table.t.jr-orig-t");
    orig.innerHTML = `<thead><tr><th>Category</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>`;
    orig.append(h("tbody", ...o.lines.map((l) => h(`tr${cat.includes(l) ? "" : ".faint"}`, h("td", lname(l.ledgerId), cat.includes(l) ? null : h("small.faint", " · bank side, untouched")), h("td.num", l.amount > 0 ? money(l.amount) : ""), h("td.num", l.amount < 0 ? money(-l.amount) : "")))));
    const post = () => {
      const [ev, why] = blockers();
      if (why) return;
      const label = o.desc || o.memo || o.payee || "entry";
      const memo = `Correction of ${fmtY(o.date)} "${label}": ${f.note.trim()}`;
      let e;
      try { e = S().addJournal({ date: f.date, memo, lines: ev.out, correctsId: o.id, kind: "correction" }); } catch (err) { S().report(err); return; }
      let resolved = 0;
      S().mutate("Resolved cleanup tasks for the corrected entry", (data) => {
        for (const t of data.tasks || []) if (t.status === "open" && t.entryIds?.includes(o.id)) { t.status = "resolved"; t.resolvedAt = new Date().toISOString(); t.resolvedBy = "user"; t.resolution = `Corrected by journal entry #${e.number}`; resolved++; }
      }, { undoable: false });
      MB.ui.toast(`Correcting entry posted${resolved ? `. ${resolved} cleanup task${resolved === 1 ? "" : "s"} resolved` : ""}`, { undo: () => S().undo() });
      sh.close();
    };
    const body = h("div.stack",
      h("div.jr-corrects", h("span.jr-corrects-ico", { html: icon("lock") }), h("div", h("b", `Corrects “${o.desc || o.memo || o.payee}”, dated ${fmtY(o.date)}.`), h("small.muted", `${o.accountId ? `${S().account(o.accountId)?.name || "Bank"} · ${money(o.amount)}` : `Journal entry #${o.number}`}${o.correctedBy ? ` · already corrected by #${S().entry(o.correctedBy)?.number || "?"}` : ""}`))),
      o.correctedBy ? MB.ui.callout("warn", "This entry already has a correction", "Post another only if the first one didn't fix everything.") : null,
      h("details.jr-orig", h("summary", "Original lines"), h("div.table-wrap", orig)),
      MB.ui.field("Correction date", date, { hint: `The first open day is ${fmtY(min)}.` }),
      h("div.jr-lines-host", h("div.jr-sub", h("b", "Lines"), h("small.muted", "Each original category line is reversed. Choose where it should have gone.")), lineEditor(lines, update)),
      status, hint,
      MB.ui.field("Note (required)", note, { hint: "Kept with the entry and listed in the Prior-period corrections report." }));
    sh = MB.ui.sheet({ title: "Post correcting entry", sub: subText(), wide: true, body,
      foot: (api) => [MB.ui.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), (postBtn = MB.ui.btn("Post correcting entry", { kind: "primary", onClick: post }))] });
    sh.el.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); post(); } });
    update();
    return sh;
  }

  /** Entry detail (journal {open: id}). Works for any entry; bank entries link to Transactions. */
  function detailSheet(id) {
    const e = S().entry(id);
    if (!e) { MB.ui.toast("That entry wasn't found. It may have been deleted.", { kind: "err" }); return; }
    const k = e.accountId ? "bank" : jeKind(e);
    const locked = S().isLocked(e.date);
    const co = S().company();
    const tpl = e.recurringId ? recurringList().find((t) => t.id === e.recurringId) : null;
    let sh;
    const link = (x, text) => h("button.link", { type: "button", onclick: () => { sh.close(); go("journal", { open: x.id }); } }, text);
    const facts = h("dl.kv",
      h("dt", "Date"), h("dd", fmtY(e.date)),
      h("dt", "Description"), h("dd", e.accountId ? `${e.payee} · ${e.desc}` : e.memo || e.desc || "(no description)"),
      h("dt", "Source"), h("dd", k === "bank" ? `Bank transaction · ${S().account(e.accountId)?.name || ""}` : SOURCE_LABEL[k], tpl ? h("small.faint", ` · ${tpl.name}`) : null),
      h("dt", "Status"), h("dd", locked ? h("span.row", { style: { gap: "6px" } }, h("span.rpt-lock", { html: icon("lock") }), `Locked. This period is closed (books closed through ${fmtY(co.closedThrough)}).`) : "Open period"),
      ...(e.correctsId && S().entry(e.correctsId) ? [h("dt", "Corrects"), h("dd", link(S().entry(e.correctsId), `${fmtY(S().entry(e.correctsId).date)} · ${entryLabel(S().entry(e.correctsId))}`))] : []),
      ...(e.correctedBy && S().entry(e.correctedBy) ? [h("dt", "Corrected by"), h("dd", link(S().entry(e.correctedBy), `#${S().entry(e.correctedBy).number} on ${fmtY(S().entry(e.correctedBy).date)}`))] : []),
      ...(e.reversesId && S().entry(e.reversesId) ? [h("dt", "Reverses"), h("dd", link(S().entry(e.reversesId), `#${S().entry(e.reversesId).number}`))] : []),
      ...(e.reversedBy && S().entry(e.reversedBy) ? [h("dt", "Reversed by"), h("dd", link(S().entry(e.reversedBy), `#${S().entry(e.reversedBy).number} on ${fmtY(S().entry(e.reversedBy).date)}`))] : []));
    const t = h("table.t");
    t.innerHTML = `<thead><tr><th>Category</th><th class="num">Debit</th><th class="num">Credit</th><th>Memo</th></tr></thead>`;
    t.append(h("tbody", ...e.lines.map((l) => h("tr", h("td", h("span.faint", `${S().ledger(l.ledgerId)?.code || ""} `), lname(l.ledgerId)), h("td.num", l.amount > 0 ? money(l.amount) : ""), h("td.num", l.amount < 0 ? money(-l.amount) : ""), h("td.muted", l.memo || "")))),
      h("tfoot", h("tr.total", h("td", "Total"), h("td.num", money(debitTotal(e))), h("td.num", money(debitTotal(e))), h("td"))));
    const body = h("div.stack", h("div.row.wrap", e.accountId ? MB.ui.chip("Bank") : kindChip(e), locked ? MB.ui.chip("Locked", { kind: "" }) : null), facts, h("div.table-wrap", t));
    if (readOnly()) body.append(MB.ui.callout("info", "Read-only", RO_TEXT));
    else if (locked && k !== "opening") body.append(MB.ui.callout("info", "This entry is locked", "Entries in a closed period can't change. Post a correcting entry dated in an open month instead; the original stays as it is."));
    else if (k === "correction" || k === "opening") body.append(h("p.small.muted", k === "correction" ? "Corrections can't be edited. Post another correction if this one needs a fix." : "Opening balances are set when the books start."));
    const del = () => {
      const ok = S().act(`Deleted journal entry #${e.number}`, (data) => {
        const i = data.entries.findIndex((x) => x.id === e.id);
        if (i < 0) S().fail("NOT_FOUND", "That entry no longer exists.");
        S().guardOpen(data.entries[i].date);
        data.entries.splice(i, 1);
        data.entries.forEach((x) => { if (x.reversedBy === e.id) delete x.reversedBy; if (x.reversesId === e.id) delete x.reversesId; });
        return true;
      }, "Journal entry deleted");
      if (ok) sh.close();
    };
    const foot = (api) => {
      const out = [MB.ui.btn("Close", { kind: "ghost", onClick: () => api.close() })];
      if (readOnly()) return out;
      if (k === "bank") out.push(MB.ui.btn("Open in Transactions", { kind: "primary", onClick: () => { api.close(); go("transactions", { open: e.id }); } }));
      else if (locked && k !== "opening") out.push(MB.ui.btn("Post correcting entry", { kind: "primary", icon: "journal", onClick: () => { api.close(); correctionSheet(e.id); } }));
      else if (!locked && (k === "journal" || k === "recurring")) out.unshift(MB.ui.btn("Delete", { kind: "danger", icon: "trash", onClick: del })), out.push(MB.ui.btn("Edit", { kind: "primary", icon: "edit", onClick: () => { api.close(); jeSheet(e); } }));
      return out;
    };
    sh = MB.ui.sheet({ title: e.accountId ? e.payee || "Transaction" : `Journal entry #${e.number}`, sub: `${fmtY(e.date)} · ${money(debitTotal(e))}`, wide: true, body, foot });
    return sh;
  }

  /* ---- Recurring templates */
  function postRecurring(tpl) {
    const when = tpl.next;
    return S().act(`Posted recurring entry ${tpl.name}`, (data) => {
      const t = data.recurring.find((x) => x.id === tpl.id);
      S().guardOpen(t.next, "The next date");
      const lines = tplLines(t);
      if (lines.some((l) => !l.ledgerId)) S().fail("UNKNOWN_LEDGER", "One of the template's categories no longer exists. Edit the template first.");
      S().assertBalanced(lines);
      const e = { id: U.uid("je"), kind: "journal", date: t.next, desc: t.memo || t.name, memo: t.memo || t.name, payee: "", accountId: null, amount: 0, lines: lines.map((l) => ({ ledgerId: l.ledgerId, amount: l.amount, ...(l.memo ? { memo: l.memo } : {}) })), method: "manual", reviewed: true, correctsId: null, recurringId: t.id, number: data.nextJe++, createdAt: new Date().toISOString() };
      data.entries.push(e);
      t.lastPosted = t.next;
      t.next = nextMonthly(t.next, t.day || Number(t.next.slice(8)));
      return e;
    }, `Posted ${tpl.name} for ${fmtY(when)}. Next: ${fmtY(nextMonthly(when, tpl.day || Number(when.slice(8))))}`);
  }
  function recurringSheet(tpl) {
    if (readOnly()) { MB.ui.toast(RO_TEXT, { kind: "err" }); return; }
    const f = { name: tpl.name, day: tpl.day || Number(tpl.next.slice(8)), next: tpl.next, memo: tpl.memo || "" };
    const lines = toEditLines(tplLines(tpl));
    const name = h("input.input", { value: f.name, "aria-label": "Name" });
    const day = h("input.input", { type: "number", min: 1, max: 31, value: f.day, "aria-label": "Day of month" });
    const next = h("input.input", { type: "date", value: f.next, "aria-label": "Next date" });
    const memo = h("input.input", { value: f.memo, "aria-label": "Description on each entry" });
    const status = h("div.jr-status"), hint = h("p.jr-hint", { role: "status" });
    let saveBtn;
    const why = () => {
      const ev = evalLines(lines);
      if (!f.name.trim()) return [ev, "Give the template a name."];
      if (!(f.day >= 1 && f.day <= 31)) return [ev, "Choose a day from 1 to 31."];
      if (!f.next) return [ev, "Enter the next date."];
      if (S().isLocked(f.next)) return [ev, `Books are closed through ${fmtY(S().company().closedThrough)}: pick a later next date.`];
      if (lines.length < 2) return [ev, "Add at least two lines."];
      if (ev.missing) return [ev, "Choose a ledger account on every line."];
      if (ev.bad) return [ev, "Enter a positive debit or credit on every line."];
      if (ev.diff) return [ev, "Debits and credits must be equal."];
      return [ev, null];
    };
    const update = () => { const [ev, w] = why(); status.innerHTML = ""; status.append(balanceIndicator(ev)); hint.textContent = w || "Ready to save."; hint.classList.toggle("is-ok", !w); if (saveBtn) saveBtn.disabled = !!w; };
    name.addEventListener("input", () => { f.name = name.value; update(); });
    day.addEventListener("input", () => { f.day = Number(day.value); update(); });
    next.addEventListener("input", () => { f.next = next.value; update(); });
    memo.addEventListener("input", () => { f.memo = memo.value; });
    const sh = MB.ui.sheet({ title: `Edit ${tpl.name}`, sub: "Changes apply to future postings. Entries already posted stay as they are.", wide: true,
      body: h("div.stack", h("div.form-grid", MB.ui.field("Name", name), MB.ui.field("Description on each entry", memo), MB.ui.field("Day of the month", day, { hint: "Short months use their last day." }), MB.ui.field("Next date", next)), lineEditor(lines, update), status, hint),
      foot: (api) => [MB.ui.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), (saveBtn = MB.ui.btn("Save template", { kind: "primary", onClick: () => {
        const [ev, w] = why(); if (w) return;
        if (S().act(`Edited recurring entry ${f.name}`, (data) => { const t = data.recurring.find((x) => x.id === tpl.id); S().assertBalanced(ev.out); Object.assign(t, { name: f.name.trim(), day: f.day, next: f.next, memo: f.memo, lines: toTplLines(ev.out) }); return true; }, "Recurring entry saved")) api.close();
      } }))] });
    update();
    return sh;
  }
  function recurringCard() {
    const list = recurringList();
    const ro = readOnly();
    const card = h("div.card.data", { style: "--i:2" });
    if (!list.length) {
      card.append(MB.ui.empty({ title: "No recurring entries yet", text: "Turn on “Repeat monthly” when you post a journal entry for depreciation, accruals or prepaid expenses. It shows up here and you post each month with one click.", action: ro ? null : MB.ui.btn("New journal entry", { kind: "primary", icon: "plus", onClick: () => jeSheet() }) }));
      return card;
    }
    const t = h("table.t.jr-rec-t");
    t.innerHTML = `<thead><tr><th>Template</th><th>Lines</th><th class="num">Amount</th><th>Schedule</th><th>Next</th><th>Active</th><th><span class="sr-only">Actions</span></th></tr></thead>`;
    const tb = h("tbody");
    for (const tpl of list) {
      const lines = tplLines(tpl);
      const amt = U.sum(lines.filter((l) => l.amount > 0), (l) => l.amount);
      const sum = linesSummary({ lines });
      const due = tpl.active && tpl.next <= U.today();
      const lockedNext = S().isLocked(tpl.next);
      const posted = S().entries().filter((e) => e.recurringId === tpl.id).length;
      const actions = h("div.row.jr-rec-actions",
        MB.ui.btn("Post now", { sm: true, kind: due ? "primary" : "", disabled: ro || !tpl.active || lockedNext, title: lockedNext ? "The next date is in a closed period. Edit the template's next date." : !tpl.active ? "Turn the template on to post it." : `Posts an entry dated ${fmtY(tpl.next)}`, onClick: () => postRecurring(tpl) }),
        MB.ui.btn("", { sm: true, kind: "ghost", icon: "edit", title: "Edit template", disabled: ro, onClick: () => recurringSheet(tpl) }),
        MB.ui.btn("", { sm: true, kind: "ghost", icon: "trash", title: "Delete template", disabled: ro, onClick: () => S().act(`Deleted recurring entry ${tpl.name}`, (data) => { data.recurring.splice(data.recurring.findIndex((x) => x.id === tpl.id), 1); }, `Deleted ${tpl.name}. Entries already posted stay.`) }));
      const tog = MB.ui.toggle(tpl.active, (v) => S().act(`${v ? "Resumed" : "Paused"} recurring entry ${tpl.name}`, (data) => { data.recurring.find((x) => x.id === tpl.id).active = v; }, v ? `${tpl.name} is on` : `${tpl.name} is paused`), `Active: ${tpl.name}`);
      tog.disabled = ro;
      tb.append(h("tr", h("td", h("b", tpl.name), h("small.faint.jr-block", `${posted} posted${tpl.lastPosted ? ` · last ${U.fmtDate(tpl.lastPosted, { year: true })}` : ""}`)),
        h("td.muted.ellipsis", `${sum.dr} ← ${sum.cr}`), h("td.num", money(amt)),
        h("td.muted", `Monthly on the ${ordinal(tpl.day || Number(tpl.next.slice(8)))}`),
        h("td", h("span.rpt-date", fmtY(tpl.next)), due ? MB.ui.chip("Due", { kind: "warn" }) : null, lockedNext ? MB.ui.chip("In a closed month", { kind: "err" }) : null),
        h("td", tog), h("td", actions)));
    }
    t.append(tb);
    card.append(h("div.table-wrap", t), h("p.xs.faint", { style: { marginTop: "10px" } }, "Post now creates the entry on its next date and moves the next date forward a month. Paused templates don't post."));
    return card;
  }

  function renderJournal(view, params) {
    const want = { open: params.open, new: params.new, correct: params.correct };
    delete params.open; delete params.new; delete params.correct;
    const { from, to } = period();
    const ro = readOnly();
    const all = S().entries().filter((e) => !e.accountId);
    const inRange = all.filter((e) => e.date >= from && e.date <= to).sort((a, b) => b.date.localeCompare(a.date) || (b.number || 0) - (a.number || 0));
    const counts = inRange.reduce((m, e) => ((m[jeKind(e)] = (m[jeKind(e)] || 0) + 1), m), {});
    const recs = recurringList();
    const due = recs.filter((t) => t.active && t.next <= U.today() && !S().isLocked(t.next));
    const lede = `${inRange.length} journal entr${inRange.length === 1 ? "y" : "ies"} between ${rangeLabel(from, to)}${counts.correction ? `, including ${counts.correction} prior-period correction${counts.correction === 1 ? "" : "s"}` : ""}. Bank and card transactions live in Transactions.`;
    view.append(h("div.page-head", h("div", h("h1", "Journal entries"), h("p", lede)), h("div.actions", ro ? MB.ui.chip("Read-only mirror", { kind: "" }) : MB.ui.btn("New journal entry", { kind: "primary", icon: "plus", onClick: () => jeSheet() }))));
    const page = h(`div.page.rpt-page${enterCls("journal")}`);
    view.append(page);
    page.append(h("div", { style: "--i:0" }, MB.ui.tabs([{ id: "entries", label: "Entries", badge: inRange.length }, { id: "recurring", label: "Recurring", badge: recs.filter((t) => t.active).length || "" }], st.jr.tab, (v) => { st.jr.tab = v; MB.app.refresh(); })));
    if (due.length && !ro) page.append(h("div", { style: "--i:1" }, MB.ui.callout("ai", `${due.length} recurring entr${due.length === 1 ? "y is" : "ies are"} due`, due.map((t) => `${U.esc(t.name)} (${U.fmtDate(t.next, { year: true })})`).join(", "), "calendar"),
      h("div.row.wrap.jr-due", ...due.map((t) => MB.ui.btn(`Post ${t.name}`, { sm: true, onClick: () => postRecurring(t) })))));
    if (st.jr.tab === "recurring") page.append(recurringCard());
    else {
      const card = h("div.card.data", { style: "--i:2" });
      const search = h("input.input.rpt-search", { type: "search", placeholder: "Search memo, number, category or amount", value: st.jr.q, "aria-label": "Search journal entries" });
      const kinds = ["all", "journal", "recurring", "correction", "opening"].filter((k) => k === "all" || counts[k] || st.jr.kind === k);
      if (!kinds.includes(st.jr.kind)) st.jr.kind = "all";
      card.append(h("div.rpt-controls", h("div.rpt-ctl", h("span.rpt-ctl-l", "Show"), MB.ui.seg(kinds.map((k) => ({ value: k, label: k === "all" ? "All" : `${KIND_LABEL[k]} ${counts[k] || 0}` })), st.jr.kind, (v) => { st.jr.kind = v; MB.app.refresh(); }, { ariaLabel: "Kind" })), h("span.spacer"), search));
      const rows = inRange.filter((e) => st.jr.kind === "all" || jeKind(e) === st.jr.kind);
      if (!rows.length) card.append(MB.ui.empty({ title: "No journal entries in this period", text: "Use a journal entry for things that never touch the bank: depreciation, accruals, owner contributions, or moving an amount between categories.", action: ro ? null : MB.ui.btn("New journal entry", { kind: "primary", icon: "plus", onClick: () => jeSheet() }) }));
      else {
        const t = h("table.t.jr-t");
        t.innerHTML = `<thead><tr><th>#</th><th>Date</th><th>Description</th><th>Debits ← Credits</th><th class="num">Amount</th><th>Kind</th></tr></thead>`;
        const tb = h("tbody");
        for (const e of rows) {
          const sm = linesSummary(e);
          const q = `${e.number} ${e.memo || ""} ${e.desc || ""} ${e.lines.map((l) => lname(l.ledgerId)).join(" ")} ${(debitTotal(e) / 100).toFixed(2)}`.toLowerCase();
          tb.append(h("tr.clickable", { tabindex: "0", "data-q": q, onclick: () => detailSheet(e.id), onkeydown: (ev) => { if (ev.key === "Enter") detailSheet(e.id); } },
            h("td.faint.num", `#${e.number || "—"}`),
            h("td", h("span.rpt-date", U.fmtDate(e.date, { year: true })), S().isLocked(e.date) ? lockSvg() : null),
            h("td.jr-desc", h("b", e.memo || e.desc || "(no description)"), e.correctsId && S().entry(e.correctsId) ? h("small.faint", `Corrects ${U.fmtDate(S().entry(e.correctsId).date, { year: true })} · ${entryLabel(S().entry(e.correctsId))}`) : null),
            h("td.muted.jr-lines-sum", h("span", sm.dr), h("span.faint", " ← "), h("span", sm.cr), e.lines.length > 2 ? h("small.faint", ` · ${e.lines.length} lines`) : null),
            h("td.num", money(debitTotal(e))),
            h("td", kindChip(e))));
        }
        t.append(tb);
        card.append(h("div.table-wrap", t), h("p.xs.faint.jr-foot", "Click an entry to see its lines. Locked entries are in a closed period; fix them with a correcting entry."));
        const apply = () => { const q = st.jr.q.trim().toLowerCase(); tb.querySelectorAll("tr").forEach((tr) => { tr.hidden = !!q && !tr.dataset.q.includes(q); }); };
        search.addEventListener("input", () => { st.jr.q = search.value; apply(); });
        apply();
      }
      page.append(card);
    }
    setTimeout(() => {
      if (want.correct) correctionSheet(want.correct);
      else if (want.new) jeSheet();
      else if (want.open) detailSheet(want.open);
    }, 30);
  }
  MB.screen("journal", { title: "Journal entries", icon: "journal", period: true, render: (v, p) => renderJournal(v, p) });

  /* ================================================= Chart of accounts */
  const SUBTYPES = {
    asset: [["current", "Current asset"], ["receivable", "Receivable"], ["fixed", "Fixed asset"], ["contra", "Contra asset"], ["other", "Other asset"]],
    liability: [["current", "Current liability"], ["payable", "Payable"], ["loan", "Long-term debt"], ["other", "Other liability"]],
    equity: [["equity", "Owner's equity"], ["distributions", "Distributions"], ["retained", "Retained earnings"]],
    income: [["operating", "Operating income"], ["other", "Other income"], ["contra", "Refunds and allowances"]],
    expense: [["operating", "Operating expense"], ["cogs", "Cost of goods sold"], ["payroll", "Payroll"], ["other", "Other expense"]],
  };
  const SYS_SUBTYPE = { "bank-parent": "Bank accounts (parent)", bank: "Bank account", card: "Credit card", "card-parent": "Credit cards (parent)", "loan-parent": "Loans (parent)", clearing: "Clearing", uncategorized: "Uncategorized", opening: "Opening balance" };
  const subtypeLabel = (l) => (SUBTYPES[l.type] || []).find(([k]) => k === l.subtype)?.[1] || SYS_SUBTYPE[l.subtype] || (l.subtype ? l.subtype.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : "—");
  const humanTax = (k) => (k === "meals-50" ? "Meals (50% deductible)" : String(k).replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()));
  const taxCategories = (type) => { const m = new Map(); MB.chart.STARTER.forEach(([, , t, , cat, line]) => { if ((!type || t === type) && cat && !m.has(cat)) m.set(cat, line); }); return m; };
  const childrenOf = (l) => { const map = { "bank-parent": "bank", "card-parent": "card", "loan-parent": "loan" }; return S().ledgers().filter((x) => !x.archived && x.id !== l.id && (x.parentId === l.id || (map[l.subtype] && x.subtype === map[l.subtype]))); };
  function closedActivity() {
    const c = S().company()?.closedThrough;
    const set = new Set();
    if (!c) return set;
    for (const e of S().entries()) if (e.date <= c) e.lines.forEach((l) => set.add(l.ledgerId));
    return set;
  }
  function archiveBlock(l) {
    if (l.archived) return "Already archived.";
    if (l.system) return "System categories can't be archived. Maslow uses them for bank accounts, transfers and uncategorized money.";
    if (LG().raw(l.id)) return `It has a balance of ${money(LG().balance(l.id))}. Only categories with a zero balance can be archived.`;
    if (childrenOf(l).length) return "It has active sub-accounts. Archive those first.";
    return null;
  }
  function taxLineSelect(value, disabled) {
    const s = h("select.select", { disabled, "aria-label": "Tax line" });
    s.append(h("option", { value: "" }, "No tax line"));
    for (const [sec, keys] of MB.chart.TAX_SECTIONS) {
      const g = h("optgroup", { label: sec });
      keys.forEach((k) => g.append(h("option", { value: k, selected: k === value }, `${k} · ${MB.chart.F1120S[k] || ""}`)));
      s.append(g);
    }
    if (value && !MB.chart.F1120S[value]) s.append(h("option", { value, selected: true }, value));
    return s;
  }

  function ledgerSheet(l, { type: defType } = {}) {
    const add = !l;
    const ro = readOnly();
    if (add && ro) { MB.ui.toast(RO_TEXT, { kind: "err" }); return null; }
    const locked = !add && closedActivity().has(l.id);
    const system = !add && l.system;
    const structLocked = locked || system || !!l?.accountId;
    const f = add ? { code: "", name: "", type: defType && defType !== "all" ? defType : "expense", subtype: "", taxCategory: "", taxLine: "", description: "" } : { code: l.code, name: l.name, type: l.type, subtype: l.subtype, taxCategory: l.taxCategory || "", taxLine: l.taxLine || "", description: l.description || "" };
    if (add) f.subtype = SUBTYPES[f.type][0][0];
    const errs = {};
    const code = h("input.input", { value: f.code, inputmode: "numeric", placeholder: "e.g. 60450", disabled: !add || ro, "aria-label": "Code" });
    const name = h("input.input", { value: f.name, placeholder: "e.g. Design Software", disabled: ro, "aria-label": "Name" });
    const type = MB.ui.select(TYPE_ORDER.map((t) => ({ value: t, label: TYPE_ONE[t] })), f.type, { disabled: structLocked || ro, "aria-label": "Type" });
    const subHost = h("div"), taxCatHost = h("div"), taxLineHost = h("div");
    const desc = h("textarea.textarea", { rows: 2, disabled: ro, placeholder: "What belongs here, for you and your accountant", "aria-label": "Description" }); desc.value = f.description;
    const errCode = h("span.error"), errName = h("span.error");
    const drawSub = () => {
      const opts = [...(SUBTYPES[f.type] || [])];
      if (f.subtype && !opts.some(([k]) => k === f.subtype)) opts.push([f.subtype, subtypeLabel({ type: f.type, subtype: f.subtype })]);
      const s = MB.ui.select(opts.map(([v, lab]) => ({ value: v, label: lab })), f.subtype, { disabled: structLocked || ro, "aria-label": "Subtype" });
      s.addEventListener("change", () => { f.subtype = s.value; });
      subHost.innerHTML = ""; subHost.append(MB.ui.field("Subtype", s));
      const cats = taxCategories(f.type);
      if (f.taxCategory && !cats.has(f.taxCategory)) cats.set(f.taxCategory, f.taxLine || null);
      const tc = MB.ui.select([{ value: "", label: "None" }, ...[...cats.keys()].map((k) => ({ value: k, label: humanTax(k) }))], f.taxCategory, { disabled: structLocked || ro, "aria-label": "Tax category" });
      const tl = taxLineSelect(f.taxLine, structLocked || ro);
      tc.addEventListener("change", () => { f.taxCategory = tc.value; const sug = cats.get(tc.value); if (sug !== undefined) { f.taxLine = sug || ""; tl.value = f.taxLine; } });
      tl.addEventListener("change", () => { f.taxLine = tl.value; });
      taxCatHost.innerHTML = ""; taxCatHost.append(MB.ui.field("Tax category", tc, { hint: "Form-neutral. Picking one suggests a tax line." }));
      taxLineHost.innerHTML = ""; taxLineHost.append(MB.ui.field("Tax line (Form 1120-S)", tl, { hint: MB.chart.DISCLAIMER }));
    };
    type.addEventListener("change", () => { f.type = type.value; f.subtype = SUBTYPES[f.type][0][0]; f.taxCategory = ""; f.taxLine = ""; drawSub(); });
    code.addEventListener("input", () => { f.code = code.value.trim(); errCode.textContent = ""; code.classList.remove("invalid"); });
    name.addEventListener("input", () => { f.name = name.value; errName.textContent = ""; name.classList.remove("invalid"); });
    desc.addEventListener("input", () => { f.description = desc.value; });
    drawSub();
    const body = h("div.stack");
    if (!add) body.append(h("div.row.wrap", MB.ui.chip(TYPE_ONE[l.type], { color: MB.store.ledgerColor(l) }), system ? MB.ui.chip("System", { kind: "rule" }) : null, l.archived ? MB.ui.chip("Archived") : null, locked ? MB.ui.chip("Locked", { kind: "warn" }) : null));
    if (ro) body.append(MB.ui.callout("info", "Read-only", RO_TEXT));
    else if (locked) body.append(MB.ui.callout("warn", "Locked: this category has activity in a closed period", "You can still rename it and edit its description. Its type, subtype and tax mapping stay fixed so closed months don't change. To move amounts, post a correcting entry."));
    else if (l?.accountId) body.append(MB.ui.callout("info", "Linked to a bank or card account", `This is the ledger for ${U.esc(S().account(l.accountId)?.name || "an account")}. Rename it in Accounts or here; its type can't change.`));
    else if (system) body.append(MB.ui.callout("info", "System category", "Maslow relies on this category. It can be renamed but not retyped or archived."));
    body.append(h("div.form-grid",
      h("div.field", h("label", { for: code.id || (code.id = U.uid("f")) }, "Code"), code, add ? h("span.hint", "4 to 6 digits. It can't change later.") : h("span.hint", "Codes are fixed once created."), errCode),
      h("div.field", h("label", { for: name.id || (name.id = U.uid("f")) }, "Name"), name, errName),
      MB.ui.field("Type", type, structLocked && !add ? { hint: "Fixed for this category." } : {}), subHost, taxCatHost, taxLineHost,
      MB.ui.field("Description", desc, { span2: true })));
    if (!add) {
      const bal = LG().balance(l.id, { to: U.today() });
      const yr = U.today().slice(0, 4);
      const act = LG().balance(l.id, { from: `${yr}-01-01`, to: U.today() });
      body.append(h("dl.kv.coa-facts", h("dt", "Balance today"), h("dd.num", money(bal)), h("dt", `Activity in ${yr}`), h("dd.num", money(act)), h("dt", "Normal side"), h("dd", S().normal(l) > 0 ? "Debit" : "Credit"), h("dt", "Status"), h("dd", l.archived ? "Archived" : "Active")),
        h("div.row.wrap", MB.ui.btn("See its general ledger", { sm: true, kind: "ghost", icon: "arrow", onClick: () => { sh.close(); go("reports-gl", { ledgerId: l.id }); } })));
      const why = archiveBlock(l);
      if (!ro && !l.archived) body.append(h("div.coa-archive", h("div", h("b", "Archive"), h("small.muted", why || "It leaves the pickers; reports keep its history. There's no unarchive, but you can Undo right after.")),
        MB.ui.btn(`Archive ${l.code}`, { sm: true, kind: "danger", icon: "archive", disabled: !!why, onClick: () => {
          if (S().act(`Archived ${l.code} ${l.name}`, (data) => { const x = data.ledgers.find((y) => y.id === l.id); const w = archiveBlock(x); if (w) S().fail("LEDGER_ARCHIVE", w); x.archived = true; return true; }, `Archived ${l.code} ${l.name}`)) sh.close();
        } })));
    }
    const save = () => {
      let bad = false;
      if (add) {
        if (!f.code) { errCode.textContent = "Enter a code."; bad = true; }
        else if (!/^\d{4,6}$/.test(f.code)) { errCode.textContent = "Use 4 to 6 digits."; bad = true; }
        else if (S().ledgerByCode(f.code)) { errCode.textContent = `${f.code} is already ${S().ledgerByCode(f.code).name}.`; bad = true; }
        if (bad) code.classList.add("invalid");
      }
      if (!f.name.trim()) { errName.textContent = "Enter a name."; name.classList.add("invalid"); bad = true; }
      if (bad) return;
      const rec = { name: f.name.trim(), description: f.description.trim() };
      if (!structLocked || add) Object.assign(rec, { type: f.type, subtype: f.subtype, taxCategory: f.taxCategory || null, taxLine: f.taxLine || null });
      const ok = add
        ? S().act(`Added category ${f.code} ${rec.name}`, (data) => {
          if (data.ledgers.some((x) => x.code === f.code)) S().fail("LEDGER_EXISTS", `Code ${f.code} is already in use.`);
          const id = data.ledgers.some((x) => x.id === `l_${f.code}`) ? U.uid("l") : `l_${f.code}`;
          data.ledgers.push({ id, code: f.code, ...rec, system: false, archived: false });
          return true;
        }, "Category added")
        : S().act(`Saved category ${l.code} ${rec.name}`, (data) => {
          const x = data.ledgers.find((y) => y.id === l.id);
          const changes = ["type", "subtype", "taxCategory", "taxLine"].some((k) => k in rec && (rec[k] || null) !== (x[k] || null));
          if (changes && closedActivity().has(l.id)) S().fail("LEDGER_LOCKED", "Locked: this category has activity in a closed period. Only its name and description can change.");
          Object.assign(x, rec);
          return true;
        }, "Category saved");
      if (ok) sh.close();
    };
    const sh = MB.ui.sheet({ title: add ? "Add category" : `${l.code} ${l.name}`, sub: add ? "A new ledger in your chart of accounts." : `${TYPE_ONE[l.type]} · ${subtypeLabel(l)}`, body,
      foot: (api) => (ro ? [MB.ui.btn("Close", { onClick: () => api.close() })] : [MB.ui.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), MB.ui.btn(add ? "Add category" : "Save", { kind: "primary", onClick: save })]) });
    if (add) setTimeout(() => code.focus(), 60);
    return sh;
  }

  /* ---- CSV import with preview */
  function parseCsv(text) {
    const rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
      if (c === '"') q = true;
      else if (c === ",") { row.push(cell); cell = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim()));
  }
  const SAMPLE_CSV = toCsv([["code", "name", "type", "subtype", "tax_category", "tax_line", "description"],
    ["60450", "Design Software", "expense", "operating", "software", "19", "Figma, fonts and similar tools"],
    ["40300", "Licensing Revenue", "income", "operating", "gross-receipts", "1a", "Image and type licensing"],
    ["13100", "Security Deposits", "asset", "current", "other-current-assets", "L-6", "Office deposit"],
    ["61450", "Phone", "expense", "operating", "utilities", "19", ""]]);
  function checkImport(rows) {
    if (!rows.length) return { error: "The file is empty." };
    const head = rows[0].map((x) => x.trim().toLowerCase().replace(/\s+/g, "_"));
    const col = (k) => head.indexOf(k);
    if (col("code") < 0 || col("name") < 0 || col("type") < 0) return { error: "The first row needs at least these columns: code, name, type." };
    const seen = new Set();
    const TYPE_ALIAS = { revenue: "income", expenses: "expense", assets: "asset", liabilities: "liability" };
    const items = rows.slice(1).map((r, i) => {
      const g = (k) => (col(k) > -1 ? (r[col(k)] || "").trim() : "");
      const typ = TYPE_ALIAS[g("type").toLowerCase()] || g("type").toLowerCase();
      const it = { line: i + 2, code: g("code"), name: g("name"), type: typ, subtype: g("subtype").toLowerCase(), taxCategory: g("tax_category"), taxLine: g("tax_line"), description: g("description"), problems: [], notes: [] };
      if (!/^\d{4,6}$/.test(it.code)) it.problems.push("Code must be 4 to 6 digits");
      else if (S().ledgerByCode(it.code)) it.problems.push(`Code is already ${S().ledgerByCode(it.code).name}`);
      else if (seen.has(it.code)) it.problems.push("Code appears twice in the file");
      seen.add(it.code);
      if (!it.name) it.problems.push("Name is missing");
      if (!TYPE_ORDER.includes(it.type)) it.problems.push("Type must be asset, liability, equity, income or expense");
      else if (!it.subtype || !SUBTYPES[it.type].some(([k]) => k === it.subtype)) { if (it.subtype) it.notes.push(`Unknown subtype “${it.subtype}”, using ${SUBTYPES[it.type][0][1]}`); it.subtype = SUBTYPES[it.type][0][0]; }
      if (it.taxLine && !MB.chart.F1120S[it.taxLine]) { it.notes.push(`Unknown tax line “${it.taxLine}”, left blank`); it.taxLine = ""; }
      return it;
    });
    return { items };
  }
  function importSheet() {
    if (readOnly()) { MB.ui.toast(RO_TEXT, { kind: "err" }); return; }
    let result = null, addBtn;
    const preview = h("div.coa-preview");
    const ta = h("textarea.textarea.coa-paste", { placeholder: "Or paste CSV here: code,name,type,subtype,tax_category,tax_line,description", "aria-label": "CSV text", rows: 5 });
    const file = h("input", { type: "file", accept: ".csv,text/csv", "aria-label": "Choose a CSV file" });
    const show = (text) => {
      const parsed = checkImport(parseCsv(text));
      result = parsed;
      preview.innerHTML = "";
      if (parsed.error) { preview.append(MB.ui.callout("err", "Can't read this file", U.esc(parsed.error))); addBtn.disabled = true; return; }
      const ok = parsed.items.filter((x) => !x.problems.length);
      const t = h("table.t");
      t.innerHTML = `<thead><tr><th>Row</th><th>Code</th><th>Name</th><th>Type</th><th>Subtype</th><th>Tax line</th><th>Status</th></tr></thead>`;
      t.append(h("tbody", ...parsed.items.map((x) => h(`tr${x.problems.length ? ".coa-bad" : ""}`, h("td.faint", String(x.line)), h("td.num-code", x.code), h("td", x.name), h("td", TYPE_ONE[x.type] || x.type || "—"), h("td.muted", x.problems.length && !SUBTYPES[x.type] ? "—" : subtypeLabel(x)), h("td", x.taxLine || "—"),
        h("td", x.problems.length ? h("span.coa-status.is-bad", x.problems.join(". ")) : h("span.coa-status", x.notes.length ? `Ready · ${x.notes.join(". ")}` : "Ready"))))));
      preview.append(h("p.small", h("b", `${ok.length} ready`), parsed.items.length - ok.length ? h("span.muted", ` · ${parsed.items.length - ok.length} with problems (they won't be added)`) : null), h("div.table-wrap", t));
      addBtn.disabled = !ok.length;
      addBtn.lastElementChild.textContent = ok.length ? `Add ${ok.length} categor${ok.length === 1 ? "y" : "ies"}` : "Add categories";
    };
    file.addEventListener("change", () => { const fl = file.files?.[0]; if (!fl) return; const r = new FileReader(); r.onload = () => { ta.value = String(r.result); show(ta.value); }; r.readAsText(fl); });
    ta.addEventListener("input", U.debounce(() => (ta.value.trim() ? show(ta.value) : (preview.innerHTML = "", (addBtn.disabled = true))), 200));
    const sample = h("button.link", { type: "button", onclick: () => download("categories-sample.csv", SAMPLE_CSV) }, "Download the sample file");
    const useSample = h("button.link", { type: "button", onclick: () => { ta.value = SAMPLE_CSV; show(SAMPLE_CSV); } }, "try it with the sample");
    const sh = MB.ui.sheet({ title: "Import categories from CSV", sub: "Preview every row before anything is added. Nothing leaves this computer.", wide: true,
      body: h("div.stack",
        h("ol.rpt-steps", h("li", sample, " to see the columns: code, name, type, subtype, tax_category, tax_line, description."), h("li", "Fill it in from QuickBooks, Xero or your accountant's list, then choose it below, or ", useSample, "."), h("li", "Check the preview. Rows with problems are skipped.")),
        h("label.coa-file", h("span", { html: icon("upload") }), h("span", "Choose a CSV file"), file), ta, preview),
      foot: (api) => [MB.ui.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), (addBtn = MB.ui.btn("Add categories", { kind: "primary", disabled: true, onClick: () => {
        const ok = (result?.items || []).filter((x) => !x.problems.length);
        if (!ok.length) return;
        if (S().act(`Imported ${ok.length} categories from CSV`, (data) => {
          for (const x of ok) {
            if (data.ledgers.some((y) => y.code === x.code)) S().fail("LEDGER_EXISTS", `Code ${x.code} is already in use.`);
            data.ledgers.push({ id: data.ledgers.some((y) => y.id === `l_${x.code}`) ? U.uid("l") : `l_${x.code}`, code: x.code, name: x.name, type: x.type, subtype: x.subtype, taxCategory: x.taxCategory || null, taxLine: x.taxLine || null, description: x.description, system: false, archived: false });
          }
          return true;
        }, `Added ${ok.length} categor${ok.length === 1 ? "y" : "ies"}`)) api.close();
      } }))] });
    return sh;
  }

  function renderChart(view, params) {
    const wantNew = params.new; delete params.new;
    const wantId = params.ledgerId; delete params.ledgerId;
    const ro = readOnly();
    const all = S().ledgers();
    const active = all.filter((l) => !l.archived);
    const arch = all.length - active.length;
    const locked = closedActivity();
    view.append(h("div.page-head", h("div", h("h1", "Chart of accounts"), h("p", `${active.length} categories${arch ? ` and ${arch} archived` : ""}. Balances are as of today, on each category's normal side.`)),
      h("div.actions", ro ? MB.ui.chip("Read-only mirror") : [MB.ui.btn("Import from CSV", { icon: "upload", onClick: () => importSheet() }), MB.ui.btn("Add category", { kind: "primary", icon: "plus", onClick: () => ledgerSheet(null, { type: st.coa.type }) })])));
    const page = h(`div.page.rpt-page${enterCls("chart")}`);
    view.append(page);
    const search = h("input.input.rpt-search", { type: "search", placeholder: "Search code, name or tax line", value: st.coa.q, "aria-label": "Search categories" });
    const archTog = MB.ui.toggle(st.coa.archived, (v) => { st.coa.archived = v; MB.app.refresh(); }, "Show archived");
    page.append(h("div.rpt-controls", { style: "--i:0" }, MB.ui.seg([{ value: "all", label: "All" }, ...TYPE_ORDER.map((t) => ({ value: t, label: TYPE_LABEL[t] }))], st.coa.type, (v) => { st.coa.type = v; MB.app.refresh(); }, { ariaLabel: "Type" }),
      h("span.spacer"), h("label.rpt-ctl", archTog, h("span.small", `Show archived${arch ? ` (${arch})` : ""}`)), search));
    const year = U.today().slice(0, 4);
    const host = h("div.stack.coa-groups", { style: "--i:1" });
    for (const t of TYPE_ORDER) {
      if (st.coa.type !== "all" && st.coa.type !== t) continue;
      const ls = all.filter((l) => l.type === t && (st.coa.archived || !l.archived)).sort(byCode);
      if (!ls.length) continue;
      const card = h("div.card.data.coa-group");
      const tbl = h("table.t.coa-t");
      tbl.innerHTML = `<thead><tr><th>Code</th><th>Name</th><th>Subtype</th><th>Tax line</th><th class="num">Balance</th></tr></thead>`;
      const tb = h("tbody");
      for (const l of ls) {
        const bal = LG().balance(l.id, { to: U.today() });
        const tl = LG().taxLine(l, year).line;
        const q = `${l.code} ${l.name} ${subtypeLabel(l)} ${tl || ""} ${tl ? MB.chart.F1120S[tl] || "" : ""} ${l.description || ""}`.toLowerCase();
        tb.append(h(`tr.clickable${l.archived ? ".coa-archived" : ""}`, { tabindex: "0", "data-q": q, onclick: () => ledgerSheet(l), onkeydown: (e) => { if (e.key === "Enter") ledgerSheet(l); } },
          h("td.num-code.faint", l.code),
          h("td.coa-name", h("span.dot", { style: `--c:${MB.store.ledgerColor(l)}` }), h("b", l.name), l.system ? MB.ui.chip("System", { kind: "rule" }) : null, l.archived ? MB.ui.chip("Archived") : null, locked.has(l.id) ? h("span.rpt-lock", { title: "Has activity in a closed period: structure locked", html: icon("lock") }) : null, l.description ? h("small.faint.coa-desc", l.description) : null),
          h("td.muted", subtypeLabel(l)),
          h("td", tl ? h("span.coa-tax", { title: MB.chart.F1120S[tl] || "" }, tl, h("small.faint", ` ${(MB.chart.F1120S[tl] || "").replace(/^Schedule [KL]( line [0-9a-z]+)? · /, "")}`)) : h("span.faint", "—")),
          h(`td.num${bal < 0 ? ".neg" : ""}`, bal ? money(bal) : h("span.faint", "—"))));
      }
      tbl.append(tb);
      const total = U.sum(ls, (l) => LG().balance(l.id, { to: U.today() }));
      card.append(h("div.card-head", h("h3", TYPE_LABEL[t]), h("small.faint", `${ls.length}`), h("span.spacer"), t === "income" || t === "expense" ? h("small.faint", "Activity since books start") : h("small.num.muted", money(total)),
        ro ? null : MB.ui.btn("", { sm: true, kind: "ghost", icon: "plus", title: `Add ${TYPE_ONE[t].toLowerCase()} category`, onClick: () => ledgerSheet(null, { type: t }) })), h("div.table-wrap", tbl));
      host.append(card);
    }
    if (!host.childNodes.length) host.append(h("div.card.data", MB.ui.empty({ title: "No categories of this type", text: "Add one, or show archived categories.", action: ro ? null : MB.ui.btn("Add category", { kind: "primary", icon: "plus", onClick: () => ledgerSheet(null, { type: st.coa.type }) }) })));
    const noHits = h("div.card.data", { hidden: true }, MB.ui.empty({ title: "No categories match", text: "Try a code, part of a name, or a tax line like 19.", orb: false }));
    host.append(noHits);
    page.append(host, h("p.xs.faint", { style: "--i:2" }, "Click a category to rename or edit it. A lock means it has activity in a closed month, so only its name and description can change."));
    const apply = () => {
      const q = st.coa.q.trim().toLowerCase();
      let any = false;
      host.querySelectorAll(".coa-group").forEach((g) => { let n = 0; g.querySelectorAll("tr[data-q]").forEach((tr) => { const hit = !q || tr.dataset.q.includes(q); tr.hidden = !hit; if (hit) n++; }); g.hidden = !n; if (n) any = true; });
      noHits.hidden = any || !host.querySelector(".coa-group");
    };
    search.addEventListener("input", () => { st.coa.q = search.value; apply(); });
    apply();
    setTimeout(() => { if (wantNew) ledgerSheet(null, { type: st.coa.type }); else if (wantId && S().ledger(wantId)) ledgerSheet(S().ledger(wantId)); }, 30);
  }
  MB.screen("chart", { title: "Chart of accounts", icon: "tree", render: (v, p) => renderChart(v, p) });
})();
