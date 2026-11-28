/* Maslow Books prototype — app shell, router, palette (MB.app, MB.screen).
   Screens register with MB.screen(id, def). Routes are plain hashes (#reports-pnl) so the
   published artifact can deep-link. Screen-local state lives in the screen module; the shell
   re-renders the current screen when the store changes unless the screen handles it (def.onChange). */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { $, $$, h, esc, icon } = U;
  const S = () => MB.store;

  const screens = {};
  /**
   * MB.screen("today", {
   *   title: "Today",                 // document title / crumbs
   *   render(view, params) {...},     // fill `view` (a <div class="view">). May return a cleanup fn.
   *   onChange?(evt, view, params)    // optional; return true if handled (otherwise the shell re-renders)
   *   period?: true,                  // show the global period picker in the top bar
   *   bare?: true,                    // no shell (welcome, onboarding)
   *   nav?: "reports-pnl",            // which nav item to highlight (defaults to id)
   * })
   */
  MB.screen = (id, def) => { screens[id] = { id, ...def }; };

  /* ------------------------------------------------------------ Period */
  const period = { from: "2026-01-01", to: U.today(), preset: "ytd" };
  const PRESETS = [
    ["this-month", "This month"], ["last-month", "Last month"], ["this-quarter", "This quarter"], ["last-quarter", "Last quarter"],
    ["ytd", "Year to date"], ["last-year", "Last year"], ["last-12", "Last 12 months"], ["all", "All time"],
  ];
  function setPreset(p) {
    const t = U.today(), m = U.monthKey(t), y = Number(t.slice(0, 4));
    const q = Math.floor((Number(m.slice(5)) - 1) / 3);
    const map = {
      "this-month": [`${m}-01`, t], "last-month": [`${U.addMonths(m, -1)}-01`, U.endOfMonth(U.addMonths(m, -1))],
      "this-quarter": [`${y}-${String(q * 3 + 1).padStart(2, "0")}-01`, t],
      "last-quarter": q === 0 ? [`${y - 1}-10-01`, `${y - 1}-12-31`] : [`${y}-${String((q - 1) * 3 + 1).padStart(2, "0")}-01`, U.endOfMonth(`${y}-${String(q * 3).padStart(2, "0")}`)],
      ytd: [`${y}-01-01`, t], "last-year": [`${y - 1}-01-01`, `${y - 1}-12-31`], "last-12": [`${U.addMonths(m, -11)}-01`, t], all: [S().company()?.booksStart || "2026-01-01", t],
    };
    [period.from, period.to] = map[p]; period.preset = p;
    U.emit("period", period); render();
  }
  function periodLabel() {
    const p = PRESETS.find(([k]) => k === period.preset);
    return p ? p[1] : `${U.fmtDate(period.from)} – ${U.fmtDate(period.to)}`;
  }
  function periodMenu(anchor) {
    const from = U.h("input.input", { type: "date", value: period.from, "aria-label": "From" });
    const to = U.h("input.input", { type: "date", value: period.to, "aria-label": "To" });
    MB.ui.popover(anchor, (api) => {
      const wrap = h("div");
      PRESETS.forEach(([k, l]) => wrap.append(h(`button${k === period.preset ? ".is-hl" : ""}`, { type: "button", onclick: () => { api.close(); setPreset(k); } }, l)));
      wrap.append(h("hr"), h("div.menu-label", "Custom range"), h("div", { style: { display: "grid", gap: "6px", padding: "4px 8px 8px" } }, from, to,
        h("button.btn.sm.primary", { type: "button", onclick: () => { if (from.value && to.value && from.value <= to.value) { period.from = from.value; period.to = to.value; period.preset = "custom"; api.close(); render(); } } }, "Apply")));
      return wrap;
    }, { width: 240 });
  }

  /* ------------------------------------------------------------- Nav */
  const NAV = [
    { id: "today", label: "Today", icon: "today" },
    { id: "inbox", label: "Inbox", icon: "inbox", badge: () => S().inbox().length },
    { id: "ask", label: "Ask Maslow", icon: "ai" },
    { group: "Money" },
    { id: "transactions", label: "Transactions", icon: "list" },
    { id: "receipts", label: "Receipts", icon: "receipt", badge: () => S().receipts().filter((r) => r.status === "inbox").length, tone: "warn" },
    { id: "accounts", label: "Accounts", icon: "bank" },
    { id: "invoices", label: "Invoices", icon: "invoice" },
    { group: "Books" },
    { id: "reports-pnl", label: "Reports", icon: "reports", match: /^reports/, subs: [["reports-pnl", "Profit and loss"], ["reports-balance", "Balance sheet"], ["reports-cashflow", "Cash flow"], ["reports-gl", "General ledger"], ["reports-tb", "Trial balance"], ["reports-corrections", "Prior-period corrections"], ["reports-tags", "By tag"]] },
    { id: "close", label: () => `Close ${U.monthLabel(nextCloseMonth(), true).split(" ")[0]}`, icon: "lock" },
    { id: "journal", label: "Journal entries", icon: "journal" },
    { id: "chart", label: "Chart of accounts", icon: "tree" },
    { id: "rules", label: "Rules", icon: "rule" },
    { group: "Taxes" },
    { id: "taxes-summary", label: "Tax center", icon: "tax", match: /^taxes/, subs: [["taxes-summary", "Tax summary"], ["taxes-mapping", "Tax mapping"], ["taxes-1099", "1099 contractors"], ["taxes-year-end", "Year end"], ["taxes-dates", "Estimated tax dates"]] },
  ];
  function nextCloseMonth() {
    const c = S().company();
    if (!c?.closedThrough) return U.monthKey(c?.booksStart || U.today());
    return U.addMonths(U.monthKey(c.closedThrough), 1);
  }

  /* ----------------------------------------------------------- Router */
  let current = null, cleanup = null;
  const params = {};
  function parseHash() { return (location.hash || "").replace(/^#/, "").trim(); }
  /** go("reports-pnl", {ledgerId}) — params are kept in memory, hash stays a plain name. */
  function go(route, p = {}) {
    route = String(route).replace(/\//g, "-");
    Object.keys(params).forEach((k) => delete params[k]);
    Object.assign(params, p);
    if (parseHash() === route) render(); else location.hash = route;
  }
  function resolveRoute() {
    const c = S().company();
    let r = parseHash();
    if (!c) return "welcome";
    if (!c.onboardedAt && c.kind === "working" && r !== "onboarding" && !r.startsWith("import") && r !== "receipts" && r !== "settings-mercury" && r !== "settings-ai") return "onboarding";
    if (!r || !screens[r]) r = screens[S().prefs().startScreen] ? S().prefs().startScreen : "today";
    return r;
  }
  window.addEventListener("hashchange", () => render(true));

  function render(animate = false) {
    const route = resolveRoute();
    const def = screens[route] || screens.today;
    if (!def) return;
    const doIt = () => {
      cleanup?.(); cleanup = null;
      current = route;
      document.body.classList.toggle("is-bare", !!def.bare);
      $("#shell").hidden = !!def.bare;
      $("#bare").hidden = !def.bare;
      const view = h("div.view");
      const host = def.bare ? $("#bare") : $("#viewHost");
      host.innerHTML = "";
      host.append(view);
      if (!def.bare) { renderRail(); renderTopbar(def); }
      try { cleanup = def.render(view, params) || null; }
      catch (e) { console.error(e); view.append(MB.ui.callout("err", `This screen hit an error: ${e.message}`)); }
      document.title = `${typeof def.title === "function" ? def.title() : def.title || "Maslow Books"} · Maslow Books`;
      if (!def.bare) $("#stage").scrollTop = 0;
      MB.util.emit("route", route);
    };
    if (animate) U.transition(doIt); else doIt();
  }
  /** Re-render the current screen in place (keeps scroll). */
  function refresh() {
    const def = screens[current];
    if (!def) return;
    const st = $("#stage")?.scrollTop || 0;
    render(false);
    if ($("#stage")) $("#stage").scrollTop = st;
  }

  /* ------------------------------------------------------------ Rail */
  function renderRail() {
    const c = S().company();
    const rail = $("#rail");
    rail.innerHTML = "";
    const logo = h("div.rail-top");
    logo.innerHTML = `<a class="logo" href="#today" aria-label="Maslow AI — Books">${MB.logo()}<span class="word">MASLOW</span><span class="pipe">|</span><span class="ai">AI</span></a><span class="logo-product">Books</span>`;
    rail.append(logo);
    const biz = h("button.biz-switch", { type: "button", "aria-haspopup": "menu", onclick: (e) => bizMenu(e.currentTarget) });
    biz.innerHTML = `<span class="biz-avatar" style="--a:${c.a};--b:${c.b}">${esc(c.name[0])}</span><span style="min-width:0;flex:1"><b>${esc(c.name)}</b><small>${c.kind === "mirror" ? "Mercury mirror · read-only" : c.kind === "demo" ? "Demo business" : (MB.chart.TAX_CLASSES.find(([k]) => k === c.taxClass)?.[1] || "Business").replace(/ \(.*\)/, "")}</small></span>${icon("chevDown")}`;
    biz.querySelector("svg").style.cssText = "width:14px;height:14px;color:var(--text-3)";
    rail.append(biz);
    const search = h("button.search-pill", { type: "button", onclick: () => openPalette() });
    search.innerHTML = `${icon("search")}<span>Search or ask</span><kbd>⌘K</kbd>`;
    search.querySelector("svg").style.cssText = "width:16px;height:16px";
    rail.append(search);

    const nav = h("nav.nav", { "aria-label": "Main" });
    const ind = h("span.nav-indicator", { "aria-hidden": "true" });
    nav.append(ind);
    const active = screens[current]?.nav || current;
    for (const item of NAV) {
      if (item.group) { nav.append(h("div.nav-group", item.group)); continue; }
      const isOn = item.match ? item.match.test(active) : item.id === active;
      const a = h("a", { href: `#${item.id}`, "aria-current": isOn ? "page" : null });
      const label = typeof item.label === "function" ? item.label() : item.label;
      a.innerHTML = `${icon(item.icon)}<span>${esc(label)}</span>`;
      const n = item.badge?.();
      if (n != null) { const b = h(`span.badge${item.tone ? `.${item.tone}` : ""}${n ? "" : ".is-zero"}`, String(n)); a.append(b); }
      nav.append(a);
      if (item.subs && isOn) for (const [sid, sl] of item.subs) nav.append(h("a.sub", { href: `#${sid}`, "aria-current": sid === active ? "page" : null }, sl));
    }
    rail.append(nav);
    requestAnimationFrame(() => {
      const on = $$('a[aria-current="page"]', nav).pop();
      if (on) { ind.style.height = `${on.offsetHeight}px`; ind.style.transform = `translateY(${on.offsetTop}px)`; ind.style.opacity = 1; } else ind.style.opacity = 0;
    });

    const foot = h("div.rail-foot");
    const m = S().d()?.mercury;
    const sync = h(`button.sync${!m?.connected ? ".is-off" : !m.schedulerOn ? ".is-off" : ""}`, { type: "button", onclick: () => go("settings-mercury") });
    sync.innerHTML = `<i aria-hidden="true"></i><span>${c.kind === "mirror" ? "Mercury mirror · frozen copy" : c.kind === "demo" ? "Demo data · no sync" : !m?.connected ? "Not connected to a bank feed" : m.schedulerOn ? `Synced ${timeAgo(m.lastSync)}` : `Synced ${timeAgo(m.lastSync)} · daily sync off`}</span>`;
    foot.append(sync);
    const settings = h("a", { href: "#settings-business", class: "", style: { display: "flex", alignItems: "center", gap: "11px", padding: "0 12px", height: "36px", color: /^settings/.test(current) ? "var(--text)" : "var(--text-2)", textDecoration: "none", fontWeight: 500, fontSize: "14px", borderRadius: "8px", background: /^settings/.test(current) ? "var(--glass-strong)" : "none" } });
    settings.innerHTML = `${icon("settings")}<span>Settings</span>`;
    settings.querySelector("svg").style.cssText = "width:18px;height:18px";
    foot.append(settings);
    const u = S().user();
    const userBtn = h("button.user-chip", { type: "button", onclick: (e) => userMenu(e.currentTarget) });
    userBtn.innerHTML = `<span class="avatar">${esc(u.initials)}</span><span style="flex:1;min-width:0"><b style="display:block;font-size:13px">${esc(u.name)}</b><small class="faint" style="font-size:11px">Owner</small></span>${icon(S().prefs().mode === "night" ? "moon" : "sun")}`;
    userBtn.querySelector("svg:last-child").style.cssText = "width:16px;height:16px;color:var(--text-3)";
    foot.append(userBtn);
    rail.append(foot);
  }
  function timeAgo(iso) {
    if (!iso) return "never";
    const mins = Math.round((new Date(`${U.today()}T10:00:00`) - new Date(iso)) / 60000);
    if (mins < 60) return `${Math.max(1, mins)} min ago`;
    if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
    return `${Math.round(mins / 1440)} d ago`;
  }

  function bizMenu(anchor) {
    const all = S().allCompanies();
    const items = [];
    if (S().state.demoMode) {
      items.push({ header: "Demo mode" });
      all.filter((c) => c.kind === "demo").forEach((c) => items.push({ label: `${c.name} (Demo)`, icon: "building", onClick: () => switchCompany(c.id) }));
      items.push({ divider: true }, { label: "Exit demo mode", icon: "logout", onClick: () => { S().exitDemo(); go("today"); } });
    } else {
      items.push({ header: "Your businesses" });
      all.filter((c) => c.kind === "working").forEach((c) => items.push({ label: c.name, icon: c.id === S().company().id ? "check" : "building", hint: c.onboardedAt ? "" : "Setting up", onClick: () => switchCompany(c.id) }));
      const mir = all.filter((c) => c.kind === "mirror");
      if (mir.length) { items.push({ header: "Read-only" }); mir.forEach((c) => items.push({ label: `${c.name} (Mercury mirror, read-only)`, icon: c.id === S().company().id ? "check" : "compare", onClick: () => switchCompany(c.id) })); }
      items.push({ divider: true }, { label: "Create a business…", icon: "plus", onClick: () => createBusinessDialog() }, { label: "Open the demo business", icon: "eye", onClick: () => { S().openDemo(); go("today"); MB.ui.toast("Opened the demo business. Your books are hidden until you exit demo mode."); } });
    }
    MB.ui.menu(anchor, items, { width: 300 });
  }
  function switchCompany(id) { U.transition(() => { S().switchTo(id); go("today"); }); }

  function createBusinessDialog() {
    const name = MB.ui.input({ placeholder: "e.g. Juniper Ceramics", autofocus: true });
    const start = MB.ui.input({ type: "date", value: `${U.today().slice(0, 4)}-01-01` });
    const d = MB.ui.dialog({
      title: "Create a business",
      body: h("div.stack", h("p.muted", "Each business has its own books, accounts and settings. You'll set it up in four short steps."),
        MB.ui.field("Business name", name), MB.ui.field("Books start date", start, { hint: "The first day you want these books to cover." })),
      foot: (api) => [MB.ui.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), MB.ui.btn("Create and set up", { kind: "primary", onClick: () => {
        if (!name.value.trim()) { name.classList.add("invalid"); name.focus(); return; }
        api.close(); S().createCompany({ name: name.value.trim(), booksStart: start.value }); go("onboarding");
      } })],
    });
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") $(".btn.primary", d.el).click(); });
  }

  function userMenu(anchor) {
    const mode = S().prefs().mode;
    MB.ui.menu(anchor, [
      { header: S().user().email },
      { label: mode === "night" ? "Switch to day" : "Switch to night", icon: mode === "night" ? "sun" : "moon", onClick: () => toggleTheme(anchor) },
      { label: "Settings", icon: "settings", onClick: () => go("settings-business") },
      { label: "Team and accountant access", icon: "users", onClick: () => go("settings-team") },
      { label: "Keyboard shortcuts", icon: "info", kbd: "?", onClick: () => shortcutsDialog() },
      { divider: true },
      { label: "Reset prototype data", icon: "undo", onClick: async () => { if (await MB.ui.confirm({ title: "Reset the prototype?", message: "This restores Fernhill Labs, the mirror and the demo to their starting data in this browser.", confirmLabel: "Reset", danger: true })) { S().resetAll(); go("today"); } } },
    ], { align: "start", width: 270 });
  }

  /* ---------------------------------------------------------- Topbar */
  function renderTopbar(def) {
    const tb = $("#topbar");
    tb.innerHTML = "";
    const c = S().company();
    if (def.period) {
      const p = h("button.pill-btn", { type: "button", onclick: (e) => periodMenu(e.currentTarget), "aria-haspopup": "menu" });
      p.innerHTML = `${icon("calendar")}<span>${esc(periodLabel())}</span><small>${U.fmtDate(period.from)} – ${U.fmtDate(period.to)}</small>`;
      tb.append(p);
    }
    tb.append(h("span.spacer"));
    if (c.closedThrough) tb.append(h("span.chip.locked", { title: "Entries on or before this date are locked" }, `Closed through ${U.fmtDate(c.closedThrough, { year: true })}`));
    const add = h("button.pill-btn", { type: "button", "aria-haspopup": "menu", onclick: (e) => newMenu(e.currentTarget) });
    add.innerHTML = `${icon("plus")}<span>New</span>`;
    tb.append(add);
    const notes = notifications();
    const bell = h("button.pill-btn", { type: "button", "aria-label": `Notifications (${notes.length})`, onclick: (e) => notifMenu(e.currentTarget, notes) });
    bell.innerHTML = `${icon("bell")}${notes.length ? `<span class="badge" style="margin:0">${notes.length}</span>` : ""}`;
    tb.append(bell);
    const banner = $("#banner");
    banner.innerHTML = "";
    if (c.kind === "demo") { banner.hidden = false; banner.append(h("div.mirror-banner", { style: { "--info": "var(--m-orange)" } }, h("b", "Demo business — sample data, not real books"), h("span.spacer"), MB.ui.btn("Reset demo", { sm: true, kind: "ghost", onClick: () => { S().resetDemo(); MB.ui.toast("Demo reset to its starting data."); } }), MB.ui.btn("Exit demo mode", { sm: true, onClick: () => { S().exitDemo(); go("today"); } }))); }
    else if (c.kind === "mirror") { banner.hidden = false; banner.append(h("div.mirror-banner", h("b", "Mercury mirror (read-only)"), h("span.muted", "A frozen copy of Mercury Books used to prove our numbers match. Nothing here can change."), h("span.spacer"), MB.ui.btn("Back to your books", { sm: true, onClick: () => switchCompany(S().allCompanies().find((x) => x.kind === "working").id) }))); }
    else banner.hidden = true;
  }
  function newMenu(anchor) {
    MB.ui.menu(anchor, [
      { label: "Import a statement", icon: "upload", onClick: () => go("import") },
      { label: "Upload receipts", icon: "receipt", onClick: () => go("receipts", { upload: true }) },
      { label: "Journal entry", icon: "journal", onClick: () => go("journal", { new: true }) },
      { label: "Invoice", icon: "invoice", onClick: () => go("invoices", { new: true }) },
      { label: "Rule", icon: "rule", onClick: () => go("rules", { new: true }) },
      { label: "Account", icon: "bank", onClick: () => go("accounts", { new: true }) },
      { label: "Category (ledger)", icon: "tree", onClick: () => go("chart", { new: true }) },
    ], { align: "end", width: 240 });
  }
  /** Notifications derived from live state. */
  function notifications() {
    if (!S().company()) return [];
    const out = [];
    const d = S().d();
    for (const e of S().entries()) for (const cm of e.comments || []) if (cm.role === "accountant" && !cm.answered) out.push({ icon: "users", text: `${cm.who} asked about ${e.payee}`, go: () => go("transactions", { open: e.id }) });
    if (d.mercury?.connected && !d.mercury.schedulerOn) out.push({ icon: "sync", text: "Daily Mercury sync is off. Turn it on when you're ready.", go: () => go("settings-mercury") });
    const nextTax = ["2026-12-15", "2027-01-15"].find((x) => x >= U.today());
    if (nextTax && S().company().taxClass !== "unknown") out.push({ icon: "calendar", text: `Next estimated tax date: ${U.fmtDate(nextTax, { year: true })}`, go: () => go("taxes-dates") });
    for (const a of MB.ai.anomalies().slice(0, 2)) out.push({ icon: "ai", text: a.text, go: () => go("transactions", { open: a.entryIds[0] }) });
    return out;
  }
  function notifMenu(anchor, notes) {
    MB.ui.menu(anchor, notes.length ? [{ header: "Notifications" }, ...notes.map((n) => ({ label: n.text, icon: n.icon, onClick: n.go })), { divider: true }, { label: "Notification settings", icon: "settings", onClick: () => go("settings-notifications") }] : [{ header: "You're all caught up" }], { align: "end", width: 340 });
  }

  /* ---------------------------------------------------------- Theme */
  function applyMode() { const p = S().prefs(); const r = document.documentElement; r.dataset.mode = p.mode; r.dataset.motion = p.motion || "full"; r.dataset.density = p.density || "comfortable"; }
  function toggleTheme(anchor) {
    const next = S().prefs().mode === "night" ? "day" : "night";
    const apply = () => { S().setPref("mode", next); applyMode(); renderRail(); };
    if (!document.startViewTransition || U.reduced()) return apply();
    const r = (anchor || $("#rail")).getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const rad = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const vt = document.startViewTransition(apply); vt.finished.catch(() => {}); vt.ready.catch(() => {}).then(() => document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${rad}px at ${x}px ${y}px)`] }, { duration: 650, easing: "cubic-bezier(0.23, 1, 0.32, 1)", pseudoElement: "::view-transition-new(root)" }));
  }

  /* --------------------------------------------------------- Palette */
  const commands = [];
  /** MB.app.command({group, label, icon, keywords, run}) — screens may add their own. */
  function command(c) { commands.push(c); }
  function baseCommands() {
    const out = [];
    for (const [id, def] of Object.entries(screens)) if (!def.bare && def.title && !def.hidden) out.push({ group: "Go to", label: typeof def.title === "function" ? def.title() : def.title, icon: def.icon || "arrow", run: () => go(id) });
    out.push({ group: "Actions", label: "Import a statement", icon: "upload", run: () => go("import") }, { group: "Actions", label: "New journal entry", icon: "journal", run: () => go("journal", { new: true }) },
      { group: "Actions", label: "New invoice", icon: "invoice", run: () => go("invoices", { new: true }) }, { group: "Actions", label: "New rule", icon: "rule", run: () => go("rules", { new: true }) },
      { group: "Actions", label: "Create a business", icon: "building", run: () => createBusinessDialog() }, { group: "Actions", label: S().prefs().mode === "night" ? "Switch to day theme" : "Switch to night theme", icon: "moon", run: () => toggleTheme() },
      { group: "Actions", label: "Sync with Mercury now", icon: "sync", run: () => go("settings-mercury", { syncNow: true }) });
    return [...out, ...commands];
  }
  function openPalette(prefill = "") {
    if ($(".palette-wrap")) return;
    const wrap = h("div.palette-wrap");
    const pal = h("div.palette.glass", { role: "dialog", "aria-modal": "true", "aria-label": "Search or ask" });
    const inp = h("input", { placeholder: "Search, jump to a page, or ask your books a question", autocomplete: "off", "aria-label": "Search or ask", value: prefill });
    const top = h("div.palette-input"); top.innerHTML = icon("search"); top.append(inp, h("kbd", "esc"));
    const list = h("div.palette-list", { role: "listbox" });
    const ans = h("div.palette-answer", { hidden: true });
    pal.append(top, list, ans);
    wrap.append(pal);
    document.body.append(wrap);
    let hl = 0, shown = [];
    const draw = () => {
      const q = inp.value.trim().toLowerCase();
      const base = baseCommands().filter((c) => !q || `${c.label} ${c.group} ${c.keywords || ""}`.toLowerCase().includes(q));
      const ents = q.length > 1 ? S().entries().filter((e) => e.accountId && `${e.payee} ${e.desc}`.toLowerCase().includes(q)).slice(-6).reverse().map((e) => ({ group: "Transactions", label: `${e.payee} · ${U.money(e.amount)} · ${U.fmtDate(e.date)}`, icon: "list", run: () => go("transactions", { open: e.id }) })) : [];
      const invs = q.length > 1 ? S().invoices().filter((i) => `#${i.number} ${S().customers().find((c) => c.id === i.customerId)?.name}`.toLowerCase().includes(q)).slice(0, 4).map((i) => ({ group: "Invoices", label: `#${i.number} · ${S().customers().find((c) => c.id === i.customerId)?.name} · ${U.money(MB.ledger.invoiceTotal(i))}`, icon: "invoice", run: () => go("invoices", { open: i.id }) })) : [];
      const leds = q.length > 1 ? S().ledgers().filter((l) => `${l.code} ${l.name}`.toLowerCase().includes(q)).slice(0, 4).map((l) => ({ group: "Categories", label: `${l.code} ${l.name}`, icon: "tree", run: () => go("reports-gl", { ledgerId: l.id }) })) : [];
      const ask = q ? [{ group: "Ask Maslow", label: `Ask: “${inp.value.trim()}”`, icon: "ai", ask: inp.value.trim() }] : [
        { group: "Ask Maslow", label: "How much did we spend on software this year?", icon: "ai", ask: "How much did we spend on software this year?" },
        { group: "Ask Maslow", label: "What's our runway?", icon: "ai", ask: "What's our runway?" },
        { group: "Ask Maslow", label: "What changed since last month?", icon: "ai", ask: "What changed since last month?" }];
      shown = q && /\?|how|what|which|why|when|who/.test(q) ? [...ask, ...ents, ...base.slice(0, 6), ...invs, ...leds] : [...base.slice(0, q ? 8 : 10), ...ents, ...invs, ...leds, ...ask];
      hl = Math.min(hl, shown.length - 1);
      list.innerHTML = "";
      let g = null;
      shown.forEach((c, i) => {
        if (c.group !== g) { g = c.group; list.append(h("div.group", g)); }
        const b = h(`button${i === hl ? ".is-hl" : ""}`, { type: "button", role: "option", "aria-selected": i === hl, onclick: () => run(c) });
        b.innerHTML = `${icon(c.icon)}<span>${esc(c.label)}</span>`;
        list.append(b);
      });
    };
    async function run(c) {
      if (!c) return;
      if (c.run) { wrap.remove(); c.run(); return; }
      ans.hidden = false;
      ans.innerHTML = `<p><span class="ai-spark">${icon("ai")}</span> <span class="muted">Thinking with ${esc(MB.ai.providerFor("ask")?.name || "AI")}…</span></p>`;
      const res = await MB.ai.ask(c.ask);
      MB.app.renderAnswer(ans, res, () => wrap.remove());
    }
    inp.addEventListener("input", () => { hl = 0; ans.hidden = true; draw(); });
    inp.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); hl = (hl + 1) % shown.length; draw(); }
      if (e.key === "ArrowUp") { e.preventDefault(); hl = (hl - 1 + shown.length) % shown.length; draw(); }
      if (e.key === "Enter") { e.preventDefault(); run(shown[hl]); }
      if (e.key === "Escape") { e.preventDefault(); wrap.remove(); }
    });
    wrap.addEventListener("click", (e) => { if (e.target === wrap) wrap.remove(); });
    draw();
    setTimeout(() => inp.focus(), 20);
    if (prefill && /\?/.test(prefill)) run({ ask: prefill });
  }
  /** Render an MB.ai.ask() result into a container (used by palette and the Ask screen). */
  function renderAnswer(el, res, onNavigate) {
    el.innerHTML = "";
    const p = h("p");
    el.append(p);
    const text = res.text;
    if (U.reduced()) p.textContent = text;
    else { let i = 0; const caret = h("span.typing-caret"); const span = h("span"); p.append(span, caret); const step = () => { span.textContent = text.slice(0, (i += 3)); if (i < text.length) setTimeout(step, 12); else caret.remove(); }; step(); }
    if (res.bars?.length) el.append(MB.ui.miniBars(res.bars.map((b) => b.value), "var(--m-purple)"), h("div.legend", res.bars.length <= 12 ? res.bars.map((b) => b.label).join(" · ") : ""));
    if (res.table) {
      const t = h("table.t");
      t.innerHTML = `<thead><tr>${res.table.cols.map((c, i) => `<th class="${i ? "num" : ""}">${esc(c)}</th>`).join("")}</tr></thead><tbody>${res.table.rows.map((r) => `<tr>${r.map((v, i) => `<td class="${i ? "num" : ""}">${esc(v)}</td>`).join("")}</tr>`).join("")}</tbody>`;
      el.append(h("div.table-wrap", t));
    }
    const actions = h("div.row.wrap");
    if (res.entryIds?.length) actions.append(MB.ui.btn(`Show the ${res.entryIds.length} transactions behind this`, { sm: true, icon: "list", onClick: () => { onNavigate?.(); go("transactions", { ids: res.entryIds, label: "From your question" }); } }));
    if (res.link) actions.append(MB.ui.btn(res.link.label, { sm: true, icon: "arrow", onClick: () => { onNavigate?.(); go(res.link.route); } }));
    if (actions.childNodes.length) el.append(actions);
    if (res.followups?.length) {
      const f = h("div.row.wrap");
      res.followups.forEach((q) => f.append(h("button.chip.ai", { type: "button", onclick: async () => { const r = await MB.ai.ask(q); renderAnswer(el, r, onNavigate); } }, q)));
      el.append(f);
    }
  }

  function shortcutsDialog() {
    const rows = [["⌘K", "Search or ask"], ["G then T / I / R", "Go to Today, Inbox, Reports"], ["E", "Accept the suggestion (Inbox)"], ["L", "Later (Inbox)"], ["C", "Change category"], ["S", "Split"], ["J / K", "Next / previous"], ["Z", "Undo the last change"], ["Esc", "Close a panel"], ["?", "This list"]];
    MB.ui.dialog({ title: "Keyboard shortcuts", body: `<table class="t"><tbody>${rows.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join("")}</tbody></table>`, foot: (api) => [MB.ui.btn("Done", { kind: "primary", onClick: () => api.close() })] });
  }

  /* -------------------------------------------------------- Keyboard */
  let gPending = false;
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); $(".palette-wrap") ? $(".palette-wrap").remove() : openPalette(); return; }
    if (e.target.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (MB.ui.overlayOpen() || $(".palette-wrap")) return;
    if (e.key === "?") { shortcutsDialog(); return; }
    if (e.key.toLowerCase() === "g") { gPending = true; setTimeout(() => (gPending = false), 900); return; }
    if (gPending) { const map = { t: "today", i: "inbox", r: "reports-pnl", x: "transactions", c: "close", a: "accounts", s: "settings-business" }; const r = map[e.key.toLowerCase()]; if (r) { gPending = false; go(r); } }
  });

  /* ------------------------------------------------------------ Boot */
  function boot() {
    S().load();
    applyMode();
    U.on("change", (evt) => {
      if (evt?.company) { render(true); return; }
      const def = screens[current];
      if (def?.onChange && def.onChange(evt, $("#viewHost .view") || $("#bare .view"), params)) { if (!def.bare) renderRail(); return; }
      refresh();
    });
    U.on("prefs", applyMode);
    render();
  }

  MB.app = { go, render, refresh, period, setPreset, periodLabel, openPalette, renderAnswer, command, createBusinessDialog, toggleTheme, nextCloseMonth, timeAgo, params, get current() { return current; }, boot, screens };
})();
