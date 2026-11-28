/* Maslow Books prototype — Money screens: Inbox, Transactions (+ entry panel), Mercury comparison, Receipts.
   Owned by the Money builder. Reads and writes only through MB.store; one decision = one mutate = one Undo. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { $, $$, h, esc, icon, money, fmtDate } = U;
  const S = () => MB.store;
  const UI = () => MB.ui;
  const go = (r, p) => MB.app.go(r, p);

  /* =================================================================== Shared helpers */
  const L = (id) => S().ledger(id);
  const isBS = (l) => !!l && ["asset", "liability", "equity"].includes(l.type);
  const firstOpenDay = () => { const c = S().company(); return c?.closedThrough ? U.addDays(c.closedThrough, 1) : c?.booksStart || U.today(); };
  const acctShort = (a) => (a ? `${a.kind === "creditCard" ? "Card" : a.kind === "checking" ? "Checking" : a.kind === "savings" ? "Savings" : a.name}${a.mask ? ` ··${a.mask}` : ""}` : "Journal");
  const acctName = (a) => (a ? `${a.name}${a.mask ? ` ··${a.mask}` : ""}` : "Journal");
  const ek = (e) => `${e.payee || e.desc || "entry"} (${fmtDate(e.date)})`;
  const ro = () => S().isReadOnly();
  const coId = () => S().company()?.id;
  const amtCls = (c) => (c > 0 ? "pos" : c < 0 ? "neg" : "");
  const okAmt = (v) => /^\$?[\d,]*\.?\d{0,2}$/.test(String(v).trim()) && U.parseMoney(v) > 0;

  /** Dialog foot as a fragment (works with any core version). */
  const frag = (...nodes) => { const f = document.createDocumentFragment(); nodes.flat().filter(Boolean).forEach((n) => f.append(n)); return f; };
  const METHOD = {
    auto: { label: "Auto", kind: "rule" }, rule: { label: "Rule", kind: "rule" }, ai: { label: "AI", kind: "ai" }, manual: { label: "Manual", kind: "" },
    matched: { label: "Matched", kind: "ok" }, uncategorized: { label: "Uncategorized", kind: "warn" },
  };
  const METHOD_ORDER = ["auto", "rule", "ai", "manual", "matched", "uncategorized"];
  function methodOf(e) {
    if (e.accountId && S().isUncategorized(e)) return "uncategorized";
    if (!e.accountId) return "manual";
    return !e.method || e.method === "uncategorized" ? "auto" : e.method;
  }
  function methodBadge(e) {
    const m = methodOf(e);
    const meta = METHOD[m] || METHOD.auto;
    const label = m === "ai" ? aiName() : meta.label;
    return h(`span.mb-badge${meta.kind ? `.k-${meta.kind}` : ""}`, { title: `Categorized by: ${label}` }, label);
  }
  const srcLabel = (e) => (e.source === "csv" ? (S().account(e.accountId)?.kind === "creditCard" ? "Card statement" : "Statement import") : e.source === "pdf" ? "PDF statement" : e.source === "mercury" ? "Mercury" : "Entered by hand");
  const aiName = () => MB.ai.providerFor("categories")?.name || "AI";

  function catLabel(e) {
    const c = S().categoryOf(e);
    if (c.split) return { text: `Split (${c.lines.length})`, color: "var(--m-tan)", split: true };
    if (!c.ledger) return { text: "No category", color: "var(--text-3)" };
    return { text: c.ledger.subtype === "uncategorized" ? "Uncategorized" : c.ledger.name, color: S().ledgerColor(c.ledger), uncategorized: c.ledger.subtype === "uncategorized", ledger: c.ledger };
  }
  function catChip(text, color, extra = "") {
    const el = h(`span.chip.mb-cat${extra ? `.${extra}` : ""}`);
    el.innerHTML = `<span class="dot" style="--c:${color}"></span><span>${esc(text)}</span>`;
    return el;
  }

  /** What the inbox would do for an unreviewed transaction. current=true means it's already categorized and only needs your OK. */
  function proposal(e) {
    if (!e?.accountId) return null;
    const unc = S().isUncategorized(e);
    if (!unc) {
      if (e.reviewed) return null;
      const c = S().categoryOf(e);
      const m = methodOf(e);
      const by = m === "rule" ? "Rule" : m === "ai" ? e.suggestion?.by || aiName() : m === "matched" ? "Matched" : m === "manual" ? "You" : "Auto";
      return { current: true, split: c.split, ledgerId: c.split ? null : c.ledger?.id, by, confidence: e.confidence ?? (m === "rule" || m === "matched" ? 1 : null), why: e.why?.text || (m === "rule" ? "Categorized by a rule." : "Categorized on import."), ruleId: e.why?.ruleId };
    }
    const r = S().ruleFor(e);
    if (r) return { ledgerId: r.ledgerId, by: "Rule", confidence: 1, why: `Rule: ${r.name} (matched '${r.contains[0]}')`, ruleId: r.id };
    if (e.suggestion?.ledgerId) return { ...e.suggestion };
    return null;
  }
  const propKind = (p) => (!p ? "none" : p.by === "Rule" ? "rule" : "ai");
  const byMethod = (p) => (p.by === "Rule" ? "rule" : p.by === "Invoice match" || p.by === "Matched" ? "matched" : p.by === "Vendor memory" || p.by === "Auto" ? "auto" : p.by === "You" ? "manual" : "ai");

  /** Mutation fn: accept a proposal (categorize + mark reviewed). */
  function acceptFn(entryId, p) {
    return (data) => {
      const x = data.entries.find((y) => y.id === entryId);
      if (!x) return;
      if (p.current) { x.reviewed = true; return; }
      S().setCategory(entryId, p.ledgerId, { method: byMethod(p), why: { text: p.why, ruleId: p.ruleId } })(data);
      x.confidence = p.confidence ?? null;
      if (p.ruleId) { const r = data.rules.find((y) => y.id === p.ruleId); if (r) { r.hits = (r.hits || 0) + 1; r.lastApplied = x.date; } }
    };
  }

  /* ---- Toasts: one live Undo at a time (the core's Z always undoes the newest change) */
  let lastUndo = null;
  function say(text, opts = {}) {
    if (opts.undo) lastUndo?.close();
    const t = UI().toast(text, opts);
    if (opts.undo) lastUndo = t;
    return t;
  }
  function act(label, fn, text, opts = {}) {
    try {
      const r = S().mutate(label, fn);
      say(text || label, { undo: () => S().undo(), ...opts });
      return r ?? true;
    } catch (e) { S().report(e); return undefined; }
  }

  /* ---- Rules */
  const ruleTerm = (e) => S().norm(e.payee || e.desc).split(" ").filter(Boolean).slice(0, 3).join(" ");
  function newRule(data, { name, contains, direction = "any", ledgerId, accountId = null, min = null, max = null, from = "entry" }) {
    const pr = Math.max(0, ...data.rules.map((r) => r.priority || 0)) + 10;
    const r = { id: U.uid("r"), name, contains, direction, accountId, min, max, ledgerId, priority: pr, enabled: true, hits: 0, lastApplied: null, createdFrom: from };
    data.rules.push(r);
    return r;
  }
  /** Toast action offered after a manual category change. */
  function ruleOffer(e, ledgerId) {
    if (ro() || !e?.accountId) return null;
    const term = ruleTerm(e);
    const l = L(ledgerId);
    if (!term || !l) return null;
    if (S().rules().some((r) => r.ledgerId === ledgerId && r.contains.some((c) => S().norm(c) === term))) return null;
    return {
      label: `Create a rule for '${term}' → ${l.name}`,
      run: () => {
        try {
          const r = S().mutate(`Created rule ${term} → ${l.name}`, (data) => newRule(data, { name: e.payee || term, contains: [term], direction: e.amount > 0 ? "in" : "out", ledgerId }));
          say(`Rule saved: ${r.name}. New ${e.payee || term} transactions will be suggested as ${l.name}.`, { undo: () => S().undo(), action: { label: "Open rules", run: () => go("rules") } });
        } catch (err) { S().report(err); }
      },
    };
  }
  /** Set one category by hand, with Undo and the rule offer. */
  function categorize(e, ledgerId, { extra, label } = {}) {
    const l = L(ledgerId);
    if (!l) return;
    if (S().isLocked(e.date)) { say("This entry is in a closed period and can't be changed. Post a correcting entry instead.", { kind: "err" }); return; }
    try {
      S().mutate(label || `Categorized ${ek(e)} as ${l.name}`, (data) => { S().setCategory(e.id, ledgerId, { method: "manual" })(data); extra?.(data); });
      say(`Filed ${e.payee || "it"} under ${l.name}`, { undo: () => S().undo(), action: ruleOffer(e, ledgerId) || undefined });
    } catch (err) { S().report(err); }
  }

  /** Rule dialog ("Make a rule"). choices: [{label, ledgerId}] for "Categorize as" radios. */
  function ruleDialog({ entry, choices, contains, name, direction, ids } = {}) {
    if (ro()) return;
    const term = contains || (entry ? ruleTerm(entry) : "");
    let ledgerId = choices?.[0]?.ledgerId || (entry && !S().isUncategorized(entry) ? S().categoryOf(entry).ledger?.id : null) || null;
    const nameIn = UI().input({ value: name || entry?.payee || term, "aria-label": "Rule name" });
    const termIn = UI().input({ value: term, "aria-label": "Description contains", placeholder: "e.g. BLUEBIRD OFFICE" });
    const dirSel = UI().select([{ value: "any", label: "Money in or out" }, { value: "out", label: "Money out" }, { value: "in", label: "Money in" }], direction || (entry ? (entry.amount > 0 ? "in" : "out") : "any"));
    const termErr = h("span.error", { hidden: true }, "Add at least one word to match, like BLUEBIRD.");
    const catHost = h("div");
    const preview = h("p.small.muted");
    const draft = () => ({ name: nameIn.value.trim() || termIn.value.trim(), contains: termIn.value.split(",").map((s) => s.trim()).filter(Boolean), direction: dirSel.value, ledgerId, enabled: true, accountId: null, min: null, max: null });
    const matches = () => { const r = draft(); return r.contains.length && ledgerId ? S().rulePreview(r) : []; };
    function drawCat() {
      catHost.innerHTML = "";
      if (choices?.length) {
        const g = h("div.radio-cards");
        choices.forEach((c, i) => {
          const rb = h("input", { type: "radio", name: "mb-rule-cat", checked: i === 0 || c.ledgerId === ledgerId ? true : null });
          rb.addEventListener("change", () => { ledgerId = c.ledgerId; sync(); });
          g.append(h("label.radio-card", rb, h("div", h("b", c.label), h("small", L(c.ledgerId)?.name || ""))));
        });
        catHost.append(UI().field("Categorize as", g));
      } else {
        const b = h("button.btn.mb-catbtn", { type: "button", onclick: () => catPicker(b, { entry, onPick: (l) => { ledgerId = l.id; drawCat(); sync(); } }) });
        b.innerHTML = ledgerId ? `<span class="dot" style="--c:${S().ledgerColor(L(ledgerId))}"></span>${esc(L(ledgerId).name)}` : "Choose a category";
        catHost.append(UI().field("Then categorize as", b));
      }
    }
    const saveBtn = UI().btn("Save rule", { kind: "primary", onClick: () => save(false) });
    const applyBtn = UI().btn("Save and apply", { onClick: () => save(true) });
    function sync() {
      const bad = !draft().contains.length;
      termErr.hidden = !bad; termIn.classList.toggle("invalid", bad);
      const n = matches().length;
      preview.textContent = !ledgerId ? "Choose a category to see what this rule would match." : `Matches ${n} unreviewed, uncategorized transaction${n === 1 ? "" : "s"}. Rules never touch reviewed or closed-period entries.`;
      saveBtn.disabled = bad || !ledgerId;
      applyBtn.disabled = bad || !ledgerId || !n;
      applyBtn.lastChild.textContent = n ? `Save and apply to those ${n}` : "Save and apply";
    }
    [nameIn, termIn].forEach((x) => x.addEventListener("input", sync));
    dirSel.addEventListener("change", sync);
    function save(apply) {
      const r0 = draft();
      if (!r0.contains.length || !ledgerId) { sync(); return; }
      const hits = apply ? matches().map((e) => e.id) : [];
      try {
        S().mutate(`Created rule ${r0.name}${hits.length ? ` and applied it to ${hits.length}` : ""}`, (data) => {
          const r = newRule(data, { ...r0, from: ids ? "selection" : "entry" });
          for (const id of hits) {
            const x = data.entries.find((y) => y.id === id);
            if (!x || S().isLocked(x.date)) continue;
            const src = data.accounts.find((a) => a.id === x.accountId).ledgerId;
            x.lines = [{ ledgerId: src, amount: x.amount }, { ledgerId: r.ledgerId, amount: -x.amount }];
            x.method = "rule"; x.confidence = 1; x.why = { text: `Rule: ${r.name} (matched '${r.contains[0]}')`, ruleId: r.id }; x.suggestion = null;
            r.hits++; r.lastApplied = x.date;
          }
        });
        d.close();
        say(`Rule saved: ${r0.name}${hits.length ? `. Applied to ${hits.length}; they're waiting in your inbox to review.` : ""}`, { undo: () => S().undo(), action: { label: "Open rules", run: () => go("rules") } });
      } catch (err) { S().report(err); }
    }
    const d = UI().dialog({
      title: "Make a rule",
      body: h("div.stack", h("p.muted", "If a transaction's description contains these words, suggest this category. Rule results still wait for your review."),
        h("div.form-grid", UI().field("Rule name", nameIn), UI().field("Direction", dirSel), h("div.field.span-2", h("label", { for: termIn.id || (termIn.id = U.uid("f")) }, "Description contains"), termIn, h("span.hint", "Separate several words with commas. Any one of them matches."), termErr)),
        catHost, preview),
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), applyBtn, saveBtn),
    });
    drawCat(); sync();
    return d;
  }

  /* ---- Category picker with 1–9 quick keys (used by inbox, grid, panel, split editor) */
  function quickPicks(entry, suggested = []) {
    const dirIn = entry ? entry.amount > 0 : null;
    const counts = new Map();
    for (const e of S().entries()) {
      if (!e.accountId || (dirIn != null && e.amount > 0 !== dirIn)) continue;
      for (const ln of S().categoryLines(e)) { const l = L(ln.ledgerId); if (l && l.subtype !== "uncategorized" && l.subtype !== "clearing") counts.set(l.id, (counts.get(l.id) || 0) + 1); }
    }
    const freq = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    return [...new Set([...suggested.filter(Boolean), ...freq])].filter((id) => L(id) && !L(id).archived).slice(0, 9);
  }
  function catPicker(anchor, { entry, suggested = [], onPick, title = "Find a category" } = {}) {
    const TYPE = { asset: "Assets", liability: "Liabilities", equity: "Equity", income: "Income", expense: "Expenses" };
    const srcLedger = entry?.accountId ? S().account(entry.accountId)?.ledgerId : null;
    const all = S().ledgers().filter((l) => !l.archived && l.id !== srcLedger && l.subtype !== "bank-parent" && l.subtype !== "card-parent" && l.subtype !== "loan-parent");
    const quick = quickPicks(entry, suggested);
    let hl = 0, shown = [];
    return UI().popover(anchor, (api) => {
      const wrap = h("div.mb-picker");
      const input = h("input.input.picker-search", { placeholder: `${title} · 1–9 for quick picks`, "aria-label": title, autocomplete: "off" });
      const list = h("div", { role: "listbox", "aria-label": "Categories" });
      wrap.append(input, list);
      const pick = (l) => { api.close(); onPick?.(l); };
      const draw = () => {
        const q = input.value.trim().toLowerCase();
        list.innerHTML = "";
        shown = [];
        const add = (l, num, group) => {
          const i = shown.length;
          shown.push(l);
          const b = h(`button${i === hl ? ".is-hl" : ""}`, { type: "button", role: "option", "aria-selected": i === hl, onclick: () => pick(l) });
          b.innerHTML = `<span class="dot mb-dot" style="--c:${S().ledgerColor(l)}"></span><span>${esc(l.name)}</span>${num ? `<kbd>${num}</kbd>` : `<small class="faint">${esc(l.code)}</small>`}`;
          list.append(b);
        };
        if (!q) {
          if (quick.length) { list.append(h("div.menu-label", suggested.length ? "Suggested and frequent" : "Frequent")); quick.forEach((id, i) => add(L(id), i + 1)); }
          let g = null;
          for (const type of ["income", "expense", "asset", "liability", "equity"]) for (const l of all.filter((x) => x.type === type && !quick.includes(x.id))) { if (g !== type) { g = type; list.append(h("div.menu-label", TYPE[type])); } add(l); }
        } else {
          const m = all.filter((l) => l.code.startsWith(q) || l.name.toLowerCase().includes(q));
          if (!m.length) list.append(h("div.menu-label", "No matching categories"));
          m.forEach((l) => add(l));
        }
        list.querySelector(".is-hl")?.scrollIntoView({ block: "nearest" });
      };
      input.addEventListener("input", () => { hl = 0; draw(); });
      input.addEventListener("keydown", (e) => {
        if (/^[1-9]$/.test(e.key) && !input.value && quick[Number(e.key) - 1]) { e.preventDefault(); pick(L(quick[Number(e.key) - 1])); return; }
        if (e.key === "ArrowDown") { e.preventDefault(); hl = (hl + 1) % Math.max(1, shown.length); draw(); }
        if (e.key === "ArrowUp") { e.preventDefault(); hl = (hl - 1 + shown.length) % Math.max(1, shown.length); draw(); }
        if (e.key === "Enter" && shown[hl]) { e.preventDefault(); pick(shown[hl]); }
      });
      draw();
      setTimeout(() => input.focus(), 20);
      return wrap;
    }, { width: 340 });
  }

  /* ---- Generated receipt image (an SVG drawn from the fields; never a real image) */
  function receiptSVG(r, { lines: showLines = true } = {}) {
    const total = r.total || 0, tax = r.tax || 0, sub = Math.max(0, total - tax);
    const items = [];
    if (showLines && sub) {
      const n = Math.min(3, 1 + (String(r.merchant || "").length % 3));
      let left = sub;
      for (let i = 0; i < n; i++) { const v = i === n - 1 ? left : Math.round(sub * [0.5, 0.3, 0.2][i]); left -= v; items.push(v); }
    }
    const zig = Array.from({ length: 13 }, (_, i) => `${i * 10},${i % 2 ? 196 : 190}`).join(" ");
    const name = esc((r.merchant || "Receipt").toUpperCase().slice(0, 18));
    const row = (y, a, b, cls = "") => `<text x="12" y="${y}" class="rc-t ${cls}">${a}</text><text x="108" y="${y}" class="rc-t ${cls}" text-anchor="end">${b}</text>`;
    let y = 74;
    const body = items.map((v, i) => { const s = row(y, ["Item", "Service", "Extra"][i], money(v)); y += 14; return s; }).join("");
    return `<svg class="mb-rcpt" viewBox="0 0 120 200" role="img" aria-label="Receipt from ${esc(r.merchant || "unknown")}, ${r.total ? money(r.total) : "total not entered"}">
      <polygon class="rc-paper" points="0,0 120,0 120,190 ${zig.split(" ").reverse().join(" ")} 0,190"/>
      <rect x="40" y="12" width="40" height="8" rx="4" class="rc-logo"/>
      <text x="60" y="36" text-anchor="middle" class="rc-t rc-b">${name}</text>
      <text x="60" y="50" text-anchor="middle" class="rc-t rc-s">${r.date ? esc(fmtDate(r.date, { year: true })) : "Date not read"}</text>
      <line x1="12" x2="108" y1="60" y2="60" class="rc-rule"/>
      ${body}
      <line x1="12" x2="108" y1="${y - 4}" y2="${y - 4}" class="rc-rule"/>
      ${row(y + 10, "Tax", tax ? money(tax) : "—", "rc-s")}
      ${row(y + 28, "TOTAL", total ? money(total) : "—", "rc-b")}
      <g class="rc-bars">${Array.from({ length: 22 }, (_, i) => `<rect x="${14 + i * 4.2}" y="162" width="${(i * 7) % 3 === 0 ? 2.4 : 1.2}" height="14"/>`).join("")}</g>
    </svg>`;
  }

  /* ---- Screen plumbing: update in place on store changes, consume deep-link params once */
  let lastCo = null;
  function resetIfCompanyChanged() {
    if (lastCo === coId()) return;
    lastCo = coId();
    ib.later = []; ib.focus = null; ib.base = 0; ib.filter = "all"; ib.thinking = null;
    Object.assign(tx, txDefaults()); tx.sel.clear(); tx.staged.clear();
    rc.tab = "inbox"; rc.status = [];
    mc.show = "disagree";
  }
  function takeParams(params, keys) {
    const out = {};
    for (const k of keys) if (params && params[k] !== undefined) { out[k] = params[k]; delete params[k]; }
    return out;
  }
  function bump(sel) {
    setTimeout(() => { const b = $(sel); if (!b) return; b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); }, 0);
  }
  const keepScroll = (fn) => { const st = $("#stage")?.scrollTop || 0; fn(); if ($("#stage")) $("#stage").scrollTop = st; };
  /** Keys a screen handles should be ignored while typing, with modifiers, or when an overlay or the palette is open. */
  const keyOk = (e) => !(e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.("input, textarea, select, [contenteditable]") || $(".palette-wrap"));
  let gAt = 0;
  document.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "g" && keyOk(e)) gAt = Date.now(); }, true);
  const afterG = () => Date.now() - gAt < 900;

  /* =================================================================== INBOX */
  const ib = { later: [], focus: null, base: 0, filter: "all", thinking: null, busy: false, lastTop: null, refs: null };
  const HIDE_TXN_FOR = ["possibleDuplicate", "unmatchedDeposit", "automatedEquityCategorization"];
  const IB_FILTERS = [["all", "All"], ["txn", "Transactions"], ["task", "Cleanup"], ["ai", "AI suggestions"], ["rule", "Rule matches"]];

  /** The merged queue: core inbox() minus transactions a cleanup task already covers, with the proposal attached. */
  function ibItems() {
    const raw = S().inbox();
    const covered = new Set(raw.filter((i) => i.type === "task" && HIDE_TXN_FOR.includes(i.task.kind)).flatMap((i) => i.task.entryIds || []));
    const items = raw.filter((i) => !(i.type === "txn" && covered.has(i.id))).map((i) => (i.type === "txn" ? { ...i, p: proposal(i.entry) } : i));
    const later = ib.later.map((id) => items.find((i) => i.id === id)).filter(Boolean);
    let list = [...items.filter((i) => !ib.later.includes(i.id)), ...later];
    if (ib.focus) { const f = list.find((i) => i.id === ib.focus); if (f) list = [f, ...list.filter((i) => i !== f)]; }
    return list;
  }
  const ibMatch = (i, f = ib.filter) => f === "all" || (f === "txn" && i.type === "txn") || (f === "task" && i.type === "task") || (i.type === "txn" && !i.p?.current && propKind(i.p) === f);
  const bulkRule = (items) => items.filter((i) => i.type === "txn" && i.p && i.p.by === "Rule" && !isBS(L(i.p.ledgerId)) && !i.p.split);
  const bulkAI = (items) => items.filter((i) => i.type === "txn" && i.p && !i.p.current && i.p.by !== "Rule" && (i.p.confidence || 0) >= 0.95 && !isBS(L(i.p.ledgerId)));
  const noSuggestion = (items) => items.filter((i) => i.type === "txn" && !i.p);

  function renderInbox(view, params) {
    resetIfCompanyChanged();
    const tp = takeParams(params, ["focus"]);
    if (tp.focus) ib.focus = tp.focus;
    view.innerHTML = "";
    if (ro()) return renderInboxMirror(view);
    const items = ibItems();
    ib.base = Math.max(ib.base, items.length);
    const head = h("div.page-head");
    const title = h("div", h("h1", "Inbox"), h("p.inbox-sub"));
    const actions = h("div.actions", UI().btn("Open transactions", { kind: "ghost", icon: "list", onClick: () => go("transactions", { filter: { review: "to-review" } }) }));
    head.append(title, actions);

    const ring = h("div.inbox-ring", { "aria-hidden": "true" });
    ring.innerHTML = `<svg viewBox="0 0 44 44"><circle class="track" cx="22" cy="22" r="18"/><circle class="prog" cx="22" cy="22" r="18" stroke-dasharray="113.1" stroke-dashoffset="113.1"/></svg><i class="inbox-ring-check">${icon("check")}</i>`;
    const count = h("b.inbox-count.num", { "aria-live": "polite" });
    const countSub = h("small.faint");
    const qhead = h("div.inbox-qhead", ring, h("div", count, countSub));
    const filters = h("div.inbox-filters", { role: "group", "aria-label": "Show" });
    const qlist = h("div.inbox-qlist", { role: "list", "aria-label": "Waiting on you" });
    const queue = h("aside.inbox-queue.glass", { "aria-label": "Queue" }, qhead, filters, qlist);
    const bulk = h("div.inbox-bulk");
    const deck = h("div.inbox-deck", { "aria-live": "polite" });
    const hint = h("p.inbox-hint");
    const stage = h("section.inbox-stage", { "aria-label": "Current item" }, bulk, deck, hint);
    const grid = h("div.inbox-grid", { style: { "--i": 1 } }, queue, stage);
    const page = h("div.page.enter", grid);
    view.append(head, page);
    ib.refs = { view, sub: title.querySelector("p"), ring, count, countSub, filters, qlist, bulk, deck, hint, stage };
    ib.lastTop = null; ib.deckSig = null;
    updateInbox(true);
    requestAnimationFrame(() => requestAnimationFrame(() => setRing(items.length)));
    const onKey = (e) => inboxKey(e);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); ib.refs = null; };
  }

  function setRing(left) {
    const r = ib.refs;
    if (!r) return;
    const base = Math.max(ib.base, left, 1);
    const done = left === 0 ? 1 : (base - left) / base;
    $(".prog", r.ring).style.strokeDashoffset = String(113.1 * (1 - done));
    r.ring.classList.toggle("is-done", left === 0);
  }

  function updateInbox(first = false) {
    const r = ib.refs;
    if (!r) return;
    const all = ibItems();
    ib.base = Math.max(ib.base, all.length);
    const shown = all.filter((i) => ibMatch(i));
    const nT = all.filter((i) => i.type === "txn").length, nK = all.length - nT;
    // Header sentence
    r.sub.textContent = all.length
      ? `${all.length} ${all.length === 1 ? "thing needs" : "things need"} you: ${nT} transaction${nT === 1 ? "" : "s"} to review and ${nK} cleanup task${nK === 1 ? "" : "s"}. One decision each.`
      : "Nothing is waiting on you. New transactions and cleanup tasks land here.";
    // Count + ring
    const prev = r.count.dataset.n;
    r.count.dataset.n = all.length;
    r.count.textContent = all.length ? `${all.length} left` : "All clear";
    if (!first && prev !== String(all.length)) { r.count.classList.remove("tick"); void r.count.offsetWidth; r.count.classList.add("tick"); }
    const cleared = ib.base - all.length;
    r.countSub.textContent = all.length ? `${cleared ? `${cleared} done · ` : ""}about ${Math.max(1, Math.round(all.length * 0.25))} min` : `${cleared} cleared this session`;
    if (!first) setRing(all.length);
    // Filters
    r.filters.innerHTML = "";
    for (const [k, label] of IB_FILTERS) {
      const n = all.filter((i) => ibMatch(i, k)).length;
      r.filters.append(h("button.inbox-filter", { type: "button", "aria-pressed": String(ib.filter === k), onclick: () => { ib.filter = k; ib.focus = null; updateInbox(); } }, label, h("span.num", String(n))));
    }
    // Queue list
    r.qlist.innerHTML = "";
    if (!shown.length && all.length) r.qlist.append(h("p.small.faint.inbox-qempty", "Nothing in this view. ", h("button.link", { type: "button", onclick: () => { ib.filter = "all"; updateInbox(); } }, "Show everything")));
    shown.slice(0, 60).forEach((i, n) => r.qlist.append(queueRow(i, n === 0)));
    if (shown.length > 60) r.qlist.append(h("p.small.faint.inbox-qempty", `and ${shown.length - 60} more`));
    // Bulk actions
    drawBulk(all);
    // Deck
    drawDeck(shown, all);
  }

  function queueRow(i, isTop) {
    const isTxn = i.type === "txn";
    const e = i.entry, t = i.task;
    const meta = !isTxn ? S().taskMeta(t.kind) : null;
    const b = h("button.inbox-qitem", { type: "button", role: "listitem", "aria-current": isTop ? "true" : null, "data-id": i.id,
      onclick: () => { ib.focus = i.id; ib.later = ib.later.filter((x) => x !== i.id); updateInbox(); } });
    if (isTxn) {
      b.append(UI().monoAvatar(e.payee || "?"), h("span.inbox-qname", e.payee || e.desc), h(`span.num.${amtCls(e.amount)}`, money(e.amount, { dp: Math.abs(e.amount) % 100 ? 2 : 0 })));
      const p = i.p;
      if (p) b.append(h(`i.inbox-qtag.k-${p.current ? "ok" : propKind(p)}`, { title: p.current ? "Already categorized; needs your OK" : p.by }));
    } else {
      const ic = h(`span.inbox-qicon.t-${meta.tone}`, { "aria-hidden": "true", html: icon(meta.icon) });
      const e0 = t.entryIds?.[0] ? S().entry(t.entryIds[0]) : null;
      const short = { possibleDuplicate: "Duplicate", cardPaymentToCardPayable: "Card payment", uncategorizedBalance: "Uncategorized", clearingBalanceNonZero: "Transfers off", automatedEquityCategorization: "Owner transfer", mercuryChangedAfterPost: "Mercury change", unmatchedDeposit: "Invoice match", missingReceipt: "Receipt", debtWithoutOrigination: "Loan", mercuryStatementMismatch: "Statement" }[t.kind] || meta.title;
      b.title = meta.title;
      b.append(ic, h("span.inbox-qname", e0 ? `${short} · ${e0.payee} ${fmtDate(e0.date)}` : short), h("span.num.faint", e0 ? money(e0.amount, { dp: 0 }) : t.amount ? money(t.amount, { dp: 0 }) : ""));
    }
    if (ib.later.includes(i.id)) b.classList.add("is-later");
    return b;
  }

  function drawBulk(all) {
    const r = ib.refs;
    r.bulk.innerHTML = "";
    const rules = bulkRule(all), ai = bulkAI(all), none = noSuggestion(all);
    const p = MB.ai.providerFor("categories");
    r.bulk.append(
      UI().btn(`Accept all rule matches (${rules.length})`, { sm: true, icon: "rule", disabled: !rules.length, onClick: () => bulkAccept(rules, "rule matches") }),
      UI().btn(`Accept AI suggestions at or above 95% (${ai.length})`, { sm: true, icon: "sparkle", disabled: !ai.length, onClick: () => bulkAccept(ai, "suggestions at 95% or higher") }),
    );
    if (ib.thinking) {
      const t = h("span.inbox-thinking", { role: "status" });
      t.innerHTML = `<span class="ai-spark">${icon("ai")}</span> Thinking with ${esc(ib.thinking)}…`;
      r.bulk.append(t);
    } else if (none.length) {
      r.bulk.append(UI().btn(`Suggest categories (${none.length})`, { sm: true, kind: "ai", icon: "ai", title: p ? `Sends ${none.length} descriptions to ${p.sendsTo} through ${p.name}` : "Turn on an AI provider first", onClick: () => suggestMissing(none.map((i) => i.id)) }));
    }
  }

  function bulkAccept(items, what) {
    if (!items.length) return;
    const ids = items.filter((i) => !S().isLocked(i.entry.date));
    const all = ibItems().filter((i) => i.type === "txn" && i.p && !i.p.current && isBS(L(i.p.ledgerId))).length;
    act(`Accepted ${ids.length} ${what}`, (data) => { for (const i of ids) acceptFn(i.id, i.p)(data); }, `Accepted ${ids.length} ${what}.${all ? ` ${all} balance-sheet suggestion${all === 1 ? " was" : "s were"} left for you.` : ""}`);
    ib.focus = null;
  }

  async function suggestMissing(ids) {
    const p = MB.ai.providerFor("categories");
    if (!p) { say("No AI provider is on for categories. Turn one on in Settings → AI providers.", { kind: "err", action: { label: "Open AI providers", run: () => go("settings-ai") } }); return; }
    const co = coId();
    ib.thinking = `${p.name} (sends ${ids.length} description${ids.length === 1 ? "" : "s"} to ${p.sendsTo})`;
    updateInbox();
    try {
      const out = await MB.ai.suggestFor(ids);
      ib.thinking = null;
      if (coId() !== co) return;
      const n = Object.keys(out).length;
      if (!n) { say(`${p.name} had no confident suggestion for ${ids.length === 1 ? "this one" : "these"}. Choose ${ids.length === 1 ? "it" : "them"} with C.`); updateInbox(); return; }
      act(`${p.name} suggested categories for ${n}`, (data) => {
        for (const [id, s] of Object.entries(out)) { const x = data.entries.find((y) => y.id === id); if (x && !x.reviewed) x.suggestion = { ...s }; }
      }, `${p.name} suggested ${n} categor${n === 1 ? "y" : "ies"}. Nothing changes until you accept.`);
    } catch (err) { ib.thinking = null; updateInbox(); S().report(err); }
  }

  /* ---- Deck */
  function drawDeck(shown, all) {
    const r = ib.refs;
    if (!all.length) { r.deck.innerHTML = ""; r.deck.append(inboxZero()); r.hint.hidden = true; ib.lastTop = null; ib.deckSig = null; return; }
    r.hint.hidden = false;
    if (!shown.length) {
      r.deck.innerHTML = ""; ib.deckSig = null;
      r.deck.append(UI().empty({ title: "Nothing in this view", text: "Everything here is done. Other items are still waiting.", orb: false, action: UI().btn("Show everything", { onClick: () => { ib.filter = "all"; updateInbox(); } }) }));
      return;
    }
    const top = shown[0];
    const sig = JSON.stringify(shown.slice(0, 3).map((i) => (i.type === "txn" ? [i.id, i.entry.lines, i.entry.suggestion, i.entry.reviewed, i.entry.receiptIds, (i.entry.comments || []).map((c) => c.answered), i.p] : [i.id, i.task.status, (i.task.entryIds || []).map((id) => S().entry(id)?.lines)])));
    if (sig === ib.deckSig && r.deck.querySelector(".inbox-card")) return;
    ib.deckSig = sig;
    r.deck.innerHTML = "";
    const cards = shown.slice(0, 3).map((i, n) => cardFor(i, n));
    cards.reverse().forEach((c) => r.deck.append(c));
    const topEl = cards.at(-1);
    const ta = itemActions(top);
    const keys = [ta.primary && `<kbd>E</kbd> ${esc(ta.primary.stamp.toLowerCase())}`, ta.secondary && `<kbd>K</kbd> ${esc(ta.secondary.label.toLowerCase())}`, "<kbd>L</kbd> later", ta.change && "<kbd>C</kbd> change", ta.split && "<kbd>S</kbd> split", ta.open && "<kbd>O</kbd> details", "<kbd>Z</kbd> undo"].filter(Boolean);
    r.hint.innerHTML = `${ta.primary ? "Drag right to " + esc(ta.primary.stamp.toLowerCase()) + ", left for later" : "Drag left for later"} · ${keys.join(" · ")}`;
    if (ib.lastTop && ib.lastTop !== top.id) topEl.classList.add("is-promoted");
    else if (ib.lastTop === top.id) topEl.classList.add("is-static");
    ib.lastTop = top.id;
    bindDrag(topEl, top);
  }

  function inboxZero() {
    const next = MB.app.nextCloseMonth();
    const blockers = S().canClose(next);
    const el = h("div.inbox-zero");
    el.append(h("div.inbox-orb", { "aria-hidden": "true" }), h("h2", "Inbox zero"),
      h("p", ib.base ? `You cleared ${ib.base} item${ib.base === 1 ? "" : "s"}. Every open transaction has a home and nothing is doubled.` : "Every open transaction has a home and nothing is doubled."),
      h("div.row.wrap", { style: { justifyContent: "center" } },
        blockers.length ? UI().btn("See what's left to close", { kind: "primary", icon: "lock", onClick: () => go("close") }) : UI().btn(`Close ${U.monthLabel(next, true)}`, { kind: "primary", icon: "lock", onClick: () => go("close") }),
        UI().btn("Upload receipts", { icon: "receipt", onClick: () => go("receipts", { upload: true, back: "inbox" }) })));
    return el;
  }

  function stamp(cls, text) { return h(`span.inbox-stamp.${cls}`, { "aria-hidden": "true" }, text); }

  function cardFor(i, n) {
    const card = i.type === "txn" ? txnCard(i) : taskCard(i);
    card.classList.add(["is-top", "is-behind", "is-behind-2"][n]);
    if (n) { card.setAttribute("aria-hidden", "true"); card.inert = true; }
    return card;
  }

  /** Primary/secondary/change/split actions per item, so buttons, keys and drags share one source. */
  function itemActions(i) {
    if (i.type === "txn") {
      const e = i.entry, p = i.p;
      const locked = S().isLocked(e.date);
      return {
        primary: p && !locked ? { label: p.current ? "Looks right" : "Accept", stamp: "Accept", run: () => decide(i, "right", () => S().mutate(`${p.current ? "Reviewed" : "Accepted"} ${ek(e)}${p.ledgerId ? ` as ${L(p.ledgerId)?.name}` : ""}`, acceptFn(e.id, p)), p.current ? `Reviewed ${e.payee}` : `Filed ${e.payee} under ${L(p.ledgerId)?.name}`) } : null,
        change: locked ? null : (anchor) => catPicker(anchor, { entry: e, suggested: [p?.ledgerId], onPick: (l) => decide(i, "right", () => S().mutate(`Categorized ${ek(e)} as ${l.name}`, (data) => S().setCategory(e.id, l.id, { method: "manual" })(data)), `Filed ${e.payee} under ${l.name}`, ruleOffer(e, l.id)) }),
        split: locked ? null : () => splitDialog(e),
        open: () => openEntry(e.id, { list: ibItems().filter((x) => x.type === "txn").map((x) => x.id) }),
      };
    }
    return taskActions(i.task);
  }

  function txnCard(i) {
    const e = i.entry, p = i.p, a = S().account(e.accountId);
    const acts = itemActions(i);
    const card = h("article.inbox-card.data", { "data-id": i.id, "aria-label": `${e.payee}, ${money(e.amount)}, ${fmtDate(e.date)}` });
    card.append(stamp("accept", acts.primary?.stamp || "Accept"), stamp("later", "Later"));
    const head = h("div.inbox-chead", UI().monoAvatar(e.payee || "?"), h("div.grow", h("b", e.payee || e.desc), h("small", `${fmtDate(e.date)} · ${acctName(a)} · ${srcLabel(e)}`)));
    head.append(UI().chip(p?.current ? "Needs your OK" : "To review", { kind: p?.current ? "ok" : "warn" }));
    card.append(head);
    card.append(h(`div.inbox-amount.num.${amtCls(e.amount)}`, money(e.amount, { sign: e.amount > 0 })), h("div.inbox-raw", e.desc));
    const box = h("div.inbox-suggest");
    if (p) {
      const l = L(p.ledgerId);
      const conf = p.confidence != null ? Math.round(p.confidence * 100) : null;
      const row = h("div.inbox-srow");
      row.append(p.split ? catChip(catLabel(e).text, "var(--m-tan)") : catChip(l?.name || "—", S().ledgerColor(l)), h(`span.chip.${p.by === "Rule" ? "rule" : p.by === "You" || p.by === "Matched" ? "ok" : "ai"}`, p.by === "Rule" ? "Rule" : p.by), h("span.spacer"), h("span.num.muted.small", conf != null ? `${conf}% sure` : ""));
      box.append(row);
      if (conf != null) { const bar = h("div.inbox-conf", { role: "meter", "aria-valuenow": conf, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": "Confidence" }, h("i", { style: { "--w": `${conf}%` } })); box.append(bar); }
      box.append(h("p.inbox-why", h("b", "Why: "), p.why || "No reason recorded."));
      if (isBS(l) && !p.current) box.append(h("p.inbox-why.warn", "This is a balance-sheet category, so it's never accepted in bulk. It needs your OK."));
    } else {
      box.append(h("div.inbox-srow", catChip("Uncategorized", "var(--warn)"), h("span.spacer"), h("span.small.faint", "No suggestion yet")));
      box.append(h("p.inbox-why", "Nothing matched a rule or an earlier transaction. Pick a category with C, or ask AI for a suggestion."));
      if (!ro()) box.append(h("div", UI().btn("Suggest a category", { sm: true, kind: "ai", icon: "ai", onClick: () => suggestMissing([e.id]) })));
    }
    card.append(box);
    // Receipts and accountant comments
    const extras = h("div.inbox-extras");
    const recs = (e.receiptIds || []).map((id) => S().receipts().find((x) => x.id === id)).filter(Boolean);
    if (recs.length) extras.append(h("div.inbox-rthumb", { html: receiptSVG(recs[0], { lines: false }) }), h("div.small", h("b", "Receipt attached"), h("div.faint", `${recs[0].merchant} · ${money(recs[0].total)}`)));
    const q = (e.comments || []).filter((c) => c.role === "accountant" && !c.answered);
    if (q.length) {
      const c = q[0];
      extras.append(h("div.inbox-comment", h("span.avatar", { "aria-hidden": "true", style: { background: "linear-gradient(135deg, var(--m-cool-blue), var(--m-teal))" } }, c.who.split(" ").map((w) => w[0]).slice(0, 2).join("")),
        h("div.grow", h("b", c.who), h("p", c.text), h("button.link.small", { type: "button", onclick: () => openEntry(e.id, { tab: "comments" }) }, "Reply"))));
    }
    if (extras.childNodes.length) card.append(extras);
    card.append(actionRow(i, acts));
    return card;
  }

  function actionRow(i, acts) {
    const row = h("div.inbox-actions");
    if (acts.primary) row.append(UI().btn(acts.primary.label, { kind: "primary", kbd: "E", onClick: () => acts.primary.run() }));
    if (acts.secondary) row.append(UI().btn(acts.secondary.label, { kbd: "K", onClick: () => acts.secondary.run() }));
    if (acts.change) { const b = UI().btn(acts.changeLabel || "Change", { kbd: "C", onClick: () => acts.change(b) }); b.dataset.act = "change"; row.append(b); }
    if (acts.split) row.append(UI().btn("Split", { kbd: "S", onClick: () => acts.split() }));
    row.append(UI().btn("Later", { kbd: "L", onClick: () => later(i) }));
    const foot = h("div.inbox-cfoot");
    if (acts.open) foot.append(h("button.link.small", { type: "button", onclick: () => acts.open() }, "Open details "), h("kbd", "O"));
    if (acts.note) foot.append(h("span.small.faint", acts.note));
    return h("div", row, foot);
  }

  /** Fling the top card, then commit. commit() runs the mutation; the store change redraws the deck. */
  function decide(i, dir, commit, toastText, ruleAct) {
    if (ib.busy) return;
    const card = ib.refs?.deck.querySelector(`.inbox-card.is-top[data-id="${CSS.escape(i.id)}"]`);
    const qi = ib.refs?.qlist.querySelector(`[data-id="${CSS.escape(i.id)}"]`);
    const run = () => {
      ib.busy = false;
      ib.focus = null;
      try {
        commit();
        if (toastText) say(toastText, { undo: () => S().undo(), action: ruleAct || undefined });
      } catch (err) { S().report(err); ib.deckSig = null; updateInbox(); }
    };
    if (card && !U.reduced()) {
      ib.busy = true;
      card.classList.add(dir === "left" ? "fly-left" : "fly-right");
      qi?.classList.add("is-leaving");
      setTimeout(run, 240);
    } else run();
  }
  function later(i) {
    if (ib.busy) return;
    const card = ib.refs?.deck.querySelector(`.inbox-card.is-top[data-id="${CSS.escape(i.id)}"]`);
    const doIt = () => {
      ib.busy = false;
      ib.later = [...ib.later.filter((x) => x !== i.id), i.id];
      if (ib.focus === i.id) ib.focus = null;
      updateInbox();
      const name = i.type === "txn" ? i.entry.payee : S().taskMeta(i.task.kind).title;
      say(`${name} moved to the end`, { undo: () => { ib.later = ib.later.filter((x) => x !== i.id); ib.focus = i.id; updateInbox(); } });
    };
    if (card && !U.reduced()) { ib.busy = true; card.classList.add("fly-left"); setTimeout(doIt, 240); } else doIt();
  }

  function bindDrag(card, i) {
    const acts = itemActions(i);
    let x0 = 0, y0 = 0, dx = 0, dragging = false, moved = false;
    const sA = $(".inbox-stamp.accept", card), sL = $(".inbox-stamp.later", card);
    card.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target.closest("button, a, input, .inbox-comment")) return;
      dragging = true; moved = false; x0 = e.clientX; y0 = e.clientY; dx = 0;
    });
    card.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      dx = e.clientX - x0;
      if (!moved) {
        if (Math.abs(dx) < 6) return;
        if (Math.abs(e.clientY - y0) > Math.abs(dx)) { dragging = false; return; }
        moved = true; card.setPointerCapture(e.pointerId); card.classList.add("is-dragging");
      }
      const eff = !acts.primary && dx > 0 ? dx * 0.25 : dx;
      card.style.transform = `translateX(${eff}px) rotate(${eff / 22}deg)`;
      sA.style.setProperty("--o", acts.primary ? U.clamp(dx / 120, 0, 1) : 0);
      sL.style.setProperty("--o", U.clamp(-dx / 120, 0, 1));
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      card.classList.remove("is-dragging");
      if (!moved) return;
      if (dx > 120 && acts.primary) acts.primary.run();
      else if (dx < -120) later(i);
      else { card.style.transform = ""; sA.style.setProperty("--o", 0); sL.style.setProperty("--o", 0); }
    };
    card.addEventListener("pointerup", end);
    card.addEventListener("pointercancel", end);
  }

  function inboxKey(e) {
    if (!ib.refs || !keyOk(e) || UI().overlayOpen() || afterG()) return;
    const k = e.key.toLowerCase();
    const shown = ibItems().filter((i) => ibMatch(i));
    const top = shown[0];
    if (!top) return;
    const acts = itemActions(top);
    if (k === "e" || e.key === "ArrowRight") { e.preventDefault(); acts.primary?.run(); }
    else if (k === "l" || e.key === "ArrowLeft") { e.preventDefault(); later(top); }
    else if (k === "k" && acts.secondary) { e.preventDefault(); acts.secondary.run(); }
    else if (k === "c" && acts.change) { e.preventDefault(); acts.change(ib.refs.deck.querySelector('.is-top [data-act="change"]') || ib.refs.deck); }
    else if (k === "s" && acts.split) { e.preventDefault(); acts.split(); }
    else if (k === "o" && acts.open) { e.preventDefault(); acts.open(); }
    else if (k === "j" || e.key === "ArrowDown") { e.preventDefault(); later(top); }
  }

  /* ---- Cleanup task cards */
  const setTask = (data, t, status, note) => { const x = data.tasks.find((y) => y.id === t.id); if (x) { x.status = status; x.resolvedAt = U.today(); if (note) x.note = note; } };
  const entryLine = (e, label) => {
    if (!e) return h("div.inbox-mini.faint", "Entry not found");
    const a = S().account(e.accountId);
    const c = catLabel(e);
    return h("div.inbox-mini", h("div.inbox-mini-top", h("small.faint", label || acctName(a)), S().isLocked(e.date) ? h("span.mb-lock", { title: "Closed period", html: icon("lock") }) : null),
      h("b", e.payee || e.desc), h("small.faint", `${fmtDate(e.date, { year: true })} · ${e.batchId ? `Import ${S().batches().find((b) => b.id === e.batchId)?.file || e.batchId}` : srcLabel(e)}`),
      h(`div.num.${amtCls(e.amount)}`, money(e.amount)), catChip(c.text, c.color), e.reviewed ? h("small.faint", "Reviewed") : h("small.warnt", "To review"));
  };

  function taskActions(t) {
    const ents = (t.entryIds || []).map((id) => S().entry(id)).filter(Boolean);
    const e = ents[0];
    const meta = S().taskMeta(t.kind);
    const title = meta.title;
    const resolveOnly = (status, msg, note) => () => decide({ id: t.id }, status === "resolved" ? "right" : "left", () => S().mutate(`${status === "resolved" ? "Resolved" : "Dismissed"}: ${title}${e ? ` — ${ek(e)}` : ""}`, (data) => setTask(data, t, status, note)), msg);
    const correction = (x) => (x.correctedBy
      ? { label: "Mark resolved", stamp: "Resolve", run: resolveOnly("resolved", `Resolved. Journal entry #${S().entry(x.correctedBy)?.number || ""} corrects it.`, "Corrected") }
      : { label: "Post a prior-period correction", stamp: "Correct", run: () => go("journal", { correct: x.id }) });
    const open = e ? () => openEntry(e.id) : null;
    switch (t.kind) {
      case "possibleDuplicate": {
        const newer = [...ents].filter((x) => !S().isLocked(x.date)).sort((a, b) => (a.batchId && !b.batchId ? -1 : b.batchId && !a.batchId ? 1 : !a.reviewed ? -1 : 1))[0];
        return {
          primary: newer ? { label: "Remove the duplicate", stamp: "Remove", run: () => decide({ id: t.id }, "right", () => S().mutate(`Removed duplicate ${ek(newer)}`, (data) => {
            data.entries = data.entries.filter((x) => x.id !== newer.id);
            data.receipts.forEach((r) => { if (r.entryId === newer.id) { r.entryId = null; r.status = "inbox"; } });
            setTask(data, t, "resolved", "Removed the newer copy");
          }), `Removed the duplicate ${newer.payee} from ${newer.batchId ? "the later import" : "the books"}`) } : null,
          secondary: { label: "Keep both", run: resolveOnly("dismissed", "Kept both. They'll stay as two transactions.", "Not a duplicate") },
          open, note: newer ? `Removes the newer copy (${newer.batchId ? "from the later import" : fmtDate(newer.date)}). The other stays.` : "Both copies are in a closed period.",
          body: () => h("div.inbox-dup", ...ents.map((x, n) => entryLine(x, n === ents.indexOf(newer) ? "Newer copy · will be removed" : "Keeps"))),
        };
      }
      case "cardPaymentToCardPayable": {
        if (!e) return { secondary: { label: "Dismiss", run: resolveOnly("dismissed", "Dismissed") } };
        const locked = S().isLocked(e.date);
        const cardLeg = S().entries().find((x) => x.accountId && S().account(x.accountId)?.kind === "creditCard" && x.amount === -e.amount && U.daysBetween(e.date, x.date) >= 0 && U.daysBetween(e.date, x.date) <= 5 && !x.transferId);
        return {
          primary: locked ? correction(e) : { label: "Repoint to Credit Card Payments in Transit", stamp: "Repoint", run: () => decide({ id: t.id }, "right", () => S().mutate(`Repointed ${ek(e)} to Credit Card Payments in Transit`, (data) => {
            const x = data.entries.find((y) => y.id === e.id);
            x.lines.forEach((ln) => { if (ln.ledgerId === "l_21000") ln.ledgerId = "l_19300"; });
            x.method = "matched"; x.reviewed = true;
            x.why = { text: `Repointed from Credit Cards Payable to Credit Card Payments in Transit${cardLeg ? `, paired with the card's ${fmtDate(cardLeg.date)} payment` : ""}.` };
            if (cardLeg) { const tid = U.uid("tr"); x.transferId = tid; const c = data.entries.find((y) => y.id === cardLeg.id); if (c) c.transferId = tid; }
            setTask(data, t, "resolved", "Repointed");
          }), `Repointed the ${fmtDate(e.date)} card payment. Both sides now meet in Credit Card Payments in Transit.`) },
          secondary: locked ? { label: "Dismiss", run: resolveOnly("dismissed", "Dismissed. The closed month stays as it is.") } : null,
          open,
          note: locked ? `${fmtDate(e.date, { year: true })} is in a closed period, so the original can't change. A correcting entry is dated in an open month.` : "Only the Credit Cards Payable line moves. The bank side is untouched.",
          body: () => h("div.inbox-lines", jeMini([{ ledgerId: locked ? "l_21000" : "l_21000", amount: -e.amount, cls: locked ? "" : "is-old" }, ...(locked ? [] : [{ ledgerId: "l_19300", amount: -e.amount, cls: "is-new" }]), { ledgerId: S().account(e.accountId)?.ledgerId, amount: e.amount }]), cardLeg ? h("p.small.faint", `Card side: ${cardLeg.desc}, ${fmtDate(cardLeg.date)}, ${money(cardLeg.amount)}`) : null),
        };
      }
      case "uncategorizedBalance": {
        if (!e) return { secondary: { label: "Dismiss", run: resolveOnly("dismissed", "Dismissed") } };
        const locked = S().isLocked(e.date);
        return {
          primary: locked ? correction(e) : null,
          change: locked ? null : (anchor) => catPicker(anchor, { entry: e, onPick: (l) => decide({ id: t.id }, "right", () => S().mutate(`Categorized ${ek(e)} as ${l.name}`, (data) => { S().setCategory(e.id, l.id, { method: "manual" })(data); setTask(data, t, "resolved"); }), `Filed ${e.payee} under ${l.name}`, ruleOffer(e, l.id)) }),
          changeLabel: "Choose a category",
          secondary: locked ? { label: "Dismiss", run: resolveOnly("dismissed", "Dismissed. It stays uncategorized in the closed month.", "Left as is") } : null,
          open, note: locked ? "Closed periods don't change. The correction moves it out of Uncategorized in an open month." : "",
          body: () => h("div.inbox-dup.one", entryLine(e)),
        };
      }
      case "automatedEquityCategorization": {
        if (!e) return { secondary: { label: "Dismiss", run: resolveOnly("dismissed", "Dismissed") } };
        const l = S().categoryOf(e).ledger;
        return {
          primary: { label: `Confirm ${l?.subtype === "distributions" ? "distribution" : l?.name || "category"}`, stamp: "Confirm", run: () => decide({ id: t.id }, "right", () => S().mutate(`Confirmed ${ek(e)} as ${l?.name}`, (data) => {
            const x = data.entries.find((y) => y.id === e.id);
            x.reviewed = true; x.why = { text: `${x.why?.text || "AI suggested this."} You confirmed it.` }; x.suggestion = null;
            setTask(data, t, "resolved", "Confirmed");
          }), `Confirmed ${money(-e.amount)} to ${e.payee} as ${l?.name}`) },
          change: (anchor) => catPicker(anchor, { entry: e, onPick: (nl) => decide({ id: t.id }, "right", () => S().mutate(`Categorized ${ek(e)} as ${nl.name}`, (data) => { S().setCategory(e.id, nl.id, { method: "manual" })(data); setTask(data, t, "resolved", "Changed category"); }), `Filed ${e.payee} under ${nl.name}`, ruleOffer(e, nl.id)) }),
          changeLabel: "Change category",
          open, note: "Equity categories are never accepted automatically.",
          body: () => h("div.inbox-dup.one", entryLine(e, `${acctName(S().account(e.accountId))} · AI ${Math.round((e.confidence || 0) * 100)}% sure`)),
        };
      }
      case "mercuryChangedAfterPost": {
        if (!e || !t.change) return { secondary: { label: "Dismiss", run: resolveOnly("dismissed", "Dismissed") } };
        const adj = mercuryAdjustment(e, t.change);
        return {
          primary: adj ? { label: "Apply Mercury's change", stamp: "Apply", run: () => decide({ id: t.id }, "right", () => S().mutate(`Applied Mercury's change to ${ek(e)}`, (data) => {
            S().guardOpen(adj.date, "The adjusting entry");
            S().assertBalanced(adj.lines);
            data.entries.push({ id: U.uid("je"), kind: "journal", date: adj.date, desc: adj.memo, payee: "", memo: adj.memo, accountId: null, amount: 0, lines: adj.lines.map((x) => ({ ...x })), method: "manual", reviewed: true, correctsId: null, adjustsId: e.id, number: data.nextJe++, createdAt: new Date().toISOString(), comments: [] });
            setTask(data, t, "resolved", "Applied Mercury's change");
          }), `Posted a ${money(Math.abs(adj.diff))} adjusting entry on ${fmtDate(adj.date)}. The original stays as it was.`) } : { label: "Open transaction", stamp: "Open", run: () => open?.() },
          secondary: { label: "Keep ours", run: resolveOnly("dismissed", "Kept ours. The books keep the original amount.", "Kept ours") },
          open, note: "Never edits the original. The difference posts as its own entry.",
          body: () => h("div.inbox-change", h("div.inbox-ft", h("div", h("small.faint", "In your books"), h("b.num", money(t.change.from))), h("span.faint", { html: icon("arrow") }), h("div", h("small.faint", "Mercury now"), h("b.num", money(t.change.to)))),
            adj ? h("div", h("small.faint", `Adjusting entry · ${fmtDate(adj.date)}`), jeMini(adj.lines)) : null),
        };
      }
      case "unmatchedDeposit": {
        const inv = S().invoices().find((x) => x.number === t.invoiceNumber && x.status !== "paid" && x.status !== "draft") || S().invoices().find((x) => x.number === t.invoiceNumber && x.status !== "paid");
        const cust = inv && S().customers().find((c) => c.id === inv.customerId);
        const open$ = inv ? MB.ledger.invoiceOpen(inv) : 0;
        const ok = inv && e && !S().isLocked(e.date);
        return {
          primary: ok ? { label: `Match to invoice #${inv.number}`, stamp: "Match", run: () => decide({ id: t.id }, "right", () => S().mutate(`Matched ${ek(e)} to invoice #${inv.number}`, (data) => {
            const iv = data.invoices.find((x) => x.id === inv.id);
            iv.payments = [...(iv.payments || []), { entryId: e.id, amount: e.amount, date: e.date }];
            if (MB.ledger.invoiceOpen(iv) <= 0) iv.status = "paid";
            S().setCategory(e.id, iv.lines[0]?.ledgerId || "l_40000", { method: "matched", why: { text: `Matched to invoice #${iv.number} (${cust?.name || "customer"}) to the cent.` } })(data);
            const x = data.entries.find((y) => y.id === e.id); x.confidence = 1;
            setTask(data, t, "resolved", `Matched to #${iv.number}`);
          }), `Recorded ${money(e.amount)} on invoice #${inv.number}. It's paid.`) } : inv ? { label: "Open the invoice", stamp: "Open", run: () => go("invoices", { open: inv.id }) } : null,
          secondary: { label: "Not this invoice", run: resolveOnly("dismissed", "Dismissed. Categorize the deposit from the inbox.", "Not this invoice") },
          open,
          body: () => h("div.inbox-dup", entryLine(e, "Deposit"), inv ? h("div.inbox-mini", h("small.faint", "Invoice"), h("b", `#${inv.number} · ${cust?.name || ""}`), h("small.faint", `Issued ${fmtDate(inv.issueDate)} · due ${fmtDate(inv.dueDate)}`), h("div.num", money(open$)), h("small.faint", inv.lines[0]?.desc || ""), h(`small.${open$ === e?.amount ? "okt" : "warnt"}`, open$ === e?.amount ? "Same amount to the cent" : `Open balance ${money(open$)}`)) : h("div.inbox-mini.faint", `Invoice #${t.invoiceNumber} isn't open.`)),
        };
      }
      case "missingReceipt": {
        const has = e && (e.receiptIds || []).length;
        return {
          primary: has ? { label: "Mark resolved", stamp: "Resolve", run: resolveOnly("resolved", "Resolved. The receipt is attached.") } : { label: "Upload a receipt", stamp: "Upload", run: () => go("receipts", { upload: true, back: "inbox", forEntry: e?.id }) },
          secondary: { label: "Not needed", run: resolveOnly("dismissed", "Marked as not needed.", "Receipt not needed") },
          open, note: has ? "A receipt is attached now." : "Attaching a receipt never changes the books.",
          body: () => h("div.inbox-dup.one", entryLine(e)),
        };
      }
      case "clearingBalanceNonZero": {
        const l = L(t.ledgerId);
        return {
          primary: { label: "Review in general ledger", stamp: "Review", run: () => go("reports-gl", { ledgerId: t.ledgerId }) },
          note: "Clears itself once every transfer has both sides.",
          body: () => h("div.inbox-change", h("div.inbox-ft", h("div", h("small.faint", l ? `${l.code} ${l.name}` : "Clearing"), h("b.num", money(t.amount ?? MB.ledger.balance(t.ledgerId)))), h("span.small.faint", "should be $0.00"))),
        };
      }
      default:
        return {
          primary: e ? { label: "Open", stamp: "Open", run: () => open() } : t.ledgerId ? { label: "Open in general ledger", stamp: "Open", run: () => go("reports-gl", { ledgerId: t.ledgerId }) } : null,
          secondary: t.live ? null : { label: "Dismiss", run: resolveOnly("dismissed", "Dismissed") },
          open, body: () => (e ? h("div.inbox-dup.one", entryLine(e)) : h("div")),
        };
    }
  }

  function mercuryAdjustment(e, ch) {
    if (ch.field && ch.field !== "amount") return null;
    const diff = ch.to - ch.from;
    if (!diff) return null;
    const src = S().account(e.accountId)?.ledgerId;
    const cat = S().categoryOf(e).ledger;
    const fee = e.amount > 0 && diff < 0;
    const offset = fee ? "l_60100" : cat?.id || (diff > 0 ? "l_43600" : "l_59900");
    const date = S().isLocked(e.date) ? firstOpenDay() : e.date;
    return { diff, date, memo: `Mercury change to ${e.payee} ${fmtDate(e.date)}: ${money(ch.from)} → ${money(ch.to)}${fee ? " (processing fee withheld)" : ""}`, lines: [{ ledgerId: src, amount: diff }, { ledgerId: offset, amount: -diff }] };
  }
  function jeMini(lines) {
    const t = h("table.t.inbox-je");
    t.innerHTML = `<thead><tr><th>Ledger</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>${lines.map((ln) => { const l = L(ln.ledgerId); return `<tr class="${ln.cls || ""}"><td>${esc(l ? `${l.code} ${l.name}` : "—")}</td><td class="num">${ln.amount > 0 ? money(ln.amount) : ""}</td><td class="num">${ln.amount < 0 ? money(-ln.amount) : ""}</td></tr>`; }).join("")}</tbody>`;
    return t;
  }

  function taskCard(i) {
    const t = i.task;
    const meta = S().taskMeta(t.kind);
    const acts = taskActions(t);
    const card = h(`article.inbox-card.data.is-task.t-${meta.tone}`, { "data-id": i.id, "aria-label": meta.title });
    card.append(stamp("accept", acts.primary?.stamp || "Done"), stamp("later", "Later"));
    const ic = h(`span.inbox-ticon.t-${meta.tone}`, { "aria-hidden": "true", html: icon(meta.icon) });
    const e = t.entryIds?.[0] && S().entry(t.entryIds[0]);
    const locked = e && S().isLocked(e.date);
    card.append(h("div.inbox-chead", ic, h("div.grow", h("b", meta.title), h("small", `Cleanup task · found ${fmtDate(t.createdAt || U.today())}`)), locked ? UI().chip("Prior period", { kind: "warn" }) : UI().chip("Cleanup", { kind: meta.tone === "err" ? "err" : meta.tone === "ai" ? "ai" : "warn" })));
    card.append(h("p.inbox-ttext", t.text || ""));
    if (acts.body) card.append(acts.body());
    card.append(actionRow(i, acts));
    return card;
  }

  function renderInboxMirror(view) {
    const items = S().inbox();
    view.append(h("div.page-head", h("div", h("h1", "Inbox"), h("p", "This is the Mercury mirror, a read-only copy of Mercury Books. Nothing here can be accepted, changed or resolved."))),
      h("div.page.enter", h("div.card.data", { style: { "--i": 1 } },
        UI().callout("info", "Why the inbox is read-only here", "The mirror exists to prove our numbers match Mercury's. Review and cleanup happen in your own books, where every decision has Undo."),
        h("div.row", { style: { marginTop: "14px" } }, UI().btn("Back to your books", { kind: "primary", onClick: () => { const w = S().allCompanies().find((c) => c.kind === "working"); if (w) { S().switchTo(w.id); go("inbox"); } } }))),
      h("div.card.data", { style: { "--i": 2 } }, h("h3", `What the detectors see in the mirror (${items.length})`),
        items.length ? h("div", ...items.map((i) => { const m = i.type === "task" ? S().taskMeta(i.task.kind) : null; return h("div.list-row", h("div.grow", h("b", m ? m.title : i.entry.payee), h("small", m ? i.task.text : `${fmtDate(i.entry.date)} · ${money(i.entry.amount)}`))); }))
          : h("p.muted", "Nothing. Mercury marks every transaction as reviewed."))));
  }

  /* ---- Split dialog (inbox S) */
  function splitDialog(e) {
    if (S().isLocked(e.date) || ro()) return;
    let ed;
    const d = UI().dialog({
      title: `Split ${e.payee}`, wide: true, onClose: () => { if (pn.split?.entryId === e.id) pn.split = null; },
      body: () => { ed = splitEditor(e, { onSaved: () => d.close(), onCancel: () => d.close() }); return h("div.stack", h("p.muted", `${money(Math.abs(e.amount))} ${e.amount < 0 ? "out" : "in"} on ${fmtDate(e.date)}. The parts must add up exactly before you can save.`), ed.el); },
    });
    return d;
  }

  function openEntry(id, opts) { return openEntryPanel(id, opts); }

  /* =================================================================== TRANSACTIONS */
  const txDefaults = () => ({ tab: "all", review: "all", methods: [], accountId: "", ledgerId: "", q: "", min: "", max: "", tagId: "", batchId: "", nl: null, nlText: "", ids: null, idsLabel: "", sort: "date-desc", limit: 200, cursor: 0 });
  const tx = { ...txDefaults(), sel: new Set(), staged: new Map(), refs: null, nlBusy: false };
  const REVIEW_OPTS = [{ value: "all", label: "Any review status" }, { value: "to-review", label: "To review" }, { value: "reviewed", label: "Reviewed" }];

  /** Typed filter shared by the NL box, deep links and the toolbar. See report for the schema. */
  function applyFilter(f = {}) {
    const nl = {};
    for (const [k, v] of Object.entries(f)) {
      if (v == null || v === "") continue;
      if (k === "review") tx.review = v === "to-review" || v === "reviewed" ? v : "all";
      else if (k === "reviewed") tx.review = v ? "reviewed" : "to-review";
      else if (k === "method" || k === "methods") tx.methods = [].concat(v).filter((m) => METHOD[m]);
      else if (k === "tab") tx.tab = ["all", "bank", "card"].includes(v) ? v : "all";
      else if (k === "accountId") tx.accountId = v;
      else if (k === "q") tx.q = String(v);
      else if (k === "tagId") tx.tagId = v;
      else if (k === "batchId") tx.batchId = v;
      else if (k === "sort") tx.sort = v;
      else if (["from", "to", "periodLabel", "uncategorized", "kind", "direction", "payee", "ledgerId", "min", "max"].includes(k)) nl[k] = v;
    }
    tx.nl = Object.keys(nl).length ? { ...(tx.nl || {}), ...nl } : tx.nl;
  }
  function txMatch(e, opts = {}) {
    if (!e.accountId) return false;
    const a = S().account(e.accountId);
    const nl = tx.nl || {};
    if (!opts.ignoreTab) { if (tx.tab === "bank" && a?.kind === "creditCard") return false; if (tx.tab === "card" && a?.kind !== "creditCard") return false; }
    if (tx.ids) { if (!tx.ids.includes(e.id)) return false; }
    else {
      const from = nl.from || MB.app.period.from, to = nl.to || MB.app.period.to;
      if (e.date < from || e.date > to) return false;
    }
    if (tx.review === "to-review" && e.reviewed) return false;
    if (tx.review === "reviewed" && !e.reviewed) return false;
    if (tx.methods.length && !tx.methods.includes(methodOf(e))) return false;
    if (tx.accountId && e.accountId !== tx.accountId) return false;
    if (tx.ledgerId && !S().categoryLines(e).some((ln) => ln.ledgerId === tx.ledgerId)) return false;
    if (tx.q) { const q = tx.q.toLowerCase(); if (!`${e.payee} ${e.desc} ${e.memo || ""}`.toLowerCase().includes(q)) return false; }
    const abs = Math.abs(e.amount);
    const mn = U.parseMoney(tx.min), mx = U.parseMoney(tx.max);
    if (tx.min !== "" && Number.isFinite(mn) && abs < mn) return false;
    if (tx.max !== "" && Number.isFinite(mx) && abs > mx) return false;
    if (tx.tagId && !(e.tags || []).includes(tx.tagId)) return false;
    if (tx.batchId && e.batchId !== tx.batchId) return false;
    if (nl.uncategorized && !S().isUncategorized(e)) return false;
    if (nl.reviewed === false && e.reviewed) return false;
    if (nl.kind && a?.kind !== nl.kind) return false;
    if (nl.direction === "in" && e.amount < 0) return false;
    if (nl.direction === "out" && e.amount > 0) return false;
    if (nl.ledgerId && !S().categoryLines(e).some((ln) => ln.ledgerId === nl.ledgerId)) return false;
    if (nl.payee && e.payee !== nl.payee) return false;
    if (nl.min != null && abs < nl.min) return false;
    if (nl.max != null && abs > nl.max) return false;
    return true;
  }
  function txList() {
    const list = S().entries().filter((e) => txMatch(e));
    const [k, dir] = tx.sort.split("-");
    const m = dir === "asc" ? 1 : -1;
    return list.sort((a, b) => (k === "amount" ? (Math.abs(a.amount) - Math.abs(b.amount)) * m || b.date.localeCompare(a.date) : a.date.localeCompare(b.date) * m || a.id.localeCompare(b.id) * m));
  }
  const anyFilter = () => tx.review !== "all" || tx.methods.length || tx.accountId || tx.ledgerId || tx.q || tx.min || tx.max || tx.tagId || tx.batchId || tx.nl || tx.ids;
  const clearFilters = () => { const keep = { sort: tx.sort, tab: tx.tab }; Object.assign(tx, txDefaults(), keep); };

  function renderTransactions(view, params) {
    resetIfCompanyChanged();
    const p = takeParams(params, ["open", "ids", "label", "filter"]);
    if (p.ids) { clearFilters(); tx.ids = [...p.ids]; tx.idsLabel = p.label || `${p.ids.length} selected transactions`; tx.sel.clear(); }
    if (p.filter) { clearFilters(); applyFilter(p.filter); tx.sel.clear(); }
    drawTx(view, true);
    if (p.open && S().entry(p.open)) setTimeout(() => openEntry(p.open, { list: txList().map((e) => e.id) }), 60);
    const onKey = (e) => txKey(e);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      tx.refs = null;
      if (tx.staged.size) say(`${tx.staged.size} unsaved category change${tx.staged.size === 1 ? " is" : "s are"} kept on Transactions until you save or discard ${tx.staged.size === 1 ? "it" : "them"}.`, { action: { label: "Go back", run: () => go("transactions") } });
    };
  }

  function drawTx(view, first = false) {
    view.innerHTML = "";
    const list = txList();
    const ins = U.sum(list.filter((e) => e.amount > 0), (e) => e.amount), outs = U.sum(list.filter((e) => e.amount < 0), (e) => e.amount);
    const d = S().d();
    const head = h("div.page-head",
      h("div", h("h1", "Transactions"), h("p", list.length ? `${list.length} transaction${list.length === 1 ? "" : "s"} · ${money(ins, { dp: 0 })} in · ${money(-outs, { dp: 0 })} out${tx.ids ? "" : ` · ${tx.nl?.periodLabel || MB.app.periodLabel()}`}` : "No transactions match these filters.")),
      h("div.actions",
        d?.mercury?.connected && !ro() ? UI().btn("Mercury comparison", { kind: "ghost", icon: "compare", onClick: () => go("mercury-comparison") }) : null,
        UI().btn("Keyboard shortcuts", { kind: "ghost", kbd: "?", onClick: () => txShortcuts() }),
        !ro() ? UI().btn("Import a statement", { icon: "upload", onClick: () => go("import") }) : null));
    const page = h(`div.page${first ? ".enter" : ""}`);
    if (ro()) page.append(h("div", { style: { "--i": 0 } }, UI().callout("info", "Mercury mirror, read-only", "You can search, filter, open and export. Categories, review status and receipts can't change here.")));
    page.append(txToolbar(), txGridCard(list));
    view.append(head, page);
    tx.refs = { view };
    drawBars(list);
  }

  function txToolbar() {
    const bar = h("div.card.data.tx-toolbar", { style: { "--i": 1 } });
    const countIn = (tab) => { const saved = tx.tab; tx.tab = tab; const n = S().entries().filter((e) => txMatch(e)).length; tx.tab = saved; return n; };
    const tabs = h("div.tx-tabs", { role: "tablist" });
    [["all", "All"], ["bank", "Bank"], ["card", "Credit card"]].forEach(([k, l]) => tabs.append(h("button", { type: "button", role: "tab", "aria-selected": String(tx.tab === k), onclick: () => { tx.tab = k; refilter(); } }, l, h("span.num", String(countIn(k))))));
    // Natural-language filter
    const nlIn = h("input.tx-nl-input", { placeholder: "Describe what you're looking for, e.g. card charges over $100 last month", "aria-label": "Describe what you're looking for", value: tx.nlText });
    const nlGo = h("button.btn.sm.ai", { type: "button", onclick: () => runNL() }, tx.nlBusy ? "Reading…" : "Filter");
    const nl = h("form.tx-nl", { onsubmit: (e) => { e.preventDefault(); runNL(); } }, h("span.ai-spark", { html: icon("ai") }), nlIn, nlGo);
    function runNL() {
      const text = nlIn.value.trim();
      if (!text) return;
      tx.nlText = text; tx.nlBusy = true;
      nlGo.textContent = "Reading…";
      setTimeout(() => {
        tx.nlBusy = false;
        const f = MB.ai.parseFilter(text);
        if (!Object.keys(f).length) { say("I couldn't turn that into a filter. Try words like “uncategorized”, “over $500”, “last month” or a vendor name."); nlGo.textContent = "Filter"; return; }
        tx.nl = f; tx.ids = null; tx.nlText = "";
        refilter();
      }, U.reduced() ? 0 : 280);
    }
    bar.append(h("div.tx-row1", tabs, nl));
    // Filters
    const search = h("input.input.tx-search", { type: "search", placeholder: "Search description or payee", value: tx.q, "aria-label": "Search description or payee" });
    const onSearch = U.debounce(() => { tx.q = search.value.trim(); refilter(true); }, 220);
    search.addEventListener("input", onSearch);
    search.addEventListener("keydown", (e) => { if (e.key === "Enter") { tx.q = search.value.trim(); refilter(true); } });
    const rev = UI().select(REVIEW_OPTS, tx.review, { "aria-label": "Review status" });
    rev.addEventListener("change", () => { tx.review = rev.value; refilter(); });
    const acc = UI().select([{ value: "", label: "All accounts" }, ...S().accounts().map((a) => ({ value: a.id, label: acctName(a) }))], tx.accountId, { "aria-label": "Account" });
    acc.addEventListener("change", () => { tx.accountId = acc.value; refilter(); });
    const catBtn = h("button.btn.sm.tx-catfilter", { type: "button", onclick: () => catPicker(catBtn, { title: "Any category", onPick: (l) => { tx.ledgerId = l.id; refilter(); } }) });
    catBtn.innerHTML = tx.ledgerId ? `<span class="dot mb-dot" style="--c:${S().ledgerColor(L(tx.ledgerId))}"></span>${esc(L(tx.ledgerId)?.name || "Category")}` : `${icon("tree")}<span>Any category</span>`;
    const catWrap = h("div.tx-catwrap", catBtn, tx.ledgerId ? h("button.btn.sm.ghost.icon", { type: "button", "aria-label": "Clear category", html: icon("x"), onclick: () => { tx.ledgerId = ""; refilter(); } }) : null);
    const tagSel = UI().select([{ value: "", label: "Any tag" }, ...S().tags().map((t) => ({ value: t.id, label: t.name }))], tx.tagId, { "aria-label": "Tag" });
    tagSel.addEventListener("change", () => { tx.tagId = tagSel.value; refilter(); });
    const batchSel = UI().select([{ value: "", label: "Any import" }, ...S().batches().map((b) => ({ value: b.id, label: b.file }))], tx.batchId, { "aria-label": "Import batch" });
    batchSel.addEventListener("change", () => { tx.batchId = batchSel.value; refilter(); });
    const mn = h("input.input.num.tx-amt", { inputmode: "decimal", placeholder: "Min $", value: tx.min, "aria-label": "Minimum amount" });
    const mx = h("input.input.num.tx-amt", { inputmode: "decimal", placeholder: "Max $", value: tx.max, "aria-label": "Maximum amount" });
    const amtErr = h("span.error.tx-amterr", { hidden: true }, "Use a dollar amount, like 75 or 1,250.50");
    const onAmt = U.debounce(() => {
      const bad = [mn, mx].filter((x) => x.value.trim() && !/^\$?[\d,]*\.?\d{0,2}$/.test(x.value.trim()));
      [mn, mx].forEach((x) => { x.classList.toggle("invalid", bad.includes(x)); x.setAttribute("aria-invalid", String(bad.includes(x))); });
      amtErr.hidden = !bad.length;
      if (bad.length) return;
      tx.min = mn.value.trim(); tx.max = mx.value.trim(); refilter(true);
    }, 300);
    [mn, mx].forEach((x) => x.addEventListener("input", onAmt));
    const methods = h("div.tx-methods", { role: "group", "aria-label": "Categorization method" });
    METHOD_ORDER.forEach((m) => methods.append(h(`button.chip.tx-mchip.k-${METHOD[m].kind || "none"}`, { type: "button", "aria-pressed": String(tx.methods.includes(m)), onclick: () => { tx.methods = tx.methods.includes(m) ? tx.methods.filter((x) => x !== m) : METHOD_ORDER.filter((x) => x === m || tx.methods.includes(x)); refilter(); } }, m === "ai" ? "AI" : METHOD[m].label)));
    bar.append(h("div.tx-row2", search, rev, acc, catWrap, tagSel, batchSel, h("div.tx-amts", mn, h("span.faint", "–"), mx), anyFilter() ? h("button.link.small", { type: "button", onclick: () => { clearFilters(); refilter(); } }, "Clear filters") : null), amtErr);
    bar.append(h("div.tx-row3", h("span.small.faint", "Method"), methods));
    // Active chips
    const chips = h("div.tx-chips");
    const chip = (text, onX, kind = "ai") => h(`span.chip.${kind}.tx-fchip`, text, h("button", { type: "button", "aria-label": `Remove filter ${text}`, onclick: onX, html: icon("x") }));
    if (tx.ids) chips.append(chip(`${tx.idsLabel} (${tx.ids.length})`, () => { tx.ids = null; refilter(); }, "rule"));
    if (tx.nl) {
      const nl = tx.nl;
      const rm = (...ks) => () => { ks.forEach((k) => delete nl[k]); if (!Object.keys(nl).length) tx.nl = null; refilter(); };
      if (nl.from) chips.append(chip(nl.periodLabel || `${fmtDate(nl.from)} – ${fmtDate(nl.to)}`, rm("from", "to", "periodLabel")));
      if (nl.direction) chips.append(chip(nl.direction === "in" ? "Money in" : "Money out", rm("direction")));
      if (nl.kind) chips.append(chip(nl.kind === "creditCard" ? "Credit cards" : nl.kind, rm("kind")));
      if (nl.min != null) chips.append(chip(`Over ${money(nl.min, { dp: 0 })}`, rm("min")));
      if (nl.max != null) chips.append(chip(`Under ${money(nl.max, { dp: 0 })}`, rm("max")));
      if (nl.uncategorized) chips.append(chip("Uncategorized", rm("uncategorized")));
      if (nl.reviewed === false) chips.append(chip("To review", rm("reviewed")));
      if (nl.ledgerId) chips.append(chip(`Category: ${L(nl.ledgerId)?.name}`, rm("ledgerId")));
      if (nl.payee) chips.append(chip(`Payee: ${nl.payee}`, rm("payee")));
    }
    if (chips.childNodes.length) bar.append(chips);
    return bar;
  }

  function txGridCard(list) {
    const card = h("div.card.data.tx-gridcard", { style: { "--i": 2 } });
    if (!list.length) {
      card.append(UI().empty({ title: anyFilter() ? "No transactions match these filters" : "No transactions in this period", text: anyFilter() ? "Loosen a filter or clear them all." : "Import a statement or connect Mercury to bring transactions in.", orb: false,
        action: anyFilter() ? UI().btn("Clear filters", { onClick: () => { clearFilters(); refilter(); } }) : !ro() ? UI().btn("Import a statement", { kind: "primary", icon: "upload", onClick: () => go("import") }) : null }));
      return card;
    }
    tx.cursor = U.clamp(tx.cursor, 0, list.length - 1);
    const shown = list.slice(0, tx.limit);
    const t = h("table.t.tx-table", { role: "grid", "aria-label": "Transactions", "aria-rowcount": list.length });
    const selAll = h("input", { type: "checkbox", "aria-label": "Select all matching" });
    const nSel = list.filter((e) => tx.sel.has(e.id)).length;
    selAll.checked = nSel && nSel === list.length; selAll.indeterminate = nSel > 0 && nSel < list.length;
    selAll.addEventListener("change", () => { if (selAll.checked) list.forEach((e) => tx.sel.add(e.id)); else tx.sel.clear(); redrawGrid(); });
    const sortTh = (label, key, cls = "") => {
      const [k, dir] = tx.sort.split("-");
      const on = k === key;
      const th = h(`th.sortable${cls ? `.${cls}` : ""}`, { "aria-sort": on ? (dir === "asc" ? "ascending" : "descending") : "none", tabindex: 0,
        onclick: () => { tx.sort = `${key}-${on && dir === "desc" ? "asc" : "desc"}`; redrawGrid(); },
        onkeydown: (e) => { if (e.key === "Enter") e.currentTarget.click(); } }, label, on ? h("span.tx-sorticon", dir === "asc" ? " ↑" : " ↓") : null);
      return th;
    };
    const thead = h("thead", h("tr", h("th.tx-cb", selAll), sortTh("Date", "date"), h("th", "Description"), h("th.tx-hide-sm", "Account"), h("th", "Category"), h("th.tx-hide-sm", "Review"), sortTh("Amount", "amount", "num")));
    const tbody = h("tbody");
    shown.forEach((e, n) => tbody.append(txRow(e, n)));
    t.append(thead, tbody);
    card.append(h("div.table-wrap.tx-wrap", t));
    if (list.length > shown.length) card.append(h("div.tx-more", h("span.small.faint", `Showing ${shown.length} of ${list.length}`), UI().btn(`Show ${Math.min(200, list.length - shown.length)} more`, { sm: true, onClick: () => { tx.limit += 200; redrawGrid(); } })));
    return card;
  }

  function txRow(e, n) {
    const a = S().account(e.accountId);
    const locked = S().isLocked(e.date);
    const staged = tx.staged.get(e.id);
    const tr = h(`tr.clickable${tx.sel.has(e.id) ? ".is-selected" : ""}${n === tx.cursor ? ".is-cursor" : ""}${locked ? ".is-locked" : ""}`, { "data-id": e.id, "aria-selected": String(tx.sel.has(e.id)) });
    tr.addEventListener("click", (ev) => { if (ev.target.closest("button, input, a")) return; tx.cursor = n; openEntry(e.id, { list: txList().map((x) => x.id) }); });
    const cb = h("input", { type: "checkbox", "aria-label": `Select ${e.payee} ${fmtDate(e.date)}` });
    cb.checked = tx.sel.has(e.id);
    cb.addEventListener("change", () => { cb.checked ? tx.sel.add(e.id) : tx.sel.delete(e.id); tx.cursor = n; redrawGrid(); });
    const flags = h("span.tx-flags");
    const desc = h("td.tx-desc", h("div.tx-dtop", h("b", e.payee || e.desc), flags), e.payee && e.desc && S().norm(e.payee) !== S().norm(e.desc) ? h("small", e.desc) : null);
    // Category cell
    const c = catLabel(e);
    const cat = h("td.tx-cat");
    const editable = !ro() && !locked && !c.split;
    let chipEl;
    if (staged) { const l = L(staged); chipEl = catChip(l.name, S().ledgerColor(l), "is-staged"); }
    else chipEl = catChip(c.text, c.color, c.uncategorized ? "is-unc" : "");
    if (editable) {
      const b = h("button.tx-catbtn", { type: "button", "aria-label": `Category: ${staged ? L(staged).name : c.text}. Change`, onclick: () => { tx.cursor = n; txPick(e, b); } }, chipEl);
      cat.append(b);
    } else cat.append(chipEl);
    if (staged) cat.append(h("span.mb-badge.k-warn", "Pending"));
    else if (!c.uncategorized) cat.append(methodBadge(e));
    // Review toggle
    const revTd = h("td.tx-hide-sm");
    if (ro() || locked) revTd.append(h(`span.tx-rev${e.reviewed ? ".is-on" : ""}`, e.reviewed ? "Reviewed" : "To review"));
    else revTd.append(h(`button.tx-rev${e.reviewed ? ".is-on" : ""}`, { type: "button", "aria-pressed": String(!!e.reviewed), title: "Toggle reviewed (R)", onclick: () => toggleReviewed([e]) }, e.reviewed ? "Reviewed" : "To review"));
    // Flags (inline after the payee)
    if ((e.receiptIds || []).length) flags.append(h("span", { title: `${e.receiptIds.length} receipt attached`, html: icon("paperclip") }));
    const unanswered = (e.comments || []).some((cm) => cm.role === "accountant" && !cm.answered);
    if ((e.comments || []).length) flags.append(h(`span${unanswered ? ".is-hot" : ""}`, { title: unanswered ? "Your accountant asked a question" : "Comments", html: icon("users") }));
    if (locked) flags.append(h("span", { title: `Closed period (through ${fmtDate(S().company().closedThrough, { year: true })})`, html: icon("lock") }));
    if ((e.tags || []).length) flags.append(h("span", { title: e.tags.map((id) => S().tags().find((t) => t.id === id)?.name).filter(Boolean).join(", "), html: icon("flag") }));
    tr.append(h("td.tx-cb", cb), h("td.num.tx-date", fmtDate(e.date)), desc, h("td.tx-acct.tx-hide-sm", { title: acctName(a) }, acctShort(a)), cat, revTd, h(`td.num.tx-amount.${amtCls(e.amount)}`, money(e.amount, { sign: e.amount > 0 })));
    return tr;
  }

  function txPick(e, anchor) {
    const p = proposal(e);
    catPicker(anchor, { entry: e, suggested: [e.suggestion?.ledgerId, p?.ledgerId], onPick: (l) => {
      const cur = S().categoryOf(e).ledger?.id;
      if (l.id === cur) tx.staged.delete(e.id); else tx.staged.set(e.id, l.id);
      redrawGrid();
    } });
  }

  function drawBars(list) {
    $(".tx-bars", document)?.remove();
    if (!tx.refs) return;
    const nSel = tx.sel.size, nSt = tx.staged.size;
    if (!nSel && !nSt) return;
    const bars = h("div.tx-bars.glass", { role: "region", "aria-label": "Actions" });
    if (nSel) {
      const sel = [...tx.sel].map((id) => S().entry(id)).filter(Boolean);
      const g = h("div.tx-bargroup", h("b", `${nSel} selected`));
      if (!ro()) {
        g.append(UI().btn("Mark reviewed", { sm: true, icon: "check", onClick: () => setReview(sel, true) }), UI().btn("Mark to review", { sm: true, onClick: () => setReview(sel, false) }));
        const cb = UI().btn("Categorize…", { sm: true, icon: "tree", onClick: () => bulkCategorize(sel, cb) });
        const tb = UI().btn("Add tag", { sm: true, icon: "flag", onClick: () => tagMenu(tb, sel) });
        g.append(cb, tb, UI().btn("Create a rule from selection", { sm: true, icon: "rule", onClick: () => ruleFromSelection(sel) }));
      }
      g.append(UI().btn("Export CSV", { sm: true, icon: "download", onClick: () => exportCSV(sel) }), UI().btn("Clear", { sm: true, kind: "ghost", onClick: () => { tx.sel.clear(); redrawGrid(); } }));
      bars.append(g);
    }
    if (nSt) {
      bars.append(h("div.tx-bargroup.is-pending", h("b", `${nSt} pending`), UI().btn("Save", { sm: true, kind: "primary", onClick: () => saveStaged() }), UI().btn("Discard changes", { sm: true, kind: "ghost", onClick: () => { tx.staged.clear(); redrawGrid(); say("Discarded the pending category changes."); } })));
    }
    tx.refs.view.append(bars);
  }

  function saveStaged() {
    const items = [...tx.staged.entries()].map(([id, lid]) => [S().entry(id), lid]).filter(([e]) => e && !S().isLocked(e.date) && !S().categoryOf(e).split);
    const skipped = tx.staged.size - items.length;
    if (!items.length) { tx.staged.clear(); redrawGrid(); say("Nothing to save. Closed-period and split rows can't change inline.", { kind: "err" }); return; }
    try {
      S().mutate(items.length === 1 ? `Categorized ${ek(items[0][0])} as ${L(items[0][1]).name}` : `Categorized ${items.length} transactions`, (data) => { for (const [e, lid] of items) S().setCategory(e.id, lid, { method: "manual" })(data); });
      tx.staged.clear();
      const same = items.every(([e, lid]) => lid === items[0][1] && ruleTerm(e) === ruleTerm(items[0][0]));
      say(`${items.length} categor${items.length === 1 ? "y" : "ies"} saved${skipped ? `; ${skipped} closed-period or split row${skipped === 1 ? "" : "s"} skipped` : ""}`, { undo: () => S().undo(), action: same ? ruleOffer(items[0][0], items[0][1]) || undefined : undefined });
    } catch (err) { S().report(err); }
  }
  function setReview(list, val) {
    const ok = list.filter((e) => !S().isLocked(e.date) && !!e.reviewed !== val);
    const locked = list.filter((e) => S().isLocked(e.date)).length;
    if (!ok.length) { say(locked === list.length ? "Entries in a closed period can't be changed." : `Already ${val ? "reviewed" : "to review"}.`, { kind: locked === list.length ? "err" : "" }); return; }
    act(`Marked ${ok.length} ${val ? "reviewed" : "to review"}`, S().setReviewed(ok.map((e) => e.id), val), `${ok.length} marked ${val ? "reviewed" : "to review"}${locked ? `; ${locked} in a closed period skipped` : ""}`);
  }
  function toggleReviewed(list) {
    const e = list[0];
    if (S().isLocked(e.date)) { say("This entry is in a closed period and can't be changed.", { kind: "err" }); return; }
    act(`Marked ${ek(e)} ${e.reviewed ? "to review" : "reviewed"}`, S().setReviewed([e.id], !e.reviewed), `${e.payee} marked ${e.reviewed ? "to review" : "reviewed"}`);
  }
  function bulkCategorize(list, anchor) {
    const ok = list.filter((e) => !S().isLocked(e.date) && !S().categoryOf(e).split);
    const skip = list.length - ok.length;
    if (!ok.length) { say("Split and closed-period rows can't be categorized here.", { kind: "err" }); return; }
    catPicker(anchor, { entry: ok[0], title: `Stage a category for ${ok.length}`, onPick: (l) => {
      ok.forEach((e) => { if (S().categoryOf(e).ledger?.id === l.id) tx.staged.delete(e.id); else tx.staged.set(e.id, l.id); });
      redrawGrid();
      say(`Staged ${l.name} for ${ok.length} of ${list.length}. Save from the bar below.${skip ? ` ${skip} split or closed-period row${skip === 1 ? "" : "s"} skipped.` : ""}`);
    } });
  }
  function tagMenu(anchor, list) {
    const ok = list.filter((e) => !S().isLocked(e.date));
    const apply = (tag) => act(`Tagged ${ok.length} with ${tag.name}`, (data) => { ok.forEach((e) => { const x = data.entries.find((y) => y.id === e.id); x.tags = [...new Set([...(x.tags || []), tag.id])]; }); }, `Tagged ${ok.length} with ${tag.name}${list.length - ok.length ? `; ${list.length - ok.length} in a closed period skipped` : ""}`);
    UI().menu(anchor, [{ header: "Add a tag" }, ...S().tags().map((t) => ({ label: t.name, icon: "flag", onClick: () => apply(t) })), { divider: true }, { label: "New tag…", icon: "plus", onClick: () => newTagDialog((t) => apply(t)) }], { width: 240 });
  }
  function newTagDialog(onMade) {
    const name = UI().input({ placeholder: "e.g. Offsite 2026", autofocus: true });
    const err = h("span.error", { hidden: true }, "Give the tag a name.");
    const d = UI().dialog({ title: "New tag", body: h("div.stack", UI().field("Tag name", name), err),
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn("Create tag", { kind: "primary", onClick: () => {
        const v = name.value.trim();
        if (!v) { err.hidden = false; name.classList.add("invalid"); return; }
        try { const t = S().mutate(`Created tag ${v}`, (data) => { const t0 = { id: U.uid("t"), name: v, group: "", color: "var(--m-cool-blue)" }; data.tags.push(t0); return t0; }); api.close(); onMade?.(t); } catch (e) { S().report(e); }
      } })) });
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") $(".btn.primary", d.el).click(); });
  }
  function ruleFromSelection(list) {
    const terms = [...new Set(list.map((e) => ruleTerm(e)).filter(Boolean))].slice(0, 5);
    const dirs = new Set(list.map((e) => (e.amount > 0 ? "in" : "out")));
    const cats = [...new Set(list.map((e) => S().categoryOf(e)).filter((c) => !c.split && c.ledger && c.ledger.subtype !== "uncategorized").map((c) => c.ledger.id))];
    ruleDialog({ entry: list[0], contains: terms.join(", "), name: list[0].payee, direction: dirs.size === 1 ? [...dirs][0] : "any", choices: cats.length > 1 ? cats.slice(0, 3).map((id) => ({ label: `As ${L(id).name}`, ledgerId: id })) : null, ids: list.map((e) => e.id) });
  }
  function exportCSV(list) {
    const rows = [["Date", "Payee", "Description", "Account", "Category", "Method", "Reviewed", "Amount"]];
    for (const e of list) rows.push([e.date, e.payee, e.desc, acctName(S().account(e.accountId)), catLabel(e).text, METHOD[methodOf(e)].label, e.reviewed ? "Yes" : "No", (e.amount / 100).toFixed(2)]);
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: `transactions-${U.today()}.csv` });
    document.body.append(a); a.click(); a.remove();
    say(`Exported ${list.length} transaction${list.length === 1 ? "" : "s"} to CSV.`);
  }
  function txShortcuts() {
    const rows = [["J / ↓", "Next row"], ["K / ↑", "Previous row"], ["Enter", "Open the transaction"], ["C", "Change category (stages it)"], ["R", "Toggle reviewed"], ["X / Space", "Select the row"], ["J / K in the panel", "Next / previous transaction"], ["Esc", "Close the picker or panel"], ["Z", "Undo the last change"]];
    UI().dialog({ title: "Transactions shortcuts", body: `<table class="t"><tbody>${rows.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join("")}</tbody></table>`, foot: (api) => frag(UI().btn("Done", { kind: "primary", onClick: () => api.close() })) });
  }

  function redrawTx() { if (!tx.refs) return; keepScroll(() => drawTx(tx.refs.view)); }
  /** A filter changed: selection, cursor and paging reset (parity: selection resets when filters change). */
  function refilter(gridOnly = false) { tx.sel.clear(); tx.cursor = 0; tx.limit = 200; gridOnly ? redrawGrid() : redrawTx(); }
  function redrawGrid() {
    if (!tx.refs) return;
    const view = tx.refs.view;
    const list = txList();
    const old = $(".tx-gridcard", view);
    if (!old) return redrawTx();
    keepScroll(() => { old.replaceWith(txGridCard(list)); const p = $(".page-head p", view); if (p) { const ins = U.sum(list.filter((e) => e.amount > 0), (e) => e.amount), outs = U.sum(list.filter((e) => e.amount < 0), (e) => e.amount); p.textContent = list.length ? `${list.length} transaction${list.length === 1 ? "" : "s"} · ${money(ins, { dp: 0 })} in · ${money(-outs, { dp: 0 })} out${tx.ids ? "" : ` · ${tx.nl?.periodLabel || MB.app.periodLabel()}`}` : "No transactions match these filters."; } drawBars(list); });
  }

  function txKey(e) {
    if (!tx.refs || !keyOk(e) || UI().overlayOpen() || afterG()) return;
    const list = txList();
    if (!list.length) return;
    const k = e.key.toLowerCase();
    const cur = list[tx.cursor];
    const moveTo = (n) => { tx.cursor = U.clamp(n, 0, Math.min(list.length, tx.limit) - 1); $$(".tx-table tbody tr", tx.refs.view).forEach((r, i) => r.classList.toggle("is-cursor", i === tx.cursor)); $(".tx-table tbody tr.is-cursor", tx.refs.view)?.scrollIntoView({ block: "nearest" }); };
    if (k === "j" || e.key === "ArrowDown") { e.preventDefault(); moveTo(tx.cursor + 1); }
    else if (k === "k" || e.key === "ArrowUp") { e.preventDefault(); moveTo(tx.cursor - 1); }
    else if (e.key === "Enter" && cur) { e.preventDefault(); openEntry(cur.id, { list: list.map((x) => x.id) }); }
    else if (k === "c" && cur) {
      e.preventDefault();
      if (ro()) return;
      if (S().isLocked(cur.date)) { say("This entry is in a closed period and can't be changed.", { kind: "err" }); return; }
      if (S().categoryOf(cur).split) { say("Split transactions change in the panel. Press Enter to open it."); return; }
      txPick(cur, $(".tx-table tbody tr.is-cursor .tx-catbtn", tx.refs.view) || $(".tx-table tbody tr.is-cursor", tx.refs.view));
    } else if (k === "r" && cur && !ro()) { e.preventDefault(); toggleReviewed([cur]); }
    else if ((k === "x" || e.key === " ") && cur) { e.preventDefault(); tx.sel.has(cur.id) ? tx.sel.delete(cur.id) : tx.sel.add(cur.id); redrawGrid(); }
  }

  /* ---- Split editor (panel + inbox dialog) */
  function splitEditor(e, { onSaved, onCancel } = {}) {
    const dirOut = e.amount < 0;
    const total = Math.abs(e.amount);
    const toDisplay = (c) => (dirOut ? c : -c);
    const draftKey = e.id;
    let rows = pn.split?.entryId === draftKey ? pn.split.rows : S().categoryLines(e).map((ln) => ({ ledgerId: ln.ledgerId, val: (toDisplay(ln.amount) / 100).toFixed(2), memo: ln.memo || "" }));
    if (!rows.length) rows = [{ ledgerId: null, val: (total / 100).toFixed(2), memo: "" }];
    if (rows.length === 1 && L(rows[0].ledgerId)?.subtype === "uncategorized") rows[0].ledgerId = proposal(e)?.ledgerId || null;
    const state = { entryId: draftKey, rows, dirty: pn.split?.entryId === draftKey ? pn.split.dirty : false };
    pn.split = state;
    const el = h("div.tx-split");
    const draw = () => {
      el.innerHTML = "";
      const tbl = h("div.tx-split-rows");
      state.rows.forEach((r, i) => {
        const lb = h("button.btn.sm.mb-catbtn", { type: "button", onclick: () => catPicker(lb, { entry: e, onPick: (l) => { r.ledgerId = l.id; state.dirty = true; draw(); } }) });
        lb.innerHTML = r.ledgerId ? `<span class="dot mb-dot" style="--c:${S().ledgerColor(L(r.ledgerId))}"></span><span>${esc(L(r.ledgerId)?.name || "Choose")}</span>` : "<span>Choose a category</span>";
        if (!r.ledgerId) lb.classList.add("is-missing");
        const v = h("input.input.num", { inputmode: "decimal", value: r.val, "aria-label": `Amount for line ${i + 1}` });
        v.addEventListener("input", () => { r.val = v.value; state.dirty = true; foot(); v.classList.toggle("invalid", !okAmt(v.value)); });
        const m = h("input.input", { value: r.memo, placeholder: "Memo", "aria-label": `Memo for line ${i + 1}` });
        m.addEventListener("input", () => { r.memo = m.value; state.dirty = true; foot(); });
        const x = state.rows.length > 1 ? h("button.btn.ghost.icon.sm", { type: "button", "aria-label": `Remove line ${i + 1}`, html: icon("x"), onclick: () => { state.rows.splice(i, 1); state.dirty = true; draw(); } }) : h("span");
        tbl.append(h("div.tx-split-row", lb, v, m, x));
      });
      el.append(tbl);
      const ft = h("div.tx-split-foot");
      el.append(ft);
      foot();
    };
    const remaining = () => total - U.sum(state.rows, (r) => { const c = U.parseMoney(r.val); return Number.isFinite(c) ? c : 0; });
    function foot() {
      const ft = $(".tx-split-foot", el);
      if (!ft) return;
      ft.innerHTML = "";
      const rem = remaining();
      const valid = state.rows.every((r) => r.ledgerId && okAmt(r.val));
      const add = UI().btn("Add split", { sm: true, icon: "plus", onClick: () => { state.rows.push({ ledgerId: null, val: rem > 0 ? (rem / 100).toFixed(2) : "", memo: "" }); state.dirty = true; draw(); } });
      const readout = h(`span.tx-remaining.num${rem === 0 ? ".is-zero" : ""}`, { role: "status" }, rem === 0 ? "Remaining $0.00 · balanced" : `Remaining ${money(rem)}`);
      const save = UI().btn("Save splits", { sm: true, kind: "primary", disabled: !state.dirty || !valid || rem !== 0, onClick: () => doSave() });
      const hint = !valid ? "Every line needs a category and an amount above $0." : rem !== 0 ? `The lines must add up to ${money(total)} exactly.` : "";
      ft.append(add, readout, h("span.spacer"));
      if (state.dirty || onCancel) ft.append(UI().btn(state.dirty ? "Discard" : "Cancel", { sm: true, kind: "ghost", onClick: () => { pn.split = null; onCancel?.(); } }));
      ft.append(save);
      if (hint && state.dirty) ft.append(h("span.small.faint.tx-split-hint", hint));
    }
    function doSave() {
      const parts = state.rows.map((r) => ({ ledgerId: r.ledgerId, amount: U.parseMoney(r.val) * (dirOut ? 1 : -1), memo: r.memo.trim() || undefined }));
      try {
        if (parts.length === 1) S().mutate(`Categorized ${ek(e)} as ${L(parts[0].ledgerId).name}`, (data) => S().setCategory(e.id, parts[0].ledgerId, { method: "manual" })(data));
        else S().mutate(`Split ${ek(e)} into ${parts.length}`, S().setSplit(e.id, parts));
        pn.split = null;
        say(parts.length === 1 ? `Filed ${e.payee} under ${L(parts[0].ledgerId).name}` : `Split ${e.payee} into ${parts.length} categories`, { undo: () => S().undo(), action: parts.length === 1 ? ruleOffer(e, parts[0].ledgerId) || undefined : undefined });
        onSaved?.();
      } catch (err) { S().report(err); }
    }
    draw();
    return { el, state };
  }

  /* ---- Entry side panel */
  const pn = { id: null, tab: "txn", list: [], api: null, split: null, splitOpen: false, nav: null };
  const PANEL_TABS = [["txn", "Transaction"], ["je", "Journal entry"], ["why", "Why"], ["comments", "Comments"], ["history", "History"]];
  function guardSplit(then) {
    if (!pn.split?.dirty) { pn.split = null; pn.splitOpen = false; then(); return; }
    UI().confirm({ title: "Discard unsaved split changes?", message: "Your split lines haven't been saved.", confirmLabel: "Discard changes", danger: true }).then((ok) => { if (ok) { pn.split = null; pn.splitOpen = false; then(); } });
  }
  function openEntryPanel(id, { list, tab } = {}) {
    const e = S().entry(id);
    if (!e) { say("That transaction isn't in these books anymore.", { kind: "err" }); return; }
    if (list) pn.list = list.includes(id) ? list : [id, ...list];
    else if (!pn.api) pn.list = [id];
    if (pn.api) { guardSplit(() => { pn.id = id; if (tab) pn.tab = tab; drawPanel(); }); return; }
    pn.id = id; pn.tab = tab || "txn"; pn.split = null; pn.splitOpen = false;
    const prev = h("button.btn.ghost.icon.sm", { type: "button", "aria-label": "Previous transaction (K)", html: icon("back"), onclick: () => stepPanel(-1) });
    const next = h("button.btn.ghost.icon.sm", { type: "button", "aria-label": "Next transaction (J)", html: icon("arrow"), onclick: () => stepPanel(1) });
    pn.nav = { prev, next, pos: h("small.faint.num") };
    pn.api = UI().sheet({ title: e.payee || e.desc, wide: true, head: h("div.tx-pnav", pn.nav.prev, pn.nav.pos, pn.nav.next), body: h("div"),
      onClose: () => {
        document.removeEventListener("keydown", panelKey);
        if (pn.split?.dirty) say("Your unsaved split was discarded.");
        pn.api = null; pn.split = null; pn.splitOpen = false;
        const row = tx.refs && $(`.tx-table tr[data-id="${CSS.escape(pn.id)}"]`, tx.refs.view);
        if (row) setTimeout(() => (row.querySelector(".tx-catbtn, input") || row).focus?.(), 300);
      } });
    document.addEventListener("keydown", panelKey);
    drawPanel();
  }
  function stepPanel(d) {
    const i = pn.list.indexOf(pn.id);
    const nid = pn.list[i + d];
    if (!nid) return;
    guardSplit(() => {
      pn.id = nid;
      if (tx.refs) { const n = txList().findIndex((x) => x.id === nid); if (n > -1) { tx.cursor = n; $$(".tx-table tbody tr", tx.refs.view).forEach((r, k) => r.classList.toggle("is-cursor", k === n)); } }
      drawPanel();
    });
  }
  function panelKey(e) {
    if (!pn.api || !keyOk(e) || $(".popover, .dialog")) return;
    const k = e.key.toLowerCase();
    if (k === "j") { e.preventDefault(); stepPanel(1); }
    else if (k === "k") { e.preventDefault(); stepPanel(-1); }
  }
  function refreshPanel() {
    if (!pn.api) return;
    if (!S().entry(pn.id)) { pn.api.close(); return; }
    drawPanel();
  }
  function drawPanel() {
    const e = S().entry(pn.id);
    if (!e || !pn.api) return;
    const a = S().account(e.accountId);
    pn.api.setTitle(e.payee || e.desc || `Journal entry #${e.number}`, `${esc(fmtDate(e.date, { year: true }))} · ${esc(acctName(a))}`);
    const i = pn.list.indexOf(pn.id);
    pn.nav.prev.disabled = i <= 0; pn.nav.next.disabled = i < 0 || i >= pn.list.length - 1;
    pn.nav.pos.textContent = pn.list.length > 1 && i > -1 ? `${i + 1} of ${pn.list.length}` : "";
    const nC = (e.comments || []).filter((c) => c.role === "accountant" && !c.answered).length;
    const body = h("div.tx-panel");
    const tabs = UI().tabs(PANEL_TABS.map(([id, label]) => ({ id, label, badge: id === "comments" && nC ? nC : null })), pn.tab, (id) => guardSplit(() => { pn.tab = id; drawPanel(); }));
    const content = h("div.tx-pcontent");
    body.append(tabs, content);
    const fn = { txn: panelTxn, je: panelJE, why: panelWhy, comments: panelComments, history: panelHistory }[pn.tab] || panelTxn;
    content.append(fn(e));
    const sc = $(".sheet-body", pn.api.el)?.scrollTop || 0;
    pn.api.setBody(body);
    const sb = $(".sheet-body", pn.api.el); if (sb) sb.scrollTop = sc;
    pn.api.setFoot(null);
  }

  function panelTxn(e) {
    const wrap = h("div.stack");
    const locked = S().isLocked(e.date);
    const a = S().account(e.accountId);
    const editable = !ro() && !locked && !!e.accountId;
    const heroChips = h("div.row.wrap", UI().chip(e.amount >= 0 ? "Money in" : "Money out", { kind: e.amount >= 0 ? "ok" : "" }), e.reviewed ? UI().chip("Reviewed", { kind: "ok" }) : UI().chip("To review", { kind: "warn" }), methodBadge(e), locked ? h("span.chip.locked", { html: `${icon("lock")}Closed period` }) : null);
    wrap.append(h("div.tx-hero", h(`div.num.tx-hero-amt.${amtCls(e.amount)}`, money(e.amount, { sign: true })), heroChips));
    if (locked) {
      const c = UI().callout("warn", `This period is closed (books closed through ${fmtDate(S().company().closedThrough, { year: true })}).`, "Closed entries never change. A correcting entry, dated in an open month, fixes it and is listed for your accountant.");
      if (!ro()) c.querySelector("div").append(h("div", { style: { marginTop: "10px" } }, UI().btn("Post a correcting entry", { kind: "primary", sm: true, icon: "journal", onClick: () => { pn.api?.close(); go("journal", { correct: e.id }); } })));
      wrap.append(c);
    } else if (ro()) wrap.append(UI().callout("info", "Read-only", "This is the Mercury mirror. Nothing here can change."));
    // Facts
    const other = e.transferId && S().entries().find((x) => x.transferId === e.transferId && x.id !== e.id);
    const batch = e.batchId && S().batches().find((b) => b.id === e.batchId);
    const kv = h("dl.kv");
    const fact = (k, v) => { if (v == null || v === "") return; kv.append(h("dt", k), h("dd", v)); };
    fact("Account", acctName(a));
    fact("Date", fmtDate(e.date, { year: true }));
    fact("Payee", e.payee);
    fact("Description", h("span.tx-rawdesc", e.desc));
    fact("Source", `${e.source === "csv" ? "Card statement (CSV)" : e.source === "pdf" ? "Statement (PDF)" : e.source === "mercury" ? "Mercury sync" : "Entered by hand"}${batch ? ` · ${batch.file}` : ""}`);
    if (other) fact("Transfer", h("button.link", { type: "button", onclick: () => openEntry(other.id) }, `↔ ${acctName(S().account(other.accountId))} · ${fmtDate(other.date)}`));
    if (e.mercury && S().d().mercury?.connected) { const ml = e.mercury.ledgerCode ? S().ledgerByCode(e.mercury.ledgerCode) : null; fact("Mercury category", h("span", ml ? `${ml.name} (${e.mercury.method})` : `Same as ours (${e.mercury.method})`, " · ", h("button.link", { type: "button", onclick: () => { pn.api?.close(); go("mercury-comparison"); } }, "Compare"))); }
    wrap.append(kv);
    // Category / split
    const catSec = h("section.tx-psec", h("h3", "Category"));
    const c = S().categoryOf(e);
    if (editable && (c.split || pn.splitOpen)) {
      catSec.append(splitEditor(e, { onSaved: () => { pn.splitOpen = false; }, onCancel: () => { pn.splitOpen = false; drawPanel(); } }).el);
    } else if (editable) {
      const cl = catLabel(e);
      const b = h("button.btn.mb-catbtn", { type: "button", onclick: () => catPicker(b, { entry: e, suggested: [e.suggestion?.ledgerId], onPick: (l) => { tx.staged.delete(e.id); categorize(e, l.id); } }) });
      b.innerHTML = `<span class="dot mb-dot" style="--c:${cl.color}"></span><span>${esc(cl.text)}</span>${icon("chevDown")}`;
      catSec.append(h("div.row.wrap", b, UI().btn("Split", { sm: true, icon: "split", onClick: () => { pn.splitOpen = true; drawPanel(); } })));
      if (tx.staged.has(e.id)) catSec.append(h("p.small.warnt", `Pending in the grid: ${L(tx.staged.get(e.id))?.name}. Save it there, or pick here to save now.`));
    } else catSec.append(linesTable(e));
    // Suggestions (category + receipt)
    const prop = S().isUncategorized(e) ? proposal(e) : null;
    const sug = prop?.ledgerId ? prop : null;
    const rec = (e.receiptIds || []).map((id) => S().receipts().find((r) => r.id === id)).find((r) => r?.suggestedLedgerId && r.suggestedLedgerId !== c.ledger?.id);
    for (const [s, from] of [[sug, sug?.by], [rec ? { ledgerId: rec.suggestedLedgerId } : null, "the receipt"]]) {
      if (!s || !L(s.ledgerId) || c.split) continue;
      const row = h("div.tx-sug", h("span.ai-spark", { html: icon("ai") }), h("span.grow", `Suggested: ${L(s.ledgerId).name} (from ${from}${s.confidence ? `, ${Math.round(s.confidence * 100)}% sure` : ""})`));
      if (!ro()) row.append(UI().btn(`Use suggested category: ${L(s.ledgerId).name}`, { sm: true, disabled: locked, title: locked ? "Closed period: use a correcting entry" : "", onClick: () => categorize(e, s.ledgerId, { label: `Used suggested category for ${ek(e)}: ${L(s.ledgerId).name}` }) }));
      catSec.append(row);
      if (locked) catSec.append(h("p.small.faint", "Suggestions can't be applied in a closed period."));
    }
    wrap.append(catSec);
    // Memo
    const memoSec = h("section.tx-psec", h("h3", "Memo"));
    if (editable) {
      const ta = h("textarea.textarea", { rows: 2, placeholder: "Add a note for yourself or your accountant", "aria-label": "Memo" });
      ta.value = e.memo || "";
      const saveMemo = () => { const v = ta.value.trim(); if (v === (e.memo || "")) return; act(`Edited memo on ${ek(e)}`, (data) => { data.entries.find((y) => y.id === e.id).memo = v; }, "Memo saved"); };
      ta.addEventListener("blur", saveMemo);
      ta.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); saveMemo(); } });
      memoSec.append(ta, h("small.faint", "Saves when you leave the box. ⌘Enter saves now."));
    } else memoSec.append(h("p", e.memo || h("span.faint", "No memo")));
    wrap.append(memoSec);
    // Tags
    const tagSec = h("section.tx-psec", h("h3", "Tags"));
    const tagRow = h("div.row.wrap");
    (e.tags || []).forEach((id) => { const t = S().tags().find((x) => x.id === id); if (!t) return; const ch = h("span.chip", h("span.dot", { style: { "--c": t.color || "var(--m-cool-blue)" } }), t.name); if (editable) ch.append(h("button.tx-chipx", { type: "button", "aria-label": `Remove tag ${t.name}`, html: icon("x"), onclick: () => act(`Removed tag ${t.name} from ${ek(e)}`, (data) => { const x = data.entries.find((y) => y.id === e.id); x.tags = x.tags.filter((z) => z !== id); }, `Removed ${t.name}`) })); tagRow.append(ch); });
    if (!(e.tags || []).length) tagRow.append(h("span.small.faint", "No tags"));
    if (editable) { const tb = UI().btn("Add tag", { sm: true, kind: "ghost", icon: "plus", onClick: () => tagMenu(tb, [e]) }); tagRow.append(tb); }
    tagSec.append(tagRow);
    wrap.append(tagSec);
    // Reviewed
    if (editable) wrap.append(h("section.tx-psec", UI().settingRow("Reviewed", e.reviewed ? "You've checked this one." : "Waiting in your inbox.", UI().toggle(e.reviewed, (v) => act(`Marked ${ek(e)} ${v ? "reviewed" : "to review"}`, S().setReviewed([e.id], v), `${e.payee} marked ${v ? "reviewed" : "to review"}`), "Reviewed"))));
    // Receipts
    wrap.append(panelReceipts(e));
    return wrap;
  }
  function linesTable(e) {
    const t = h("table.t.tx-lines");
    t.innerHTML = `<thead><tr><th>Ledger</th><th class="num">Amount</th><th>Memo</th></tr></thead><tbody>${S().categoryLines(e).map((ln) => { const l = L(ln.ledgerId); return `<tr><td><span class="dot mb-dot" style="--c:${S().ledgerColor(l)}"></span> ${esc(l ? `${l.code} ${l.name}` : "—")}</td><td class="num">${money(Math.abs(ln.amount))}</td><td class="muted">${esc(ln.memo || "")}</td></tr>`; }).join("")}</tbody>`;
    return h("div.table-wrap", t);
  }
  function panelReceipts(e) {
    const sec = h("section.tx-psec", h("h3", "Receipts"));
    const recs = (e.receiptIds || []).map((id) => S().receipts().find((r) => r.id === id)).filter(Boolean);
    const grid = h("div.tx-rgrid");
    recs.forEach((r) => grid.append(h("figure.tx-rthumb", h("div", { html: receiptSVG(r) }), h("figcaption", h("b", r.merchant), h("small.faint", `${fmtDate(r.date)} · ${money(r.total)}`),
      !ro() ? h("button.link.small", { type: "button", onclick: () => act(`Detached receipt ${r.merchant} from ${ek(e)}`, (data) => { const x = data.entries.find((y) => y.id === e.id); x.receiptIds = x.receiptIds.filter((z) => z !== r.id); const rr = data.receipts.find((z) => z.id === r.id); rr.entryId = null; rr.status = "inbox"; }, "Receipt detached and back in your receipts inbox. The books didn't change.") }, "Detach") : null))));
    if (!recs.length) grid.append(h("p.small.faint", e.amount < -7500 ? "No receipt yet. Expenses over $75 should have one." : "No receipt attached."));
    sec.append(grid);
    if (!ro() && e.accountId) {
      const inboxR = S().receipts().filter((r) => r.status === "inbox");
      const ab = UI().btn(`Attach from inbox${inboxR.length ? ` (${inboxR.length})` : ""}`, { sm: true, icon: "paperclip", disabled: !inboxR.length, onClick: () => UI().menu(ab, [{ header: "Receipts waiting for a match" }, ...inboxR.map((r) => ({ label: `${r.merchant || "Receipt"} · ${r.date ? fmtDate(r.date) : "no date"} · ${r.total ? money(r.total) : "no total"}`, icon: "receipt", onClick: () => attachReceipt(r.id, e.id) }))], { width: 320 }) });
      sec.append(h("div.row.wrap", ab, UI().btn("Upload a receipt", { sm: true, kind: "ghost", icon: "upload", onClick: () => { pn.api?.close(); go("receipts", { upload: true, forEntry: e.id, back: MB.app.current }); } })), h("small.faint", "Attaching a receipt never changes the books."));
    }
    return sec;
  }
  function attachReceipt(rid, eid) {
    const r = S().receipts().find((x) => x.id === rid), e = S().entry(eid);
    if (!r || !e) return;
    act(`Attached receipt ${r.merchant} to ${ek(e)}`, (data) => {
      const rr = data.receipts.find((x) => x.id === rid);
      if (rr.entryId) { const old = data.entries.find((y) => y.id === rr.entryId); if (old) old.receiptIds = (old.receiptIds || []).filter((z) => z !== rid); }
      rr.status = "matched"; rr.entryId = eid;
      const x = data.entries.find((y) => y.id === eid); x.receiptIds = [...new Set([...(x.receiptIds || []), rid])];
    }, `Attached to ${e.payee} · ${fmtDate(e.date)}. The books didn't change.`);
  }
  function panelJE(e) {
    const wrap = h("div.stack");
    const t = h("table.t.tx-lines");
    const lines = e.lines;
    const dr = U.sum(lines.filter((l) => l.amount > 0), (l) => l.amount), cr = -U.sum(lines.filter((l) => l.amount < 0), (l) => l.amount);
    t.innerHTML = `<thead><tr><th>Ledger account</th><th class="num">Debit</th><th class="num">Credit</th><th>Memo</th></tr></thead><tbody>${lines.map((ln) => { const l = L(ln.ledgerId); return `<tr><td>${esc(l ? `${l.code} ${l.name}` : "—")}</td><td class="num">${ln.amount > 0 ? money(ln.amount) : ""}</td><td class="num">${ln.amount < 0 ? money(-ln.amount) : ""}</td><td class="muted">${esc(ln.memo || "")}</td></tr>`; }).join("")}<tr class="total"><td>Total</td><td class="num">${money(dr)}</td><td class="num">${money(cr)}</td><td>${dr === cr ? '<span class="chip ok">Balanced</span>' : '<span class="chip err">Out of balance</span>'}</td></tr></tbody>`;
    wrap.append(h("p.muted.small", "Debits on the left, credits on the right. Money into a bank account is a debit to that account."), h("div.table-wrap", t));
    if (e.correctedBy) { const c = S().entry(e.correctedBy); if (c) wrap.append(UI().callout("info", `Corrected by journal entry #${c.number}`, `Posted ${esc(fmtDate(c.date, { year: true }))}: ${esc(c.memo || "")}`)); }
    const adj = S().entries().filter((x) => x.adjustsId === e.id);
    adj.forEach((x) => wrap.append(UI().callout("info", `Adjusted by journal entry #${x.number}`, esc(x.memo))));
    return wrap;
  }
  function panelWhy(e) {
    const wrap = h("div.stack");
    const m = methodOf(e);
    const unc = S().isUncategorized(e);
    const src = m === "manual" ? "Categorized by you" : unc ? "Not categorized yet" : m === "rule" ? "Categorized by a rule" : m === "ai" ? `Categorized by ${aiName()}` : m === "matched" ? "Matched to another record" : "Categorized automatically on import";
    const conf = e.confidence != null ? Math.round(e.confidence * 100) : null;
    const card = h("div.tx-why");
    card.append(h("div.row", methodBadge(e), h("b", src), h("span.spacer"), conf != null && m !== "manual" ? h("span.num.muted", `${conf}% sure`) : null));
    if (conf != null && m !== "manual") card.append(h("div.inbox-conf", h("i", { style: { "--w": `${conf}%` } })));
    card.append(h("p", h("b", "Evidence: "), e.why?.text || (unc ? "Nothing matched a rule or an earlier transaction." : "No reason was recorded for this one.")));
    const rule = e.why?.ruleId && S().rules().find((r) => r.id === e.why.ruleId);
    if (rule) card.append(h("p.small", `Rule: ${rule.name} (matched '${rule.contains[0]}') · applied ${rule.hits} time${rule.hits === 1 ? "" : "s"} · `, h("button.link", { type: "button", onclick: () => { pn.api?.close(); go("rules"); } }, "Open rules")));
    if (m === "ai" || e.suggestion) { const p = MB.ai.providerFor("categories"); card.append(h("p.small.faint", p ? `Provider: ${e.suggestion?.by || p.name} · data sent to ${p.sendsTo}` : "No AI provider is on.")); }
    wrap.append(card);
    if (e.suggestion && unc) {
      const s = e.suggestion, l = L(s.ledgerId);
      wrap.append(h("div.tx-sug", h("span.ai-spark", { html: icon("ai") }), h("span.grow", `Suggested: ${l?.name} by ${s.by}, ${Math.round((s.confidence || 0) * 100)}% sure. ${s.why || ""}`),
        !ro() ? UI().btn("Use suggested category", { sm: true, disabled: S().isLocked(e.date), onClick: () => categorize(e, s.ledgerId, { label: `Used suggested category for ${ek(e)}: ${l?.name}` }) }) : null));
    }
    if (e.mercury) { const ml = e.mercury.ledgerCode ? S().ledgerByCode(e.mercury.ledgerCode) : null; wrap.append(h("p.small.muted", `Mercury Books: ${ml ? ml.name : "same category as ours"} (${e.mercury.method}).`)); }
    if (!ro() && e.accountId) wrap.append(h("div.row", UI().btn("Make a rule", { icon: "rule", onClick: () => ruleDialog({ entry: e }) }), h("small.faint", "Rules suggest; you still review.")));
    return wrap;
  }
  function panelComments(e) {
    const wrap = h("div.stack");
    const list = e.comments || [];
    if (!list.length) wrap.append(UI().empty({ title: "No questions yet", text: "Your accountant's questions show up here and in your inbox.", orb: false }));
    list.forEach((c, idx) => {
      const isQ = c.role === "accountant";
      const row = h(`div.tx-comment${isQ ? ".is-acct" : ""}`, h("span.avatar", { "aria-hidden": "true" }, c.who.split(" ").map((w) => w[0]).slice(0, 2).join("")),
        h("div.grow", h("div.row", h("b", c.who), h("small.faint", `${c.role === "accountant" ? "Accountant" : "Owner"} · ${MB.app.timeAgo(c.at)}`), isQ && c.answered ? UI().chip("Answered", { kind: "ok" }) : null), h("p", c.text)));
      if (isQ && !c.answered && !ro()) row.querySelector(".grow").append(UI().btn("Mark answered", { sm: true, icon: "check", onClick: () => act(`Marked ${c.who}'s question on ${ek(e)} answered`, (data) => { data.entries.find((y) => y.id === e.id).comments[idx].answered = true; }, "Marked answered") }));
      wrap.append(row);
    });
    if (!ro()) {
      const ta = h("textarea.textarea", { rows: 3, placeholder: "Reply to your accountant", "aria-label": "Reply" });
      const err = h("span.error", { hidden: true }, "Write a reply first.");
      wrap.append(h("div.field", ta, err), h("div.row", UI().btn("Reply", { kind: "primary", sm: true, icon: "send", onClick: () => {
        const v = ta.value.trim();
        if (!v) { err.hidden = false; ta.classList.add("invalid"); return; }
        act(`Replied on ${ek(e)}`, (data) => { const x = data.entries.find((y) => y.id === e.id); x.comments = [...(x.comments || []), { id: U.uid("cm"), who: S().user().name, role: "owner", at: new Date().toISOString(), text: v }]; }, "Reply posted");
      } }), h("small.faint", "Comments never change the books, even in a closed period.")));
    }
    return wrap;
  }
  function panelHistory(e) {
    const wrap = h("div.stack");
    const key = e.payee || e.desc;
    const dl = fmtDate(e.date);
    const datePat = new RegExp(`\\b(${U.MONTHS.join("|")}) \\d{1,2}\\b`);
    const rows = S().audit().filter((a) => key && a.what.includes(key) && (a.what.includes(dl) || !datePat.test(a.what)));
    const list = h("div");
    rows.forEach((a) => list.append(h("div.list-row", h("span.tx-hdot", { "aria-hidden": "true" }), h("div.grow", h("b", a.what), h("small", `${new Date(a.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · ${a.who}`)))));
    list.append(h("div.list-row", h("span.tx-hdot.is-first", { "aria-hidden": "true" }), h("div.grow", h("b", e.accountId ? `Posted from ${e.source === "csv" ? "a card statement" : e.source === "mercury" ? "Mercury sync" : "a manual entry"}` : `Posted journal entry #${e.number}`), h("small", fmtDate(e.date, { year: true })))));
    if (!rows.length) wrap.append(h("p.small.faint", "No changes since import."));
    wrap.append(list);
    return wrap;
  }

  window.addEventListener("beforeunload", (ev) => { if (tx.staged.size) { ev.preventDefault(); ev.returnValue = ""; } });

  MB.screen("transactions", {
    title: "Transactions", icon: "list", period: true,
    render: renderTransactions,
    onChange() {
      if (!tx.refs) return false;
      for (const id of [...tx.staged.keys()]) if (!S().entry(id)) tx.staged.delete(id);
      for (const id of [...tx.sel]) if (!S().entry(id)) tx.sel.delete(id);
      redrawTx();
      refreshPanel();
      return true;
    },
  });

  MB.screen("inbox", {
    title: "Inbox", icon: "inbox",
    render: renderInbox,
    onChange(evt, view) {
      if (!ib.refs || ro()) return false;
      keepScroll(() => updateInbox());
      bump('.nav a[href="#inbox"] .badge');
      refreshPanel();
      return true;
    },
  });

  /* =================================================================== RECEIPTS */
  const rc = { tab: "inbox", status: [], forEntry: null, back: null, refs: null, busy: false };
  const RC_TABS = [["inbox", "Needs a match"], ["matched", "Matched"], ["dismissed", "Dismissed"]];

  /** Auto-attach only when the best score ≥ 0.75 and it leads the next by ≥ 0.15 (spec §4.9). */
  function clearWinner(cands) {
    const [a, b] = cands;
    return a && a.score >= 0.75 && (!b || a.score - b.score >= 0.15) ? a : null;
  }
  function liveCandidates(r) {
    if (!r.total || !r.date) return [];
    const taken = new Set(S().receipts().filter((x) => x.status === "matched" && x.id !== r.id).map((x) => x.entryId));
    return MB.ai.matchReceipt(r).filter((c) => !taken.has(c.entryId) && !(S().entry(c.entryId)?.receiptIds || []).length);
  }
  const suggestFromMerchant = (merchant, total) => (merchant ? MB.ai.suggest({ id: "rc_tmp", payee: merchant, desc: merchant.toUpperCase(), amount: -(total || 0), accountId: null, lines: [] })?.ledgerId || null : null);
  const resolveReceiptTask = (data, entryId) => data.tasks.filter((t) => t.kind === "missingReceipt" && t.status === "open" && (t.entryIds || []).includes(entryId)).forEach((t) => { t.status = "resolved"; t.note = "Receipt attached"; });
  const linkReceipt = (data, rr, entryId) => {
    if (rr.entryId) { const old = data.entries.find((y) => y.id === rr.entryId); if (old) old.receiptIds = (old.receiptIds || []).filter((z) => z !== rr.id); }
    rr.status = "matched"; rr.entryId = entryId;
    const x = data.entries.find((y) => y.id === entryId);
    if (x) x.receiptIds = [...new Set([...(x.receiptIds || []), rr.id])];
    resolveReceiptTask(data, entryId);
  };

  /** Simulated sample receipts drawn from this business's own recent spending, so matching works on any business. */
  function sampleReceipts() {
    const used = new Set(S().receipts().map((r) => r.entryId).filter(Boolean));
    const pool = S().entries().filter((e) => e.accountId && e.amount < -1500 && !(e.receiptIds || []).length && !used.has(e.id) && !S().isLocked(e.date) && e.payee).sort((a, b) => b.date.localeCompare(a.date));
    const out = [];
    const wanted = S().tasks().filter((t) => t.kind === "missingReceipt").flatMap((t) => t.entryIds || []);
    const a = pool.find((e) => wanted.includes(e.id)) || pool.find((e) => e.amount <= -7500) || pool[0];
    if (a) out.push({ name: `${a.payee.toLowerCase().replace(/[^a-z]+/g, "-")}-${a.date}.jpg`, fields: { merchant: a.payee, date: a.date, total: -a.amount, tax: Math.round(-a.amount * 0.07) } });
    const b = pool.find((e) => e !== a && e.amount > -20000 && !/bank|transfer|payroll/i.test(e.desc));
    if (b) { const total = Math.round(-b.amount / 1.18); out.push({ name: `${b.payee.toLowerCase().replace(/[^a-z]+/g, "-")}-tip.png`, fields: { merchant: b.payee, date: U.addDays(b.date, -1) < firstOpenDay() ? b.date : U.addDays(b.date, -1), total, tax: Math.round(total * 0.08) } }); }
    out.push({ name: "harbor-hardware-receipt.pdf", fields: { merchant: "Harbor Hardware", date: U.addDays(U.today(), -2), total: 3817, tax: 289 } });
    return out;
  }
  /** "Reading" a real file: the prototype can't OCR, so it reads the fields of a recent unreceipted charge (or the entry you came from). */
  function simulatedRead(file, n) {
    const target = rc.forEntry && S().entry(rc.forEntry);
    if (target && n === 0) return { merchant: target.payee, date: target.date, total: -target.amount, tax: Math.round(-target.amount * 0.07) };
    const pool = S().entries().filter((e) => e.accountId && e.amount < -1500 && !(e.receiptIds || []).length && !S().isLocked(e.date)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 12);
    let hsh = 0; for (const ch of file.name) hsh = (hsh * 31 + ch.charCodeAt(0)) >>> 0;
    const e = pool[(hsh + n) % Math.max(1, pool.length)];
    return e ? { merchant: e.payee, date: e.date, total: -e.amount, tax: Math.round(-e.amount * 0.07) } : { merchant: file.name.replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " "), date: U.today(), total: 2500, tax: 175 };
  }

  async function processUploads(files) {
    if (ro() || rc.busy || !files.length) return;
    rc.busy = true;
    const co = coId();
    const p = MB.ai.providerFor("receipts");
    rc.status = files.map((f) => ({ name: f.name, state: "reading", text: p ? `Reading with ${p.name}…` : "Saving…" }));
    drawRcStatus();
    const made = [];
    const claimed = new Set();
    for (const [n, f] of files.entries()) {
      const st = rc.status[n];
      let fields;
      if (p) {
        const guess = f.fields || simulatedRead(f, n);
        const res = await MB.ai.readReceipt({ ...guess });
        fields = { merchant: res.merchant, date: res.date, total: res.total, tax: res.tax };
      } else fields = { merchant: (f.fields?.merchant || f.name.replace(/\.[a-z]+$/i, "").replace(/[-_]+/g, " ")).replace(/\b\w/g, (c) => c.toUpperCase()), date: null, total: 0, tax: 0 };
      if (coId() !== co) { rc.busy = false; return; }
      const draft = { id: U.uid("rc"), ...fields, status: "inbox", entryId: null, file: f.name, readBy: p?.name || null, suggestedLedgerId: suggestFromMerchant(fields.merchant, fields.total), candidates: [] };
      const cands = p ? liveCandidates(draft).filter((c) => !claimed.has(c.entryId)) : [];
      draft.candidates = cands.map((c) => c.entryId);
      const forE = rc.forEntry && cands.find((c) => c.entryId === rc.forEntry);
      const win = forE || clearWinner(cands);
      if (win) { draft.entryId = win.entryId; draft.status = "matched"; claimed.add(win.entryId); const e = S().entry(win.entryId); st.state = "ok"; st.text = `Matched to ${e.payee} · ${fmtDate(e.date)} · ${money(-e.amount)}`; }
      else if (!p) { st.state = "warn"; st.text = "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers)."; }
      else { st.state = "warn"; st.text = cands.length ? `Needs a match · ${cands.length} possible transaction${cands.length === 1 ? "" : "s"}` : "Needs a match"; }
      made.push(draft);
      drawRcStatus();
    }
    rc.busy = false;
    const nm = made.filter((r) => r.status === "matched").length;
    try {
      S().mutate(`Uploaded ${made.length} receipt${made.length === 1 ? "" : "s"}${nm ? ` (${nm} matched)` : ""}`, (data) => {
        for (const r of made) { const rr = { ...r }; const wantE = rr.entryId; rr.entryId = null; rr.status = "inbox"; data.receipts.push(rr); if (wantE) linkReceipt(data, rr, wantE); }
      });
      rc.tab = nm === made.length ? "matched" : "inbox";
      if (nm && rc.forEntry && made.some((r) => r.entryId === rc.forEntry)) rc.forEntry = null;
      say(`Added ${made.length} receipt${made.length === 1 ? "" : "s"}: ${nm} matched, ${made.length - nm} need${made.length - nm === 1 ? "s" : ""} a match. The books didn't change.`, { undo: () => S().undo() });
    } catch (err) { S().report(err); }
  }

  function renderReceipts(view, params) {
    resetIfCompanyChanged();
    const p = takeParams(params, ["upload", "back", "forEntry"]);
    if (p.back) rc.back = p.back;
    if (p.forEntry) { rc.forEntry = p.forEntry; rc.tab = "inbox"; }
    drawReceipts(view, true);
    if (p.upload) setTimeout(() => { const z = $(".rcpt-drop", view); if (!z) return; z.scrollIntoView({ block: "center", behavior: U.reduced() ? "auto" : "smooth" }); z.classList.add("is-called"); $(".rcpt-choose", z)?.focus(); }, 120);
    return () => { rc.refs = null; };
  }

  function drawReceipts(view, first = false) {
    view.innerHTML = "";
    const all = S().receipts();
    const counts = { inbox: all.filter((r) => r.status === "inbox").length, matched: all.filter((r) => r.status === "matched").length, dismissed: all.filter((r) => r.status === "dismissed").length };
    const back = rc.back ? UI().btn(rc.back === "inbox" ? "Back to inbox" : "Back", { kind: "ghost", icon: "back", onClick: () => { const b = rc.back; rc.back = null; go(b); } }) : null;
    view.append(h("div.page-head", h("div", h("h1", "Receipts"), h("p", counts.inbox ? `${counts.inbox} receipt${counts.inbox === 1 ? "" : "s"} need${counts.inbox === 1 ? "s" : ""} a transaction. Attaching a receipt never changes the books.` : "Every receipt has its transaction. Attaching a receipt never changes the books.")), h("div.actions", back)));
    const page = h(`div.page${first ? ".enter" : ""}`);
    if (ro()) page.append(h("div", { style: { "--i": 0 } }, UI().callout("info", "Mercury mirror, read-only", "Receipts are kept in your own books. Nothing can be uploaded or attached here.")));
    else page.append(uploadZone());
    const tabs = UI().tabs(RC_TABS.map(([id, label]) => ({ id, label, badge: counts[id] || null })), rc.tab, (id) => { rc.tab = id; drawRcList(); });
    const listHost = h("div.rcpt-list");
    page.append(h("div", { style: { "--i": 2 } }, tabs, listHost));
    view.append(page);
    rc.refs = { view, listHost };
    drawRcList();
  }

  function uploadZone() {
    const p = MB.ai.providerFor("receipts");
    const input = h("input.sr-only", { type: "file", multiple: true, accept: "image/png,image/jpeg,image/webp,image/gif,application/pdf", "aria-label": "Choose receipt files" });
    input.addEventListener("change", () => { const files = [...input.files]; input.value = ""; processUploads(files); });
    const choose = UI().btn("Choose files", { kind: "primary", icon: "upload", onClick: () => input.click() });
    choose.classList.add("rcpt-choose");
    const zone = h("section.card.data.rcpt-drop", { style: { "--i": 1 }, "aria-label": "Upload receipts" });
    const forE = rc.forEntry && S().entry(rc.forEntry);
    zone.append(h("div.rcpt-drop-art", { "aria-hidden": "true", html: icon("receipt") }),
      h("div.grow", h("b", "Drop receipts here"), h("p.small.muted", "Images or PDFs: PNG, JPEG, WebP, GIF, PDF. Several at once is fine."),
        h("p.small.faint", p ? `${p.name} reads the merchant, date and total. Receipt files are sent to ${p.sendsTo}.` : "No AI provider is on for receipts; you'll enter the total and date yourself (Settings → AI providers)."),
        forE ? h("div.rcpt-for", h("span", `For ${forE.payee} · ${fmtDate(forE.date)} · ${money(-forE.amount)}`), h("button.btn.ghost.icon.sm", { type: "button", "aria-label": "Not for this transaction", html: icon("x"), onclick: () => { rc.forEntry = null; drawReceipts(rc.refs.view); } })) : null),
      h("div.rcpt-drop-acts", choose, UI().btn("Use sample receipts", { icon: "sparkle", onClick: () => processUploads(sampleReceipts()) }), input));
    zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("is-over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("is-over"));
    zone.addEventListener("drop", (e) => { e.preventDefault(); zone.classList.remove("is-over"); processUploads([...(e.dataTransfer?.files || [])].filter((f) => /image|pdf/.test(f.type))); });
    const status = h("ul.rcpt-status", { "aria-live": "polite" });
    zone.append(status);
    setTimeout(drawRcStatus, 0);
    return zone;
  }
  function drawRcStatus() {
    const ul = rc.refs ? $(".rcpt-status", rc.refs.view) : null;
    if (!ul) return;
    ul.innerHTML = "";
    rc.status.forEach((s) => ul.append(h(`li.is-${s.state}`, h("span.rcpt-sdot", { "aria-hidden": "true" }), h("b", s.name), h("span", s.text), s.state === "warn" && /AI provider/.test(s.text) ? h("button.link.small", { type: "button", onclick: () => go("settings-ai") }, "Open AI providers") : null)));
  }

  function drawRcList() {
    if (!rc.refs) return;
    const host = rc.refs.listHost;
    host.innerHTML = "";
    const list = S().receipts().filter((r) => r.status === rc.tab).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    if (!list.length) {
      const msg = { inbox: ["Nothing needs a match", "Upload receipts and they'll match to transactions on their own when the match is clear."], matched: ["No matched receipts yet", "Attached receipts show here with their transaction."], dismissed: ["Nothing dismissed", "Receipts you set aside land here. You can restore them."] }[rc.tab];
      host.append(UI().empty({ title: msg[0], text: msg[1], orb: false, action: rc.tab === "inbox" && !ro() ? UI().btn("Use sample receipts", { icon: "sparkle", onClick: () => processUploads(sampleReceipts()) }) : null }));
      return;
    }
    const grid = h("div.rcpt-grid");
    list.forEach((r, i) => grid.append(rcCard(r, i)));
    host.append(grid);
  }

  function rcField(r, key, label, type) {
    const isMoney = type === "money";
    const v = isMoney ? (r[key] ? (r[key] / 100).toFixed(2) : "") : r[key] || "";
    const inp = UI().input({ type: type === "date" ? "date" : "text", value: v, inputmode: isMoney ? "decimal" : null, "aria-label": label, disabled: ro() || r.status !== "inbox" ? true : null, class: isMoney ? "num" : "" });
    const err = h("span.error", { hidden: true }, isMoney ? "Use an amount like 42.18" : "Required");
    inp.addEventListener("change", () => {
      let val = inp.value.trim();
      if (isMoney) { const c = val ? U.parseMoney(val) : 0; if (!Number.isFinite(c) || c < 0 || (val && !/^\$?[\d,]*\.?\d{0,2}$/.test(val))) { err.hidden = false; inp.classList.add("invalid"); return; } val = c; }
      if (key === "merchant" && !val) { err.hidden = false; inp.classList.add("invalid"); return; }
      err.hidden = true; inp.classList.remove("invalid");
      act(`Edited receipt ${r.merchant || r.file} (${label.toLowerCase()})`, (data) => { const x = data.receipts.find((y) => y.id === r.id); x[key] = val || (isMoney ? 0 : null); x.readBy = x.readBy ? `${x.readBy}, edited by you` : "Typed by you"; if (key === "merchant" || key === "total") x.suggestedLedgerId = suggestFromMerchant(x.merchant, x.total) || x.suggestedLedgerId; }, `Saved the receipt's ${label.toLowerCase()}`);
    });
    return UI().field(label, inp, {}).appendChild(err).parentNode;
  }

  function rcCard(r, i) {
    const card = h("article.card.data.rcpt-card", { style: { "--i": Math.min(i, 6) } });
    const fig = h("figure.rcpt-fig", { html: receiptSVG(r) });
    fig.append(h("figcaption.faint", r.file || "receipt"));
    const main = h("div.rcpt-main");
    main.append(h("div.rcpt-head", h("b", r.merchant || "Unknown merchant"), h("small.faint", r.readBy ? `Read by ${r.readBy}` : "Entered by hand")));
    const fields = h("div.rcpt-fields", rcField(r, "merchant", "Merchant"), rcField(r, "date", "Date", "date"), rcField(r, "total", "Total", "money"), rcField(r, "tax", "Tax", "money"));
    main.append(fields);
    if (r.status === "inbox") {
      const cands = liveCandidates(r);
      const sec = h("div.rcpt-cands", h("h4", cands.length ? "Possible transactions" : "No match yet"));
      if (!r.total || !r.date) sec.append(h("p.small.faint", "Enter the total and date to look for a match."));
      else if (!cands.length) sec.append(h("p.small.faint", "No money-out transaction posted 0–5 days after this date at this amount. Try Find a transaction."));
      cands.forEach((c) => { const e = S().entry(c.entryId); if (!e) return; sec.append(h("div.rcpt-cand", UI().monoAvatar(e.payee), h("div.grow", h("b", e.payee), h("small.faint", `${fmtDate(e.date)} · ${acctShort(S().account(e.accountId))} · ${c.reason}`)), h("span.num", money(-e.amount)), h("span.rcpt-score.num", { title: "Match score" }, `${Math.round(c.score * 100)}%`), !ro() ? UI().btn("Attach", { sm: true, kind: "primary", onClick: () => attachFromReceipts(r, e) }) : null)); });
      main.append(sec);
      if (!ro()) { const fb = UI().btn("Find a transaction", { sm: true, icon: "search", onClick: () => findTxn(fb, r) }); main.append(h("div.row.wrap.rcpt-acts", fb, UI().btn("Dismiss", { sm: true, kind: "ghost", onClick: () => act(`Dismissed receipt ${r.merchant || r.file}`, (data) => { data.receipts.find((y) => y.id === r.id).status = "dismissed"; }, "Receipt dismissed. Find it under Dismissed.") }))); }
    } else if (r.status === "matched") {
      const e = S().entry(r.entryId);
      if (e) {
        const c = catLabel(e);
        const locked = S().isLocked(e.date);
        main.append(h("div.rcpt-cand.is-attached", UI().monoAvatar(e.payee), h("div.grow", h("b", e.payee), h("small.faint", `${fmtDate(e.date)} · ${acctName(S().account(e.accountId))}`), h("div", catChip(c.text, c.color))), h("span.num", money(-e.amount))));
        const acts = h("div.row.wrap.rcpt-acts", UI().btn("Open transaction", { sm: true, icon: "arrow", onClick: () => openEntry(e.id) }));
        if (!ro()) acts.append(UI().btn("Detach", { sm: true, kind: "ghost", onClick: () => act(`Detached receipt ${r.merchant} from ${ek(e)}`, (data) => { const x = data.entries.find((y) => y.id === e.id); if (x) x.receiptIds = (x.receiptIds || []).filter((z) => z !== r.id); const rr = data.receipts.find((y) => y.id === r.id); rr.entryId = null; rr.status = "inbox"; }, "Detached. The receipt is back in Needs a match.") }));
        main.append(acts);
        const sl = r.suggestedLedgerId && L(r.suggestedLedgerId);
        if (sl && c.ledger?.id !== sl.id && !c.split && !ro()) {
          main.append(h("div.tx-sug", h("span.ai-spark", { html: icon("ai") }), h("span.grow.small", locked ? `The receipt suggests ${sl.name}, but ${fmtDate(e.date, { year: true })} is in a closed period. Use a correcting entry to change it.` : `The receipt suggests ${sl.name}. It applies only if you click.`),
            UI().btn(`Use suggested category: ${sl.name}`, { sm: true, disabled: locked, title: locked ? "Refused: closed period" : "", onClick: () => categorize(e, sl.id, { label: `Used the receipt's category for ${ek(e)}: ${sl.name}` }) })));
        }
      } else main.append(h("p.small.faint", "The transaction this was attached to is gone."));
    } else if (!ro()) main.append(h("div.row.rcpt-acts", UI().btn("Restore", { sm: true, icon: "undo", onClick: () => act(`Restored receipt ${r.merchant || r.file}`, (data) => { data.receipts.find((y) => y.id === r.id).status = "inbox"; }, "Restored to Needs a match") })));
    card.append(fig, main);
    return card;
  }
  function attachFromReceipts(r, e) {
    act(`Attached receipt ${r.merchant} to ${ek(e)}`, (data) => linkReceipt(data, data.receipts.find((y) => y.id === r.id), e.id), `Attached to ${e.payee} · ${fmtDate(e.date)} · ${money(-e.amount)}. The books didn't change.`, { action: { label: "Open transaction", run: () => openEntry(e.id) } });
  }
  function findTxn(anchor, r) {
    UI().popover(anchor, (api) => {
      const wrap = h("div.rcpt-find");
      const a = UI().input({ inputmode: "decimal", placeholder: "Amount", value: r.total ? (r.total / 100).toFixed(2) : "", "aria-label": "Amount", class: "num" });
      const d = UI().input({ type: "date", value: r.date || U.today(), "aria-label": "Around date" });
      const list = h("div");
      const draw = () => {
        list.innerHTML = "";
        const c = U.parseMoney(a.value);
        const res = S().entries().filter((e) => e.accountId && e.amount < 0 && !(e.receiptIds || []).length && (!d.value || Math.abs(U.daysBetween(d.value, e.date)) <= 7) && (!a.value || !Number.isFinite(c) || Math.abs(-e.amount - c) <= Math.max(100, c * 0.1)))
          .sort((x, y) => Math.abs(U.daysBetween(d.value || U.today(), x.date)) - Math.abs(U.daysBetween(d.value || U.today(), y.date))).slice(0, 8);
        if (!res.length) list.append(h("div.menu-label", "No money-out transactions within 7 days and 10% of that amount"));
        res.forEach((e) => { const b = h("button", { type: "button", onclick: () => { api.close(); attachFromReceipts(r, e); } }); b.innerHTML = `<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${esc(e.payee)} <small class="faint">${esc(fmtDate(e.date))}</small></span><span class="num">${money(-e.amount)}</span>`; list.append(b); });
      };
      [a, d].forEach((x) => x.addEventListener("input", draw));
      wrap.append(h("div.menu-label", "Search by amount and date (±7 days)"), h("div.rcpt-find-in", a, d), list);
      draw();
      setTimeout(() => a.focus(), 20);
      return wrap;
    }, { width: 340 });
  }

  /* =================================================================== MERCURY COMPARISON */
  const mc = { show: "disagree", pulling: false };
  const OURS = { rule: "Rule", manual: "You", matched: "Transfer", uncategorized: "Uncategorized", ai: "AI suggestion", auto: "Auto" };
  const mcLedger = (e) => (e.mercury?.ledgerCode ? S().ledgerByCode(e.mercury.ledgerCode) : S().categoryOf(e).ledger);
  const mcAgree = (e) => !e.mercury.ledgerCode || (!S().categoryOf(e).split && S().categoryOf(e).ledger?.code === e.mercury.ledgerCode);

  function renderMercury(view, first = true) {
    resetIfCompanyChanged();
    view.innerHTML = "";
    const d = S().d();
    const rows = S().entries().filter((e) => e.accountId && e.mercury);
    const back = UI().btn("Transactions", { kind: "ghost", icon: "back", onClick: () => go("transactions") });
    if (ro() || !rows.length) {
      view.append(h("div.page-head", h("div", h("h1", "Mercury comparison"), h("p", "How our categories compare with Mercury Books' for the same synced transactions.")), h("div.actions", back)),
        h("div.page.enter", h("div.card.data", { style: { "--i": 1 } }, UI().empty({
          title: ro() ? "The mirror is Mercury's own copy" : "Nothing to compare yet",
          text: ro() ? "There's nothing to compare it with here. Open your books to see where we agree with Mercury Books." : d?.mercury?.connected ? "Once Mercury syncs a few transactions, their categories show up here next to ours." : "Connect Mercury to compare our categories with Mercury Books' while both are running.",
          action: ro() ? UI().btn("Back to your books", { kind: "primary", onClick: () => { const w = S().allCompanies().find((c) => c.kind === "working"); if (w) { S().switchTo(w.id); go("mercury-comparison"); } } }) : !d?.mercury?.connected ? UI().btn("Set up the Mercury connection", { kind: "primary", onClick: () => go("settings-mercury") }) : null,
        }))));
      return;
    }
    const agree = rows.filter(mcAgree);
    const pct = Math.round((agree.length / rows.length) * 100);
    const head = h("div.page-head", h("div", h("h1", "Mercury comparison"), h("p", "Our categories next to Mercury Books' for the same synced transactions. Each disagreement can become a rule.")),
      h("div.actions", back, UI().btn(mc.pulling ? "Pulling…" : "Pull again", { icon: "sync", disabled: mc.pulling, onClick: () => pullAgain(rows.length) })));
    const page = h(`div.page${first ? ".enter" : ""}`);
    const hero = h("div.card.data.mc-hero", { style: { "--i": 1 } });
    const ring = h("div.mc-ring", { "aria-hidden": "true" });
    ring.innerHTML = `<svg viewBox="0 0 44 44"><circle class="track" cx="22" cy="22" r="18"/><circle class="prog" cx="22" cy="22" r="18" stroke-dasharray="113.1" stroke-dashoffset="${first ? 113.1 : 113.1 * (1 - pct / 100)}"/></svg><b class="num">${pct}%</b>`;
    if (first) requestAnimationFrame(() => requestAnimationFrame(() => { const c = $(".prog", ring); if (c) c.style.strokeDashoffset = String(113.1 * (1 - pct / 100)); }));
    hero.append(ring, h("div.grow", h("h2", `We agree with Mercury Books on ${pct}% of ${rows.length} transactions`),
      h("p.muted", `${rows.length - agree.length} disagreement${rows.length - agree.length === 1 ? "" : "s"} · Mercury's categories pulled ${MB.app.timeAgo(d.mercury.comparedAt || d.mercury.lastSync)}`),
      h("p.small.faint.mc-final", "Mercury Books ends on Dec 31, 2026. From then on this page reads: “Mercury Books ended on Dec 31, 2026; this comparison is final.”")));
    page.append(hero);
    // By method
    const groups = {};
    for (const e of rows) { const k = `${e.mercury.method}|${OURS[methodOf(e)]}`; (groups[k] ||= { mm: e.mercury.method, ours: OURS[methodOf(e)], n: 0, ok: 0 }); groups[k].n++; if (mcAgree(e)) groups[k].ok++; }
    const t = h("table.t");
    t.innerHTML = `<thead><tr><th>Mercury's method</th><th>Ours</th><th class="num">Transactions</th><th class="num">Agree</th><th style="width:30%"></th></tr></thead><tbody>${Object.values(groups).sort((a, b) => b.n - a.n).map((g) => `<tr><td>${esc(g.mm)}</td><td>${esc(g.ours)}</td><td class="num">${g.n}</td><td class="num">${Math.round((g.ok / g.n) * 100)}%</td><td><div class="mc-bar"><i style="--w:${(g.ok / g.n) * 100}%"></i></div></td></tr>`).join("")}</tbody>`;
    page.append(h("div.card.data", { style: { "--i": 2 } }, h("div.card-head", h("h3", "Agreement by method")), h("div.table-wrap", t)));
    // Rows
    const show = UI().select([{ value: "all", label: `All (${rows.length})` }, { value: "disagree", label: `Disagreements (${rows.length - agree.length})` }, { value: "agree", label: `Agreements (${agree.length})` }, { value: "only", label: "Only in Mercury Books (0)" }], mc.show, { "aria-label": "Show" });
    show.addEventListener("change", () => { mc.show = show.value; keepScroll(() => renderMercury(view, false)); });
    const list = mc.show === "all" ? rows : mc.show === "agree" ? agree : mc.show === "only" ? [] : rows.filter((e) => !mcAgree(e));
    const card = h("div.card.data", { style: { "--i": 3 } }, h("div.card-head", h("h3", "Transactions"), h("span.spacer"), h("label.small.muted", { for: show.id || (show.id = U.uid("f")) }, "Show"), show));
    if (!list.length) card.append(UI().empty({ title: mc.show === "only" ? "Nothing only in Mercury Books" : "Nothing here", text: mc.show === "only" ? "Every synced transaction is in both books." : "Try another view.", orb: false }));
    else {
      const tb = h("table.t.mc-table");
      tb.append(h("thead", h("tr", h("th", "Date"), h("th", "Description"), h("th.num", "Amount"), h("th", "Ours"), h("th", "Mercury's"), h("th", "Agree"), h("th", ""))));
      const body = h("tbody");
      list.sort((a, b) => b.date.localeCompare(a.date)).forEach((e) => body.append(mcRow(e)));
      tb.append(body);
      card.append(h("div.table-wrap", tb));
    }
    page.append(card);
    view.append(head, page);
  }
  function mcRow(e) {
    const ours = catLabel(e);
    const ml = mcLedger(e);
    const ok = mcAgree(e);
    const locked = S().isLocked(e.date);
    const dec = e.mercury.decision;
    const acts = h("td.mc-acts");
    if (!ro()) {
      if (!ok && ml) acts.append(locked ? h("button.link.small", { type: "button", onclick: () => go("journal", { correct: e.id }) }, "Post correcting entry") : UI().btn("Use Mercury's", { sm: true, onClick: () => act(`Used Mercury's category for ${ek(e)}: ${ml.name}`, (data) => { S().setCategory(e.id, ml.id, { method: "manual", why: { text: `You used Mercury Books' category (${e.mercury.method}).` } })(data); data.entries.find((y) => y.id === e.id).mercury.decision = "used"; }, `Used Mercury's: ${ml.name} for ${e.payee}`) }));
      if (!ok) acts.append(UI().btn("Keep ours", { sm: true, kind: "ghost", disabled: dec === "kept", onClick: () => act(`Kept our category for ${ek(e)}`, (data) => { data.entries.find((y) => y.id === e.id).mercury.decision = "kept"; }, `Kept ours: ${ours.text} for ${e.payee}`) }));
      acts.append(UI().btn("Make a rule", { sm: true, kind: "ghost", onClick: () => ruleDialog({ entry: e, choices: [ml && ml.subtype !== "uncategorized" ? { label: "Mercury's category", ledgerId: ml.id } : null, ours.ledger && !ours.uncategorized ? { label: "Our category", ledgerId: ours.ledger.id } : null].filter(Boolean) }) }));
    }
    const tr = h("tr", h("td.num", fmtDate(e.date)), h("td.tx-desc", h("b", e.payee), h("small", e.desc)), h(`td.num.${amtCls(e.amount)}`, money(e.amount)),
      h("td", catChip(ours.text, ours.color), h("small.faint.mc-m", ` ${OURS[methodOf(e)]}${e.confidence && methodOf(e) === "ai" ? `, ${Math.round(e.confidence * 100)}%` : ""}`)),
      h("td", catChip(ml ? (ml.subtype === "uncategorized" ? "Uncategorized" : ml.name) : "—", S().ledgerColor(ml)), h("small.faint.mc-m", ` ${e.mercury.method}`)),
      h("td", h(`span.chip.${ok ? "ok" : "warn"}`, ok ? "Agrees" : "Disagrees"), dec ? h("small.faint", dec === "used" ? " · Used Mercury's" : " · Kept ours") : null), acts);
    tr.addEventListener("click", (ev) => { if (!ev.target.closest("button")) openEntry(e.id, { list: [...$$("tr[data-eid]")].map((r) => r.dataset.eid) }); });
    tr.dataset.eid = e.id;
    tr.classList.add("clickable");
    return tr;
  }
  function pullAgain(n) {
    if (mc.pulling) return;
    mc.pulling = true;
    const view = $("#viewHost .view");
    keepScroll(() => renderMercury(view, false));
    setTimeout(() => {
      mc.pulling = false;
      if (ro()) return;
      try { S().mutate("Pulled Mercury Books categorizations", (data) => { data.mercury.comparedAt = new Date(`${U.today()}T10:00:00`).toISOString(); }, { undoable: false }); } catch (e) { S().report(e); }
      say(`Pulled ${n} categorizations from Mercury Books.`);
    }, U.reduced() ? 100 : 1100);
  }

  MB.screen("mercury-comparison", {
    title: "Mercury comparison", icon: "compare", nav: "transactions",
    render: (view) => renderMercury(view, true),
    onChange(evt, view) { keepScroll(() => renderMercury(view, false)); refreshPanel(); return true; },
  });

  MB.screen("receipts", {
    title: "Receipts", icon: "receipt",
    render: renderReceipts,
    onChange(evt, view) {
      if (!rc.refs) return false;
      keepScroll(() => drawReceipts(view));
      bump('.nav a[href="#receipts"] .badge');
      refreshPanel();
      return true;
    },
  });
})();
