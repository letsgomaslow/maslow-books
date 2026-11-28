/* Maslow Books prototype — Accounts & AR builder.
   Routes: accounts, reconcile (nav: accounts), invoices, rules.
   Reads and writes only through MB.store / MB.ledger. Screen-local UI state lives at the top. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { h, esc, icon, money, fmtDate } = U;
  const S = () => MB.store;
  const L = () => MB.ledger;
  const UI = () => MB.ui;
  const go = (r, p) => MB.app.go(r, p);

  /* ------------------------------------------------------------ State */
  const rec = { accountId: null, month: null };
  const inv = { tab: "open", customerId: "", q: "" };
  const TICK_KEY = "mb-acct-ticks";

  /* ----------------------------------------------------------- Shared */
  const KINDS = [
    ["checking", "Checking", "Everyday bank account"],
    ["savings", "Savings", "Reserve or high-yield account"],
    ["creditCard", "Credit card", "A business card you pay off"],
    ["loan", "Loan", "A loan or line of credit"],
    ["cash", "Cash", "Petty cash on hand"],
    ["other", "Other", "Anything else that holds money"],
  ];
  const KIND_LABEL = Object.fromEntries(KINDS.map(([k, l]) => [k, l]));
  const isOwed = (a) => a?.kind === "creditCard" || a?.kind === "loan";
  const importKind = (a) => (a?.kind === "creditCard" ? "card" : "bank");
  const ro = () => S().isReadOnly();
  const today = () => U.today();
  const curMonth = () => U.monthKey(today());
  const balText = (a, c) => (isOwed(a) ? (c < 0 ? `${money(-c)} credit` : `${money(c)} owed`) : money(c));
  const customerName = (id) => S().customers().find((c) => c.id === id)?.name || "Unknown customer";
  const findCode = (data, code) => data.ledgers.find((l) => l.code === code);
  const stamp = () => new Date().toISOString();

  function pageHead(title, sub, actions = []) {
    return h("div.page-head", h("div", h("h1", title), h("p", sub)), h("div.actions", ...actions.filter(Boolean)));
  }
  function roNote(text) {
    return UI().callout("info", "Read-only", esc(text || "This is the Mercury mirror. Nothing here can change. Switch to your books to make changes."), "lock");
  }
  /** field with a live inline error slot. */
  function fbox(label, control, { hint, span2 } = {}) {
    const el = UI().field(label, control, { hint, span2 });
    const err = h("span.error", { role: "alert" });
    err.hidden = true;
    el.append(err);
    return { el, control, error(msg) { err.hidden = !msg; err.textContent = msg || ""; control.classList?.toggle("invalid", !!msg); return !msg; } };
  }
  const moneyInput = (attrs = {}) => UI().input({ inputmode: "decimal", autocomplete: "off", class: "num", placeholder: "0.00", ...attrs });
  const centsToInput = (c) => (c == null || Number.isNaN(c) ? "" : (c / 100).toFixed(2));
  /** "" -> null, bad -> NaN, else cents */
  const readMoney = (v) => { const t = String(v || "").trim(); if (!t) return null; if (!/^[-−]?\$?[\d,]*\.?\d{0,2}$/.test(t.replace(/\s/g, ""))) return NaN; return U.parseMoney(t.replace("−", "-")); };
  function icoBtn(name, label, onClick, extra = {}) {
    const b = h("button.btn.ghost.icon.sm", { type: "button", "aria-label": label, title: label, onclick: onClick, ...extra });
    b.innerHTML = icon(name);
    return b;
  }
  /** Keep an open sheet in sync with the store; returns an unsubscribe fn. */
  const liveSheet = (redraw) => U.on("change", () => { try { redraw(); } catch (e) { console.error(e); } });

  /* --------------------------------------------- Batches and entries */
  const batchMonth = (b) => { const m = /(\d{4})-(\d{2})/.exec(b.file || ""); return m ? `${m[1]}-${m[2]}` : (b.postedAt || b.createdAt || today()).slice(0, 7); };
  /** Entries a batch posted: linked by batchId, or (older imports without links) the account's file rows for that statement window. */
  function batchEntries(data, b) {
    const linked = data.entries.filter((e) => e.batchId === b.id);
    if (!/^b_(\d+|nov\d)$/.test(b.id) || !b.postedAt) return linked;
    // Seeded statements were imported before entries carried a batch link; attribute by window.
    const mk = batchMonth(b);
    const same = data.batches.filter((x) => x.accountId === b.accountId && batchMonth(x) === mk && x.status !== "undone").sort((x, y) => (x.postedAt || "").localeCompare(y.postedAt || ""));
    const i = same.findIndex((x) => x.id === b.id);
    const from = i > 0 ? same[i - 1].postedAt.slice(0, 10) : `${mk}-01`;
    const to = i < same.length - 1 ? U.addDays(b.postedAt.slice(0, 10), -1) : U.endOfMonth(mk);
    const implicit = data.entries.filter((e) => !e.batchId && e.accountId === b.accountId && e.source === "csv" && e.date >= from && e.date <= to);
    return [...implicit, ...linked];
  }
  /** Remove entries and tidy every record that points at them (tasks, receipts, invoice payments). */
  function removeEntries(data, ids) {
    const set = new Set(ids);
    data.entries = data.entries.filter((e) => !set.has(e.id));
    for (const t of data.tasks || []) if (t.status === "open" && (t.entryIds || []).some((id) => set.has(id))) { t.status = "resolved"; t.resolvedNote = "Its transactions were removed."; }
    for (const r of data.receipts || []) {
      if (r.entryId && set.has(r.entryId)) { r.entryId = null; r.status = "inbox"; }
      if (r.candidates) r.candidates = r.candidates.filter((id) => !set.has(id));
    }
    for (const i of data.invoices || []) {
      const before = (i.payments || []).length;
      i.payments = (i.payments || []).filter((p) => !set.has(p.entryId));
      if (i.payments.length !== before && i.status !== "void" && i.status !== "draft") i.status = i.payments.length ? "partial" : "sent";
    }
    for (const e of data.entries) if (e.correctsId && set.has(e.correctsId)) e.correctsId = null;
  }

  /* --------------------------------------------------- Statement math */
  function firstMonth(a) {
    let k = U.monthKey(a.openingDate || S().company()?.booksStart || today());
    for (const e of S().entries()) if (e.date.slice(0, 7) < k && e.lines.some((l) => l.ledgerId === a.ledgerId)) k = e.date.slice(0, 7);
    return k;
  }
  const sideSign = (a) => (isOwed(a) ? -1 : 1);
  /** Running register for one account and month, built from the account's ledger lines (journals included). */
  function register(a, mk) {
    const from = `${mk}-01`, to = U.endOfMonth(mk), sg = sideSign(a);
    const opening = L().accountBalance(a.id, U.addDays(from, -1));
    let run = opening;
    const rows = [];
    const list = S().entries().filter((e) => !e.pending && !e.voided && e.date >= from && e.date <= to && e.lines.some((l) => l.ledgerId === a.ledgerId));
    list.sort((x, y) => x.date.localeCompare(y.date));
    for (const e of list) {
      const raw = U.sum(e.lines.filter((l) => l.ledgerId === a.ledgerId), (l) => l.amount);
      const eff = raw * sg;
      run += eff;
      rows.push({ entry: e, raw, eff, run });
    }
    return { opening, rows, closing: run };
  }
  function mercuryChanges(a, mk) {
    return S().tasks().filter((t) => t.kind === "mercuryChangedAfterPost" && t.status === "open" && t.change?.field === "amount")
      .map((t) => ({ task: t, entry: S().entry(t.entryIds?.[0]) }))
      .filter((x) => x.entry && x.entry.accountId === a.id && U.monthKey(x.entry.date) === mk);
  }
  /** Statement ending balance for an account-month: saved, then the import file, then Mercury. */
  function statementFor(a, mk) {
    const saved = S().d()?.statements?.[a.id]?.[mk];
    if (saved) return { ending: saved.ending, source: saved.source, kind: "saved", at: saved.at };
    const book = L().accountBalance(a.id, U.endOfMonth(mk));
    if (a.source === "mercury") {
      if (mk < curMonth()) return { ending: book, source: "From your Mercury statement", kind: "mercury" };
      const delta = U.sum(mercuryChanges(a, mk), (x) => (x.task.change.to - x.task.change.from) * sideSign(a));
      return { ending: book + delta, source: `Mercury issues the ${U.monthLabel(mk, true).split(" ")[0]} statement on ${fmtDate(U.addDays(U.endOfMonth(mk), 1))}. This is Mercury's balance today.`, kind: "mercury" };
    }
    const b = S().batches().find((x) => x.accountId === a.id && x.status === "posted" && batchMonth(x) === mk && !/-[a-z]\.csv$/i.test(x.file || ""));
    if (b) return { ending: book, source: `From ${b.file} (it tied out when it was imported)`, kind: "batch" };
    return null;
  }
  /** One-time demo plant: Summit's November statement, which doesn't include the duplicate Lumenet charge. */
  function plantDemo() {
    const co = S().company();
    if (!co || co.id !== "co_fern" || ro()) return;
    const a = S().account("a_card");
    if (!a || S().d().statements?.a_card?.["2026-11"]) return;
    const dup = S().entries().find((e) => e.batchId === "b_nov2" && e.payee === "Lumenet Fiber" && e.date === "2026-11-10");
    const owed = L().accountBalance("a_card", "2026-11-30") - (dup ? -dup.amount : 0);
    S().mutate("Statement balance", (data) => {
      (data.statements ||= {}).a_card ||= {};
      data.statements.a_card["2026-11"] = { ending: owed, source: "Entered from Summit's November statement by Jordan Reyes", at: "2026-11-23" };
    }, { undoable: false, audit: false, silent: true });
  }
  const nextNeeded = (a) => (a.reconciledThrough ? U.addMonths(U.monthKey(a.reconciledThrough), 1) : firstMonth(a));
  const isReconciled = (a, mk) => !!a.reconciledThrough && U.endOfMonth(mk) <= a.reconciledThrough;
  function monthState(a, mk) {
    if (isReconciled(a, mk)) return { state: "done" };
    const st = statementFor(a, mk);
    if (!st) return { state: "open" };
    const diff = st.ending - L().accountBalance(a.id, U.endOfMonth(mk));
    return { state: diff === 0 ? "ties" : "diff", diff };
  }

  /* ------------------------------------------------------------ Ticks */
  const tickKey = (a, mk) => `${S().company()?.id}|${a.id}|${mk}`;
  const getTicks = (a, mk) => new Set((U.storage.get(TICK_KEY, {})[tickKey(a, mk)]) || []);
  function setTicks(a, mk, set) { const all = U.storage.get(TICK_KEY, {}); all[tickKey(a, mk)] = [...set]; U.storage.set(TICK_KEY, all); }

  /* ================================================================
     ACCOUNTS
     ================================================================ */
  function lastImport(a) {
    if (a.source === "mercury") { const m = S().d()?.mercury; return m?.lastSync ? `Synced ${MB.app.timeAgo(m.lastSync)}` : "Not synced yet"; }
    const b = S().batches().filter((x) => x.accountId === a.id && x.status === "posted" && x.postedAt).sort((x, y) => y.postedAt.localeCompare(x.postedAt))[0];
    return b ? `${fmtDate(b.postedAt.slice(0, 10))} · ${b.file}` : "No imports yet";
  }
  function sparkValues(a) {
    const cur = curMonth();
    let k = firstMonth(a) > U.addMonths(cur, -11) ? firstMonth(a) : U.addMonths(cur, -11);
    const out = [];
    while (k <= cur) { out.push(L().accountBalance(a.id, k === cur ? today() : U.endOfMonth(k))); k = U.addMonths(k, 1); }
    if (out.length < 2) out.unshift(L().accountBalance(a.id, U.addDays(`${firstMonth(a)}-01`, -1)));
    return out;
  }
  function reconChip(a) {
    const lastEnd = U.endOfMonth(U.addMonths(curMonth(), -1));
    if (!a.reconciledThrough) return UI().chip("Not reconciled yet", { kind: "warn" });
    return UI().chip(`Reconciled through ${fmtDate(a.reconciledThrough)}`, { kind: a.reconciledThrough >= lastEnd ? "ok" : "warn" });
  }
  function accountCard(a, i) {
    const bal = L().accountBalance(a.id, today());
    const card = h("article.data.card.acct-card", { style: `--i:${i}` });
    const glyph = h("span.acct-glyph", { "aria-hidden": "true", html: icon(a.kind === "creditCard" ? "card" : a.kind === "loan" ? "building" : "bank") });
    const more = icoBtn("more", `More for ${a.name}`, (e) => UI().menu(e.currentTarget, [
      { label: "Import history", icon: "archive", onClick: () => historySheet(a.id) },
      !ro() && { label: "Edit account", icon: "edit", onClick: () => accountSheet(a.id) },
      !ro() && { label: "Archive", icon: "archive", onClick: () => archiveAccount(a.id) },
    ], { align: "end" }));
    const meta = [KIND_LABEL[a.kind] || "Account", a.institution, a.mask ? `••${a.mask}` : null].filter(Boolean).join(" · ");
    card.append(h("div.acct-card-top", glyph, h("div.acct-card-name", h("h3", a.name), h("small", meta)), more));
    const balEl = h("div.acct-bal", h("span.num", { class: bal < 0 && !isOwed(a) ? "neg" : "" }, money(isOwed(a) ? Math.abs(bal) : bal)), isOwed(a) ? h("span.acct-owed", bal < 0 ? "credit balance" : "owed") : null);
    card.append(balEl);
    const sp = h("div.acct-spark");
    sp.append(UI().spark(sparkValues(a), { w: 300, h: 56, color: isOwed(a) ? "var(--m-orange)" : "var(--m-teal)", color2: isOwed(a) ? "var(--m-hot-pink)" : "var(--m-purple)" }));
    card.append(sp);
    const dl = h("dl.acct-meta");
    const row = (k, v) => dl.append(h("dt", k), h("dd", v));
    row("Source", UI().chip(a.source === "mercury" ? "Mercury · daily sync" : "CSV uploads", { kind: a.source === "mercury" ? "rule" : "", color: a.source === "mercury" ? "var(--info)" : "var(--m-tan)" }));
    row("Last import", h("span", lastImport(a)));
    row("Reconciled", reconChip(a));
    card.append(dl);
    card.append(h("div.acct-actions",
      ro() ? null : UI().btn("Import a statement", { sm: true, icon: "upload", onClick: () => go("import", { accountId: a.id, kind: importKind(a) }) }),
      UI().btn("Reconcile", { sm: true, icon: "check", onClick: () => go("reconcile", { accountId: a.id }) }),
      UI().btn("View transactions", { sm: true, kind: "ghost", icon: "list", onClick: () => go("transactions", { filter: { accountId: a.id } }) }),
      UI().btn("Import history", { sm: true, kind: "ghost", icon: "archive", onClick: () => historySheet(a.id) })));
    return card;
  }
  function renderAccounts(view, params) {
    if (params.new) { delete params.new; if (!ro()) setTimeout(() => accountSheet(), 0); }
    if (params.history) { const id = params.history; delete params.history; setTimeout(() => historySheet(id), 0); }
    const all = S().accounts();
    const active = all.filter((a) => !a.archived), archived = all.filter((a) => a.archived);
    const addBtn = ro() ? null : UI().btn("Add account", { kind: "primary", icon: "plus", onClick: () => accountSheet() });
    view.append(pageHead("Accounts", "The bank accounts, cards and loans you keep books for. Each one has its own ledger.", [
      ro() ? null : UI().btn("Import a statement", { icon: "upload", onClick: () => go("import") }), addBtn]));
    const page = h("div.page.enter");
    view.append(page);
    if (ro()) page.append(roNote());
    if (!active.length) {
      page.append(h("div.data.card", { style: `--i:${1}` }, UI().empty({ title: "No accounts yet", text: "Add the bank accounts, cards and loans you keep books for.", action: ro() ? null : UI().btn("Add account", { kind: "primary", icon: "plus", onClick: () => accountSheet() }) })));
    } else {
      // Summary
      const cash = L().cashOnHand(today());
      const owedCards = U.sum(active.filter((a) => a.kind === "creditCard"), (a) => L().accountBalance(a.id, today()));
      const owedLoans = U.sum(active.filter((a) => a.kind === "loan"), (a) => L().accountBalance(a.id, today()));
      const lastEnd = U.endOfMonth(U.addMonths(curMonth(), -1));
      const behind = active.filter((a) => !a.reconciledThrough || a.reconciledThrough < lastEnd);
      const odo = h("div.acct-hero-num.num");
      UI().odometer(odo, cash);
      const sum = h("section.data.card.acct-summary", { style: `--i:${1}` },
        h("div", h("div.card-title", "Total cash"), odo, h("small.muted", `Across ${active.filter((a) => !isOwed(a)).length} cash accounts today`)),
        h("div.acct-sum-stats",
          stat(owedCards >= 0 ? "Owed on cards" : "Card credit balance", money(Math.abs(owedCards)), owedCards > 0 ? "neg" : ""),
          owedLoans ? stat("Owed on loans", money(owedLoans), "neg") : null,
          h("div.acct-stat", h("span.card-title", "Reconciliation"), behind.length
            ? h("button.link", { type: "button", onclick: () => go("reconcile", { accountId: behind[0].id }) }, `${behind.length} not reconciled through ${fmtDate(lastEnd)}`)
            : h("span.pos", "Every account is reconciled"))));
      page.append(sum);
      const groups = [["Cash", (a) => !isOwed(a)], ["Credit cards", (a) => a.kind === "creditCard"], ["Loans", (a) => a.kind === "loan"]];
      let i = 2;
      for (const [label, f] of groups) {
        const list = active.filter(f);
        if (!list.length) continue;
        const total = U.sum(list, (a) => L().accountBalance(a.id, today()));
        page.append(h("div.acct-group-head", { style: `--i:${i}` }, h("h2", label), h("span.num.muted", label === "Cash" ? money(total) : balText({ kind: "loan" }, total))));
        page.append(h("div.acct-grid", { style: `--i:${i + 1}` }, list.map((a, k) => accountCard(a, k))));
        i += 2;
      }
    }
    if (archived.length) {
      const det = h("details.data.card.acct-archived", { style: `--i:${8}` }, h("summary", `Archived accounts (${archived.length})`));
      archived.forEach((a) => det.append(h("div.list-row", h("div.grow", h("b", a.name), h("small", [KIND_LABEL[a.kind], a.institution, a.mask ? `••${a.mask}` : ""].filter(Boolean).join(" · "))),
        ro() ? null : UI().btn("Restore", { sm: true, onClick: () => S().act(`Restored ${a.name}`, (data) => { const x = data.accounts.find((y) => y.id === a.id); x.archived = false; const l = data.ledgers.find((y) => y.id === x.ledgerId); if (l) l.archived = false; }, `Restored ${a.name}`) }))));
      page.append(det);
    }
    page.append(h("p.faint.xs.acct-hint", "Shortcut: G then A opens Accounts. Esc closes a panel."));
  }
  function stat(label, value, cls = "") { return h("div.acct-stat", h("span.card-title", label), h(`span.num.acct-stat-v${cls ? `.${cls}` : ""}`, value)); }

  function archiveAccount(id) {
    const a = S().account(id);
    const bal = L().accountBalance(id);
    if (bal !== 0) { UI().toast(`${a.name} can only be archived at a $0.00 balance. It's ${balText(a, bal)}.`, { kind: "err", ttl: 6000 }); return; }
    S().act(`Archived ${a.name}`, (data) => {
      const x = data.accounts.find((y) => y.id === id);
      if (L().accountBalance(id) !== 0) S().fail("NOT_ZERO", "Accounts can only be archived at a zero balance.");
      x.archived = true;
      const l = data.ledgers.find((y) => y.id === x.ledgerId); if (l) l.archived = true;
    }, `Archived ${a.name}`);
  }

  /** Add / edit account (AccountForm parity). */
  function accountSheet(id) {
    if (ro()) return;
    const editing = id ? S().account(id) : null;
    let kind = editing?.kind || "checking";
    const name = fbox("Account name", UI().input({ value: editing?.name || "", maxlength: 120, placeholder: "e.g. Operating checking", autofocus: true }));
    const inst = fbox("Institution", UI().input({ value: editing?.institution || "", placeholder: "e.g. Chase" }), { hint: "The bank or card issuer, e.g. Chase" });
    const mask = fbox("Last 4 digits", UI().input({ value: editing?.mask || "", inputmode: "numeric", maxlength: 4, placeholder: "1234" }), { hint: "Optional. Only the last 4 — never the full number." });
    const amt = fbox("Opening balance", moneyInput(), { hint: "Optional. The account balance on that date." });
    const date = fbox("Opening balance date", UI().input({ type: "date" }));
    const setHint = () => { amt.el.querySelector(".hint").textContent = isOwed({ kind }) ? "Optional. The amount owed on that date." : "Optional. The account balance on that date."; };
    const body = h("div.stack");
    if (!editing) {
      const kinds = h("div.radio-cards.acct-kinds", { role: "radiogroup", "aria-label": "Account type" });
      KINDS.forEach(([k, label, sub]) => {
        const inp = h("input", { type: "radio", name: "acct-kind", value: k });
        inp.checked = k === kind;
        inp.addEventListener("change", () => { kind = k; setHint(); });
        kinds.append(h("label.radio-card", inp, h("div", h("b", label), h("small", sub))));
      });
      body.append(h("div.field", h("span.label", "Account type"), kinds));
    } else {
      body.append(h("div.acct-kind-fixed", h("span.label.faint.xs", "Account type"), h("div", h("b", KIND_LABEL[editing.kind]), h("small.faint", " · The type can't change after the account is created."))));
    }
    body.append(name.el, h("div.form-grid", inst.el, mask.el));
    if (!editing) {
      body.append(h("div.form-grid", amt.el, date.el));
      body.append(h("p.faint.xs", "An opening balance posts a journal entry against Opening Balance Retained Earnings (80100). It can't be dated in a closed period."));
      setHint();
    } else {
      const bal = L().accountBalance(editing.id);
      body.append(h("div.acct-archive-box", h("div", h("b", "Archive this account"), h("small.muted", bal === 0 ? "It has a $0.00 balance, so it can be archived. Its history stays in your books." : `Archiving needs a $0.00 balance. It's ${balText(editing, bal)} today.`)),
        UI().btn("Archive", { sm: true, kind: "danger", disabled: bal !== 0, onClick: () => { sh.close(); archiveAccount(editing.id); } })));
    }
    const submit = () => {
      const n = name.control.value.trim(), m = mask.control.value.trim(), ins = inst.control.value.trim();
      let ok = name.error(!n ? "Give the account a name." : n.length > 120 ? "Keep the name under 120 characters." : "");
      ok = mask.error(m && !/^\d{4}$/.test(m) ? "Enter exactly 4 digits, or leave it blank." : "") && ok;
      let cents = null, d = "";
      if (!editing) {
        cents = readMoney(amt.control.value); d = date.control.value;
        ok = amt.error(Number.isNaN(cents) ? "Enter an amount like 1,250.00." : cents != null && !d ? "" : (cents == null && d ? "Enter the balance on that date, or clear the date." : "")) && ok;
        ok = date.error(cents != null && !Number.isNaN(cents) && !d ? "Pick the date of that balance." : d && S().isLocked(d) && cents != null ? `That date is in a closed period (through ${fmtDate(S().company().closedThrough, { year: true })}). Pick a later date.` : "") && ok;
      }
      if (!ok) { sh.el.querySelector(".invalid")?.focus(); return; }
      if (editing) {
        S().act(`Updated ${n}`, (data) => { const x = data.accounts.find((y) => y.id === editing.id); x.name = n; x.institution = ins; x.mask = m; const l = data.ledgers.find((y) => y.id === x.ledgerId); if (l) l.name = n; }, `Saved ${n}`);
        sh.close();
        return;
      }
      try {
        S().mutate(`Added ${n}`, (data, co) => {
          if (cents != null) S().guardOpen(d, "The opening balance date");
          const acct = { id: U.uid("a"), name: n, kind, institution: ins, mask: m, source: "csv", openingDate: d || today(), reconciledThrough: null, createdAt: today() };
          data.accounts.push(acct);
          MB.seed.addAccountLedger(data, acct);
          if (cents) {
            const sg = isOwed(acct) ? -1 : 1;
            const ob = findCode(data, "80100");
            data.entries.push({ id: U.uid("je"), kind: "opening", date: d, desc: `Opening balance: ${n}`, payee: "", memo: `Opening balance for ${n}`, accountId: null, amount: 0,
              lines: [{ ledgerId: acct.ledgerId, amount: sg * cents }, { ledgerId: ob.id, amount: -sg * cents }], method: "manual", reviewed: true, number: data.nextJe++, correctsId: null, comments: [], createdAt: stamp() });
          }
          return acct;
        });
        UI().toast(`Added ${n}`, { undo: () => S().undo() });
        sh.close();
      } catch (e) {
        if (e instanceof S().BooksError && e.code === "PERIOD_CLOSED") date.error(e.message); else S().report(e);
      }
    };
    const sh = UI().sheet({ title: editing ? `Edit ${editing.name}` : "Add account", sub: editing ? "Rename it or fix the institution and last 4." : "A bank account, card or loan you keep books for.", body,
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn(editing ? "Save changes" : "Save account", { kind: "primary", onClick: submit })) });
    sh.el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input:not([type=radio])")) { e.preventDefault(); submit(); } });
    focusFirst(sh, name.control);
  }

  /** Import history with Undo import. */
  function historySheet(id) {
    const draw = () => {
      const a = S().account(id);
      if (!a) return h("p.muted", "This account no longer exists.");
      const wrap = h("div.stack");
      const list = S().batches().filter((b) => b.accountId === id).sort((x, y) => (y.postedAt || y.createdAt || "").localeCompare(x.postedAt || x.createdAt || ""));
      if (a.source === "mercury") wrap.append(UI().callout("info", "Synced from Mercury", `${esc(a.name)} syncs from Mercury. ${esc(lastImport(a))}. Statements you upload for it are listed here too.`, "sync"));
      if (!list.length) { wrap.append(UI().empty({ title: "No imports yet", text: "Statements you import into this account will be listed here.", orb: false, action: ro() ? null : UI().btn("Import a statement", { icon: "upload", onClick: () => { sh.close(); go("import", { accountId: id, kind: importKind(a) }); } }) })); return wrap; }
      const data = S().d();
      for (const b of list) {
        const c = b.counts || {};
        const entries = batchEntries(data, b);
        const status = b.status || "staged";
        const chip = { posted: ["Posted", "ok"], staged: ["Staged — needs review", "warn"], undone: ["Undone", ""], discarded: ["Discarded", ""] }[status] || [status, ""];
        const seeded = /^b_(\d+|nov\d)$/.test(b.id);
        const counts = [`${status === "posted" && seeded ? entries.length : c.posted ?? entries.length} posted`, `${c.duplicates || 0} duplicate${c.duplicates === 1 ? "" : "s"} skipped`, `${c.transfers || 0} transfer${c.transfers === 1 ? "" : "s"}`, `${c.held || 0} held`].join(" · ");
        const when = b.postedAt ? `Posted ${fmtDate(b.postedAt.slice(0, 10), { year: true })} at ${b.postedAt.slice(11, 16)}` : b.createdAt ? `Uploaded ${fmtDate(b.createdAt.slice(0, 10), { year: true })}` : "Not posted yet";
        const locked = entries.some((e) => S().isLocked(e.date)) || (!entries.length && S().isLocked(U.endOfMonth(batchMonth(b))));
        let action = null;
        if (status === "staged") action = UI().btn("Review", { sm: true, icon: "arrow", onClick: () => { sh.close(); go("import-review", { batchId: b.id }); } });
        else if (status === "posted" && !ro()) action = UI().btn("Undo import", { sm: true, icon: "undo", title: locked ? "This import is in a closed period" : `Removes ${entries.length} transactions`, onClick: () => undoImport(b.id) });
        wrap.append(h("div.acct-batch", h("span.acct-batch-ico", { html: icon("file"), "aria-hidden": "true" }),
          h("div.grow", h("div.row.wrap", h("b", b.file || "Statement"), UI().chip(chip[0], { kind: chip[1] }), locked && status === "posted" ? UI().chip("Closed period", { kind: "", title: "Entries are locked" }) : null),
            h("small.muted", when), h("small.faint", status === "undone" ? `Undone ${fmtDate((b.undoneAt || today()).slice(0, 10), { year: true })} · removed ${b.removedCount ?? 0} transactions` : counts)),
          action));
      }
      wrap.append(h("p.faint.xs", "Undo removes every transaction the import posted. It works only while all of them are in open periods."));
      return wrap;
    };
    const a = S().account(id);
    const sh = UI().sheet({ title: "Import history", sub: a ? `${esc(a.name)}${a.mask ? ` ••${esc(a.mask)}` : ""}` : "", body: draw, foot: (api) => UI().btn("Done", { kind: "primary", onClick: () => api.close() }), onClose: () => off() });
    const off = liveSheet(() => sh.setBody(draw));
  }
  function undoImport(batchId) {
    const b = S().batches().find((x) => x.id === batchId);
    if (!b) return;
    let n = 0;
    S().act(`Undid import ${b.file}`, (data, co) => {
      const bb = data.batches.find((x) => x.id === batchId);
      const list = batchEntries(data, bb);
      const locked = list.some((e) => S().isLocked(e.date)) || (!list.length && S().isLocked(U.endOfMonth(batchMonth(bb))));
      if (locked) S().fail("UNDO_LOCKED", `${bb.file} has transactions in a closed period (through ${fmtDate(co.closedThrough, { year: true })}). It can't be undone. Use a correcting entry instead.`);
      n = list.length;
      removeEntries(data, list.map((e) => e.id));
      bb.status = "undone"; bb.undoneAt = stamp(); bb.removedCount = n;
    }, `Undid ${b.file}: removed the transactions it posted`);
  }

  /* ================================================================
     RECONCILE
     ================================================================ */
  function renderReconcile(view, params) {
    if (params.accountId) { rec.accountId = params.accountId; rec.month = params.month || null; delete params.accountId; delete params.month; }
    const accts = S().accounts().filter((a) => !a.archived);
    view.append(pageHead("Reconcile", "Check each month against the statement. When the difference is zero, mark it reconciled.", [
      UI().btn("Accounts", { kind: "ghost", icon: "back", onClick: () => go("accounts") })]));
    const page = h("div.page.enter");
    view.append(page);
    if (!accts.length) { page.append(h("div.data.card", UI().empty({ title: "No accounts to reconcile", text: "Add an account and import a statement first.", action: ro() ? null : UI().btn("Add account", { kind: "primary", onClick: () => go("accounts", { new: true }) }) }))); return; }
    plantDemo();
    let a = S().account(rec.accountId);
    if (!a || a.archived) a = accts[0];
    if (rec.accountId !== a.id) rec.month = null;
    rec.accountId = a.id;
    const cur = curMonth(), first = firstMonth(a);
    if (!rec.month || rec.month < first || rec.month > cur) { const n = nextNeeded(a); rec.month = n > cur ? cur : n < first ? first : n; }
    const mk = rec.month;
    if (ro()) page.append(roNote("This is the Mercury mirror. You can look at reconciliations here, but not change them."));

    // Pickers
    const picker = h("section.data.card.acct-rec-pick", { style: `--i:${1}` });
    picker.append(UI().seg(accts.map((x) => ({ value: x.id, label: `${x.name}${x.mask ? ` ••${x.mask}` : ""}` })), a.id, (v) => { rec.accountId = v; rec.month = null; MB.app.refresh(); }, { ariaLabel: "Account" }));
    const years = []; for (let y = Number(first.slice(0, 4)); y <= Number(cur.slice(0, 4)); y++) years.push(String(y));
    const yr = mk.slice(0, 4);
    const pillRow = h("div.acct-pillrow");
    if (years.length > 1) pillRow.append(UI().seg(years, yr, (y) => { const k = `${y}-${y === cur.slice(0, 4) ? cur.slice(5) : "12"}`; rec.month = k < first ? first : k; MB.app.refresh(); }, { ariaLabel: "Year" }));
    else pillRow.append(h("span.acct-year", yr));
    const months = h("div.acct-months", { role: "group", "aria-label": "Month" });
    for (let m = 1; m <= 12; m++) {
      const k = `${yr}-${String(m).padStart(2, "0")}`;
      if (k < first || k > cur) continue;
      const st = monthState(a, k);
      const mark = { done: "✓", ties: "", diff: "Δ", open: "" }[st.state];
      const label = `${U.monthLabel(k)}${st.state === "done" ? ", reconciled" : st.state === "diff" ? `, off by ${money(Math.abs(st.diff))}` : st.state === "ties" ? ", ties out, not marked yet" : ", not reconciled"}`;
      months.append(h(`button.acct-mpill.is-${st.state}`, { type: "button", "aria-pressed": String(k === mk), "aria-label": label, title: label, onclick: () => { rec.month = k; MB.app.refresh(); } }, U.monthLabel(k), mark ? h("i", { "aria-hidden": "true" }, mark) : null));
    }
    pillRow.append(months);
    picker.append(pillRow);
    picker.append(h("div.acct-legend.faint.xs", h("span", h("i.acct-dot.is-done"), "Reconciled"), h("span", h("i.acct-dot.is-ties"), "Ties out"), h("span", h("i.acct-dot.is-diff"), "Has a difference"), h("span", h("i.acct-dot.is-open"), "No statement yet")));
    page.append(picker);

    // Balances
    const end = U.endOfMonth(mk);
    const reg = register(a, mk);
    const book = reg.closing;
    const st = statementFor(a, mk);
    const diff = st ? st.ending - book : null;
    const done = isReconciled(a, mk);
    const bal = h("section.data.card.acct-rec-bal", { style: `--i:${2}` });
    const inp = moneyInput({ value: centsToInput(st?.ending), disabled: ro() || done, "aria-label": "Statement ending balance" });
    const stBox = fbox(isOwed(a) ? `Statement balance owed on ${fmtDate(end)}` : `Statement ending balance on ${fmtDate(end)}`, inp, { hint: [st ? st.source : a.source === "mercury" ? "From your Mercury statement" : "Type the ending balance from your statement.", isOwed(a) ? "A negative amount means a credit balance." : ""].filter(Boolean).map((t) => (/[.)]$/.test(t) ? t : `${t}.`)).join(" ") });
    inp.addEventListener("change", () => {
      const c = readMoney(inp.value);
      if (c == null) { if (S().d().statements?.[a.id]?.[mk]) S().act("Cleared a statement balance", (data) => { delete data.statements[a.id][mk]; }, "Cleared the statement balance"); return; }
      if (Number.isNaN(c)) { stBox.error("Enter an amount like 1,250.00."); return; }
      stBox.error("");
      S().act(`Entered the ${a.name} statement balance for ${U.monthLabel(mk, true)}`, (data) => {
        (data.statements ||= {})[a.id] ||= {};
        data.statements[a.id][mk] = { ending: c, source: `Typed by ${S().user().name} on ${fmtDate(today())}`, at: today() };
      }, "Saved the statement balance");
    });
    const diffEl = diff == null ? h("span.faint", "Enter the statement balance") : diff === 0 ? h("span.pos.acct-ties", { html: `${icon("check")} Ties out` }) : h("span.num.neg", `${diff > 0 ? "+" : "−"}${money(Math.abs(diff))}`);
    bal.append(h("div.acct-rec-grid",
      h("div", stBox.el),
      h("div.acct-stat", h("span.card-title", isOwed(a) ? "Owed in your books" : "Book balance"), h("span.num.acct-stat-v", isOwed(a) ? balText(a, book) : money(book)), h("small.faint", `${reg.rows.length} transactions in ${U.monthLabel(mk, true)}`)),
      h("div.acct-stat", h("span.card-title", "Difference"), h("span.acct-stat-v", diffEl), h("small.faint", diff ? (isOwed(a) ? (diff < 0 ? "Your books show more owed than the statement" : "The statement shows more owed than your books") : (diff < 0 ? "Your books show more than the statement" : "The statement shows more than your books")) : "Statement minus books"))));
    // Mark reconciled
    const need = nextNeeded(a);
    const foot = h("div.acct-rec-foot");
    if (done) {
      foot.append(h("span.pos.acct-ties", { html: `${icon("check")} Reconciled through ${esc(fmtDate(a.reconciledThrough, { year: true }))}` }));
      if (a.reconciledThrough === end && !ro()) foot.append(UI().btn(`Undo the ${U.monthLabel(mk)} reconciliation`, { sm: true, kind: "ghost", icon: "undo", onClick: () => S().act(`Undid the ${a.name} reconciliation for ${U.monthLabel(mk, true)}`, (data) => { const x = data.accounts.find((y) => y.id === a.id); const prev = U.endOfMonth(U.addMonths(mk, -1)); x.reconciledThrough = prev < `${firstMonth(x)}-01` ? null : prev; }, `${U.monthLabel(mk, true)} is no longer marked reconciled`) }));
    } else if (!ro()) {
      if (mk > need) {
        foot.append(h("span.muted.small", `${U.monthLabel(need, true)} isn't reconciled yet. Months are reconciled in order.`), UI().btn(`Go to ${U.monthLabel(need, true)}`, { sm: true, icon: "arrow", onClick: () => { rec.month = need; MB.app.refresh(); } }));
      }
      const can = diff === 0 && mk <= need;
      const btnMark = UI().btn(`Mark reconciled through ${fmtDate(end, { year: true })}`, { kind: "primary", icon: "check", disabled: !can, title: can ? "" : diff == null ? "Enter the statement balance first" : diff !== 0 ? "The difference must be $0.00" : "Reconcile earlier months first", onClick: () => {
        S().act(`Reconciled ${a.name} through ${fmtDate(end, { year: true })}`, (data) => {
          const x = data.accounts.find((y) => y.id === a.id);
          x.reconciledThrough = end;
          (data.reconciliations ||= []).unshift({ id: U.uid("rc"), accountId: a.id, through: end, statementEnding: st.ending, at: stamp(), by: S().user().name });
        }, `Reconciled ${a.name} through ${fmtDate(end)}`);
        const nx = U.addMonths(mk, 1);
        if (nx <= cur) { rec.month = nx; MB.app.refresh(); }
      } });
      foot.append(h("span.spacer"), btnMark);
    }
    bal.append(foot);
    page.append(bal);

    // Diff finder
    if (diff) page.append(diffFinder(a, mk, reg, diff));

    // Register
    page.append(registerCard(a, mk, reg, diff ? explainers(a, mk, reg, diff) : null));
  }

  /** Candidates that could explain a difference (statement − books), each with a one-click fix path. */
  function explainers(a, mk, reg, diff) {
    const out = [];
    const rows = reg.rows.filter((r) => r.entry.accountId === a.id);
    const N = S().norm;
    // Likely duplicates: same amount within ±3 days.
    const seen = new Set();
    for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      const x = rows[i], y = rows[j];
      if (x.eff !== y.eff || Math.abs(U.daysBetween(x.entry.date, y.entry.date)) > 3) continue;
      const similar = N(x.entry.payee) === N(y.entry.payee) || N(x.entry.desc) === N(y.entry.desc);
      if (!similar) continue;
      const copy = !y.entry.reviewed || y.entry.batchId ? y : !x.entry.reviewed || x.entry.batchId ? x : y;
      const key = [x.entry.id, y.entry.id].join("|");
      if (seen.has(key)) continue; seen.add(key);
      const effect = -copy.eff;
      out.push({ kind: "dup", entryIds: [x.entry.id, y.entry.id], copyId: copy.entry.id, date: copy.entry.date, effect, exact: effect === diff,
        title: `Likely duplicate: ${x.entry.payee} ${money(Math.abs(x.entry.amount))}`,
        text: `${fmtDate(x.entry.date)} and ${fmtDate(y.entry.date)}, same amount${x.entry.batchId !== y.entry.batchId ? ", from two different imports" : ""}. Removing one copy changes the books by ${money(Math.abs(effect))}.` });
    }
    // Sign flips.
    for (const r of rows) {
      const effect = -2 * r.eff;
      const hist = S().entries().filter((e) => e.accountId === a.id && e.id !== r.entry.id && N(e.payee) === N(r.entry.payee));
      const unusual = hist.length >= 2 && hist.every((e) => Math.sign(e.amount) === -Math.sign(r.entry.amount));
      if (effect === diff || unusual) out.push({ kind: "flip", entryIds: [r.entry.id], date: r.entry.date, effect, exact: effect === diff,
        title: `Sign may be flipped: ${r.entry.payee} ${money(r.entry.amount)}`,
        text: unusual ? `Every other ${r.entry.payee} transaction on this account goes the other way.` : `Flipping it would change the books by exactly ${money(Math.abs(effect))}.` });
    }
    // Mercury changed a posted transaction.
    for (const { task, entry } of mercuryChanges(a, mk)) {
      const effect = (task.change.to - task.change.from) * sideSign(a);
      out.push({ kind: "mercury", entryIds: [entry.id], date: entry.date, effect, exact: effect === diff, taskId: task.id,
        title: `Mercury changed ${entry.payee} on ${fmtDate(entry.date)}`, text: `Mercury shows ${money(task.change.to)}; your books show ${money(task.change.from)}. Accept the change in your Inbox.` });
    }
    // Missing transfer legs: one side of a transfer exists in another account, this side doesn't.
    const from = `${mk}-01`, to = U.endOfMonth(mk);
    const tids = new Map();
    for (const e of S().entries()) if (e.transferId) tids.set(e.transferId, (tids.get(e.transferId) || 0) + 1);
    for (const e of S().entries()) {
      if (!e.transferId || tids.get(e.transferId) > 1 || e.accountId === a.id || e.date < U.addDays(from, -5) || e.date > to) continue;
      const effect = -e.amount * sideSign(a);
      if (effect !== diff) continue;
      out.push({ kind: "missing", entryIds: [e.id], date: e.date, effect, exact: true, title: `Missing the other side of a transfer`, text: `${S().account(e.accountId)?.name || "Another account"} sent ${money(Math.abs(e.amount))} on ${fmtDate(e.date)}, but this account has no matching transaction.` });
    }
    // Exactly the difference, booked to another account.
    for (const e of S().entries()) {
      if (!e.accountId || e.accountId === a.id || e.date < from || e.date > to || Math.abs(e.amount) !== Math.abs(diff) || e.transferId) continue;
      out.push({ kind: "elsewhere", entryIds: [e.id], date: e.date, effect: diff, exact: false, title: `Booked to another account? ${e.payee} ${money(e.amount)}`, text: `It's exactly the difference and sits in ${S().account(e.accountId)?.name}. Check which statement it's on.` });
    }
    // Stale import.
    if (a.source !== "mercury") {
      const last = rows.length ? rows[rows.length - 1].entry.date : null;
      const lastAny = S().entries().filter((e) => e.accountId === a.id).map((e) => e.date).sort().pop();
      if (lastAny && lastAny < to && !out.some((c) => c.exact)) out.push({ kind: "import", entryIds: [], date: last || from, effect: 0, exact: false, title: "Some transactions may not be imported yet", text: `Your books have ${a.name} transactions through ${fmtDate(lastAny)}. If the statement runs to ${fmtDate(to)}, import the rest.` });
    }
    if (!out.some((c) => c.exact)) out.push({ kind: "unknown", entryIds: [], date: null, effect: 0, exact: false, title: `A ${money(Math.abs(diff))} transaction may be missing`, text: diff * (isOwed(a) ? -1 : 1) > 0 ? "The statement shows money in that your books don't. Look for a deposit, refund or reversal on the statement." : "The statement shows money out that your books don't. Look for a fee, charge or payment on the statement." });
    return out.sort((x, y) => Number(y.exact) - Number(x.exact));
  }
  function diffFinder(a, mk, reg, diff) {
    const cands = explainers(a, mk, reg, diff);
    const exact = cands.filter((c) => c.exact).sort((x, y) => x.date.localeCompare(y.date));
    const card = h("section.data.card.acct-diff", { style: `--i:${3}` });
    card.append(h("div.card-head", h("span.acct-diff-ico", { html: icon("search"), "aria-hidden": "true" }), h("h3", `Why it's off by ${money(Math.abs(diff))}`), h("span.spacer"), UI().chip("Diff finder", { kind: "rule" })));
    if (exact.length) {
      const d = exact[0].date;
      const prior = U.addDays(d, -1);
      card.append(h("p.acct-diverge", h("b", `Balances agree through ${fmtDate(prior < `${mk}-01` ? U.addDays(`${mk}-01`, -1) : prior)} and first differ on ${fmtDate(d)}`), h("span.muted", ` by ${money(Math.abs(exact[0].effect))}.`)));
    } else card.append(h("p.muted.small", "Nothing in the books explains the whole difference on its own. Start with the most likely causes below."));
    const list = h("div.acct-cands");
    for (const c of cands) {
      const acts = h("div.acct-cand-acts");
      const firstId = c.copyId || c.entryIds[0];
      if (c.kind === "dup" && !ro() && !S().isLocked(c.date)) acts.append(UI().btn("Remove this copy", { sm: true, kind: "primary", onClick: () => removeDuplicate(c.copyId) }));
      if (c.kind === "flip" && c.exact && !ro() && !S().isLocked(c.date)) acts.append(UI().btn("Flip the sign", { sm: true, onClick: () => flipSign(c.entryIds[0]) }));
      if (firstId) acts.append(UI().btn("Open entry", { sm: true, kind: "ghost", icon: "eye", onClick: () => go("transactions", { open: firstId }) }));
      if (c.kind === "dup" || c.kind === "mercury" || c.kind === "flip") acts.append(UI().btn("Review in Inbox", { sm: true, kind: "ghost", icon: "inbox", onClick: () => go("inbox") }));
      if ((c.kind === "import" || c.kind === "unknown" || c.kind === "missing") && !ro()) acts.append(UI().btn("Import a statement", { sm: true, kind: "ghost", icon: "upload", onClick: () => go("import", { accountId: a.id, kind: importKind(a) }) }));
      if (c.kind === "unknown" && !ro()) acts.append(UI().btn("Add a journal entry", { sm: true, kind: "ghost", icon: "journal", onClick: () => go("journal", { new: true }) }));
      list.append(h(`div.acct-cand${c.exact ? ".is-exact" : ""}`,
        h("div.grow", h("div.row.wrap", h("b", c.title), c.exact ? UI().chip("Explains the difference", { kind: "ok" }) : UI().chip("Possible", {})), h("small.muted", c.text)),
        acts));
    }
    card.append(list);
    return card;
  }
  function removeDuplicate(id) {
    const e = S().entry(id);
    if (!e) return;
    S().act(`Removed a duplicate ${e.payee} ${money(Math.abs(e.amount))}`, (data) => {
      const x = data.entries.find((y) => y.id === id);
      S().guardOpen(x.date);
      removeEntries(data, [id]);
      const b = data.batches.find((y) => y.id === x.batchId);
      if (b?.counts) { b.counts.posted = Math.max(0, (b.counts.posted || 0) - 1); b.counts.duplicates = (b.counts.duplicates || 0) + 1; }
    }, `Removed the duplicate ${e.payee} ${money(Math.abs(e.amount))}`);
  }
  function flipSign(id) {
    const e = S().entry(id);
    S().act(`Flipped the sign of ${e.payee} ${money(e.amount)}`, (data) => {
      const x = data.entries.find((y) => y.id === id);
      S().guardOpen(x.date);
      x.amount = -x.amount; x.lines.forEach((l) => { l.amount = -l.amount; });
      x.reviewed = false;
    }, `Flipped ${e.payee} to ${money(-e.amount)}`);
  }
  function registerCard(a, mk, reg, cands) {
    const card = h("section.data.card.acct-reg", { style: `--i:${4}` });
    const ticks = getTicks(a, mk);
    const flag = new Map();
    let divergeId = null;
    if (cands) {
      for (const c of cands) for (const id of c.kind === "dup" ? [c.copyId] : c.entryIds) if (!flag.has(id)) flag.set(id, c);
      const ex = cands.filter((c) => c.exact && c.date).sort((x, y) => x.date.localeCompare(y.date))[0];
      if (ex) divergeId = reg.rows.find((r) => r.entry.date === ex.date && (ex.copyId === r.entry.id || ex.entryIds.includes(r.entry.id)))?.entry.id || null;
    }
    const ticked = reg.rows.filter((r) => ticks.has(r.entry.id));
    const tickSum = U.sum(ticked, (r) => r.eff);
    const head = h("div.card-head", h("h3", `${U.monthLabel(mk, true)} register`), h("span.spacer"),
      h("small.muted.acct-tickinfo", `Ticked ${ticked.length} of ${reg.rows.length} · ${money(tickSum, { sign: true })}`),
      reg.rows.length ? UI().btn(ticked.length === reg.rows.length ? "Clear ticks" : "Tick all", { sm: true, kind: "ghost", onClick: () => { setTicks(a, mk, ticked.length === reg.rows.length ? new Set() : new Set(reg.rows.map((r) => r.entry.id))); MB.app.refresh(); } }) : null);
    card.append(head);
    if (!reg.rows.length) { card.append(UI().empty({ title: `No ${a.name} transactions in ${U.monthLabel(mk, true)}`, text: "Import the statement for this month to see its transactions here.", orb: false, action: ro() ? null : UI().btn("Import a statement", { icon: "upload", onClick: () => go("import", { accountId: a.id, kind: importKind(a) }) }) })); return card; }
    const t = h("table.t.acct-reg-t");
    t.innerHTML = `<thead><tr><th class="acct-tick-col"><span class="sr-only">Ticked</span></th><th>Date</th><th>Description</th><th>Category</th><th class="num">Amount</th><th class="num">${isOwed(a) ? "Owed" : "Balance"}</th></tr></thead>`;
    const tb = h("tbody");
    tb.append(h("tr.acct-open-row", h("td"), h("td.faint.acct-date", fmtDate(U.addDays(`${mk}-01`, -1))), h("td.faint", { colspan: 3 }, "Opening balance"), h("td.num", money(reg.opening))));
    for (const r of reg.rows) {
      const e = r.entry;
      const c = flag.get(e.id);
      const cb = h("input", { type: "checkbox", "aria-label": `Tick ${e.payee || e.desc} ${money(e.amount)}` });
      cb.checked = ticks.has(e.id);
      cb.addEventListener("change", () => { const s = getTicks(a, mk); cb.checked ? s.add(e.id) : s.delete(e.id); setTicks(a, mk, s); MB.app.refresh(); });
      const cat = e.accountId === a.id ? S().categoryOf(e) : null;
      const catEl = !cat ? UI().chip(e.kind === "opening" ? "Opening balance" : "Journal entry", {}) : cat.split ? UI().chip("Split", { color: "var(--text-3)" }) : UI().chip(cat.ledger?.name || "Uncategorized", { color: S().ledgerColor(cat.ledger) });
      const amt = e.accountId === a.id ? e.amount : r.raw;
      const descCell = h("td.acct-desc", h("button.link.acct-entry-link", { type: "button", onclick: () => go("transactions", { open: e.id }) }, e.payee || e.memo || e.desc), h("small.faint", e.desc && e.desc !== e.payee ? e.desc : ""),
        c ? UI().chip(c.kind === "dup" ? "Likely duplicate" : c.kind === "flip" ? "Sign?" : c.kind === "mercury" ? "Changed at Mercury" : "Check", { kind: c.exact ? "err" : "warn" }) : null,
        divergeId === e.id ? UI().chip("Balances diverge here", { kind: "ai" }) : null);
      tb.append(h(`tr${c ? ".acct-flag" : ""}${divergeId === e.id ? ".acct-diverge-row" : ""}${cb.checked ? ".is-ticked" : ""}`, h("td.acct-tick-col", cb), h("td.acct-date.acct-num-l", fmtDate(e.date)), descCell, h("td.acct-cat", catEl),
        h(`td.num${amt < 0 ? ".neg" : ".pos"}`, money(amt, { sign: true })), h("td.num", money(r.run))));
    }
    tb.append(h("tr.total", h("td"), h("td"), h("td", { colspan: 3 }, `Book balance on ${fmtDate(U.endOfMonth(mk))}`), h("td.num", money(reg.closing))));
    t.append(tb);
    card.append(h("div.table-wrap", t));
    card.append(h("p.faint.xs", "Tick each line as you find it on the statement. Ticks are saved in this browser."));
    return card;
  }

  /* ================================================================
     INVOICES
     ================================================================ */
  const TERMS = [[0, "Due on receipt"], [15, "Net 15"], [30, "Net 30"], [45, "Net 45"], [60, "Net 60"]];
  const STATUS = { draft: ["Draft", ""], open: ["Open", "rule"], partial: ["Partly paid", "ai"], overdue: ["Overdue", "err"], paid: ["Paid", "ok"], void: ["Void", ""] };
  function invStatus(i) {
    if (i.status === "draft" || i.status === "void") return i.status;
    const open = L().invoiceOpen(i), paid = L().invoicePaid(i);
    if (open <= 0) return "paid";
    if (i.dueDate < today()) return "overdue";
    return paid > 0 ? "partial" : "open";
  }
  function statusChip(i) {
    const s = invStatus(i);
    const [label, kind] = STATUS[s];
    const partOverdue = s === "overdue" && L().invoicePaid(i) > 0;
    return UI().chip(partOverdue ? "Overdue · partly paid" : label, { kind });
  }
  const incomeLedgers = () => S().ledgers().filter((l) => l.type === "income" && !l.archived && l.subtype !== "uncategorized");
  const invIncomeLedger = (i) => { const by = new Map(); for (const l of i.lines) by.set(l.ledgerId, (by.get(l.ledgerId) || 0) + Math.round(l.qty * l.rate)); return [...by.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] || "l_40000"; };
  const appliedEntryIds = () => new Set(S().invoices().flatMap((i) => (i.payments || []).map((p) => p.entryId)));
  function eligibleDeposits(i) {
    const used = appliedEntryIds();
    const incId = invIncomeLedger(i);
    return S().entries().filter((e) => {
      if (!e.accountId || e.amount <= 0 || e.pending || e.transferId || used.has(e.id) || S().isLocked(e.date) || e.date < i.issueDate) return false;
      const a = S().account(e.accountId);
      if (!a || isOwed(a)) return false;
      const c = S().categoryOf(e);
      return S().isUncategorized(e) || (!c.split && (c.ledger?.code === "40000" || c.ledger?.id === incId));
    });
  }
  function rankDeposits(i) {
    const open = L().invoiceOpen(i);
    const cu = S().customers().find((c) => c.id === i.customerId);
    const wordsOf = (n) => S().norm(n || "").split(" ").filter((w) => w.length > 2 && !["INC", "LLC", "THE", "CO"].includes(w));
    const words = wordsOf(cu?.name);
    const others = S().customers().filter((c) => c.id !== i.customerId).map((c) => ({ c, w: wordsOf(c.name) }));
    return eligibleDeposits(i).map((e) => {
      const text = S().norm(`${e.payee} ${e.desc}`);
      const nameHit = words.length && words.some((w) => text.includes(w));
      const numHit = text.includes(String(i.number));
      const other = !nameHit && others.find((o) => o.w.length && o.w.some((w) => text.includes(w)));
      const off = Math.abs(e.amount - open) / Math.max(1, open);
      const reasons = [];
      if (e.amount === open) reasons.push("Amount matches to the cent"); else if (off <= 0.1) reasons.push(`Within ${Math.max(1, Math.round(off * 100))}% of the open amount`); else if (e.amount < open) reasons.push("Smaller than the open amount — a partial payment");
      if (nameHit) reasons.push(`From ${e.payee}`);
      if (other) reasons.push(`Looks like it's from ${other.c.name}, a different customer`);
      if (numHit) reasons.push(`Mentions #${i.number}`);
      const days = U.daysBetween(i.issueDate, e.date);
      reasons.push(`${days} day${days === 1 ? "" : "s"} after the invoice date`);
      const score = (1 - Math.min(1, off)) * 60 + (nameHit ? 25 : 0) + (numHit ? 20 : 0) - (other ? 40 : 0) - Math.min(15, Math.abs(U.daysBetween(i.dueDate, e.date)) / 4);
      return { entry: e, off, score, reasons, near: off <= 0.1 && !other };
    }).sort((x, y) => y.score - x.score);
  }
  function timeline(i) {
    if (i.history?.length) return i.history;
    const ev = [{ at: i.issueDate, what: "Created" }];
    if (i.status !== "draft") ev.push({ at: i.issueDate, what: "Marked as sent" });
    for (const p of i.payments || []) ev.push({ at: p.date, what: `Payment of ${money(p.amount)} applied` });
    if (invStatus(i) === "paid") ev.push({ at: (i.payments || []).map((p) => p.date).sort().pop() || i.dueDate, what: "Paid in full" });
    if (i.status === "void") ev.push({ at: i.voidedAt || i.issueDate, what: `Voided${i.voidReason ? `: ${i.voidReason}` : ""}` });
    return ev;
  }
  const hist = (x, what) => { if (!x.history) x.history = timeline(x).map((e) => ({ ...e })); x.history.push({ at: today(), what }); };
  function recomputeStatus(x) {
    if (x.status === "void" || x.status === "draft") return;
    const open = L().invoiceOpen(x);
    x.status = open <= 0 ? "paid" : (x.payments || []).length ? "partial" : x.dueDate < today() ? "overdue" : "sent";
  }

  function renderInvoices(view, params) {
    if (params.new) { delete params.new; if (!ro()) setTimeout(() => invoiceForm(), 0); }
    if (params.open) { const id = params.open; delete params.open; const x = S().invoices().find((y) => y.id === id || String(y.number) === String(id)); if (x) setTimeout(() => invoiceSheet(x.id), 0); }
    const all = S().invoices();
    view.append(pageHead("Invoices", "What customers owe you, and the deposits that paid them.", [ro() ? null : UI().btn("New invoice", { kind: "primary", icon: "plus", onClick: () => invoiceForm() })]));
    const page = h("div.page.enter");
    view.append(page);
    if (ro()) page.append(roNote("This is the Mercury mirror. Invoices are shown read-only."));
    // A/R summary
    const aging = L().arAging(today());
    const bk = Object.entries(aging).map(([k, list]) => ({ k, sum: U.sum(list, (x) => x.open), n: list.length }));
    const openTotal = U.sum(bk, (b) => b.sum);
    const overdueTotal = U.sum(bk.filter((b) => b.k !== "current"), (b) => b.sum);
    const COLORS = { current: "var(--m-teal)", "1-30": "var(--m-orange)", "31-60": "var(--m-tan)", "61-90": "var(--m-hot-pink)", "90+": "var(--err)" };
    const bar = h("div.acct-aging", { role: "img", "aria-label": `Aging: ${bk.map((b) => `${b.k} ${money(b.sum)}`).join(", ")}` });
    bk.forEach((b, k) => { if (b.sum > 0) bar.append(h("i", { style: `--w:${(b.sum / Math.max(1, openTotal)) * 100}%;--c:${COLORS[b.k]};--k:${k}`, title: `${b.k === "current" ? "Not due yet" : `${b.k} days overdue`}: ${money(b.sum)}` })); });
    if (!openTotal) bar.append(h("i.is-empty", { style: "--w:100%" }));
    const legend = h("div.acct-aging-legend", bk.map((b) => h("span", h("i", { style: `--c:${COLORS[b.k]}` }), h("span.muted", b.k === "current" ? "Not due" : `${b.k} days`), h("b.num", money(b.sum, { dp: 0 })))));
    // Deposits waiting
    const openInv = all.filter((i) => ["open", "partial", "overdue"].includes(invStatus(i)));
    const pairs = openInv.flatMap((i) => rankDeposits(i).filter((r) => r.near).map((r) => ({ inv: i, best: r }))).sort((x, y) => y.best.score - x.best.score);
    const usedE = new Set(), usedI = new Set(), matches = [];
    for (const p of pairs) if (!usedE.has(p.best.entry.id) && !usedI.has(p.inv.id)) { usedE.add(p.best.entry.id); usedI.add(p.inv.id); matches.push(p); }
    page.append(h("section.data.card.acct-ar", { style: `--i:${1}` },
      h("div.acct-ar-stats", stat("Open", money(openTotal), ""), stat("Overdue", money(overdueTotal), overdueTotal ? "neg" : ""), stat("Invoices open", String(openInv.length), "")),
      h("div.acct-ar-bar", h("div.card-title", "Aging"), bar, legend),
      matches.length && !ro() ? h("div.acct-ar-match", h("span.ai-spark", { html: icon("sparkle") }), h("span", `${matches.length === 1 ? "A deposit looks like" : `${matches.length} deposits look like`} payment for ${matches.map((m) => `#${m.inv.number}`).join(", ")}.`),
        UI().btn("Match it", { sm: true, kind: "ai", onClick: () => paymentSheet(matches[0].inv.id) })) : null));

    // Controls
    const counts = { open: 0, overdue: 0, paid: 0, draft: 0, void: 0, all: all.length };
    for (const i of all) { const s = invStatus(i); if (["open", "partial", "overdue"].includes(s)) counts.open++; if (s === "overdue") counts.overdue++; if (s === "paid") counts.paid++; if (s === "draft") counts.draft++; if (s === "void") counts.void++; }
    const listCard = h("section.data.card.acct-inv", { style: `--i:${2}` });
    const tabs = UI().tabs([{ id: "open", label: "Open", badge: counts.open }, { id: "overdue", label: "Overdue", badge: counts.overdue || "" }, { id: "paid", label: "Paid", badge: counts.paid }, { id: "draft", label: "Draft", badge: counts.draft || "" }, { id: "void", label: "Void", badge: counts.void || "" }, { id: "all", label: "All", badge: counts.all }, { id: "customers", label: "Customers", badge: S().customers().length }], inv.tab, (t) => { inv.tab = t; drawList(); });
    const custSel = UI().select([{ value: "", label: "All customers" }, ...S().customers().map((c) => ({ value: c.id, label: c.name }))], inv.customerId, { "aria-label": "Customer" });
    custSel.addEventListener("change", () => { inv.customerId = custSel.value; drawList(); });
    const search = UI().input({ type: "search", placeholder: "Search number, customer or line", value: inv.q, "aria-label": "Search invoices" });
    search.addEventListener("input", () => { inv.q = search.value; drawList(); });
    const ctrl = h("div.acct-inv-ctrl", custSel, search);
    const body = h("div");
    listCard.append(tabs, ctrl, body);
    page.append(listCard);
    function drawList() {
      body.innerHTML = "";
      ctrl.hidden = inv.tab === "customers";
      if (inv.tab === "customers") { body.append(customersTable()); return; }
      const q = inv.q.trim().toLowerCase();
      const list = all.filter((i) => {
        const s = invStatus(i);
        if (inv.tab === "open" && !["open", "partial", "overdue"].includes(s)) return false;
        if (inv.tab !== "open" && inv.tab !== "all" && s !== inv.tab) return false;
        if (inv.customerId && i.customerId !== inv.customerId) return false;
        if (q && !`#${i.number} ${i.number} ${customerName(i.customerId)} ${i.memo || ""} ${i.lines.map((l) => l.desc).join(" ")}`.toLowerCase().includes(q)) return false;
        return true;
      }).sort((x, y) => y.issueDate.localeCompare(x.issueDate) || y.number - x.number);
      if (!all.length) { body.append(UI().empty({ title: "No invoices yet", text: "Bill a customer and track what they owe. Payments match to deposits in your bank accounts.", action: ro() ? null : UI().btn("New invoice", { kind: "primary", icon: "plus", onClick: () => invoiceForm() }) })); return; }
      if (!list.length) { body.append(UI().empty({ title: "No invoices here", text: q || inv.customerId ? "Nothing matches your search or customer filter." : inv.tab === "open" ? "Everything you've billed is paid. New invoices you send show up here." : "Invoices with this status show up here.", orb: false, action: ro() ? null : UI().btn("New invoice", { icon: "plus", onClick: () => invoiceForm() }) })); return; }
      const t = h("table.t.acct-inv-t");
      t.innerHTML = '<thead><tr><th>Number</th><th>Customer</th><th>Issued</th><th>Due</th><th>Status</th><th class="num">Total</th><th class="num">Open</th></tr></thead>';
      const tb = h("tbody");
      for (const i of list) {
        const s = invStatus(i);
        const over = s === "overdue" ? U.daysBetween(i.dueDate, today()) : 0;
        const tr = h("tr.clickable", { tabindex: 0, onclick: () => invoiceSheet(i.id), onkeydown: (e) => { if (e.key === "Enter") invoiceSheet(i.id); } },
          h("td.num", h("b", `#${i.number}`)), h("td", customerName(i.customerId)), h("td.acct-date", fmtDate(i.issueDate)),
          h("td.acct-date", fmtDate(i.dueDate), over ? h("small.neg", ` · ${over} days late`) : null), h("td", statusChip(i)),
          h("td.num", money(L().invoiceTotal(i))), h("td.num", { class: L().invoiceOpen(i) > 0 && s !== "void" && s !== "draft" ? "" : "faint" }, s === "void" ? "—" : money(Math.max(0, L().invoiceOpen(i)))));
        tb.append(tr);
      }
      t.append(tb);
      body.append(h("div.table-wrap", t), h("p.faint.xs", "Open a row with Enter. Payments come from deposits in your bank accounts."));
    }
    drawList();
  }
  function customersTable() {
    const wrap = h("div.stack");
    const cs = S().customers();
    wrap.append(h("div.row", h("span.muted.small", "Totals cover sent and paid invoices. Drafts and voids aren't counted."), h("span.spacer"), ro() ? null : UI().btn("Add a customer", { sm: true, icon: "plus", onClick: () => customerDialog() })));
    if (!cs.length) { wrap.append(UI().empty({ title: "No customers yet", text: "Add a customer, then send them an invoice.", orb: false })); return wrap; }
    const rows = cs.map((c) => {
      const list = S().invoices().filter((i) => i.customerId === c.id && i.status !== "draft" && i.status !== "void");
      const billed = U.sum(list, (i) => L().invoiceTotal(i));
      const open = U.sum(list, (i) => Math.max(0, L().invoiceOpen(i)));
      const paidDays = list.filter((i) => (i.payments || []).length && L().invoiceOpen(i) <= 0).map((i) => U.daysBetween(i.issueDate, i.payments.map((p) => p.date).sort().pop()));
      const avg = paidDays.length ? Math.round(U.sum(paidDays) / paidDays.length) : null;
      return { c, n: list.length, billed, open, avg, last: list.map((i) => i.issueDate).sort().pop() };
    }).sort((x, y) => y.open - x.open || y.billed - x.billed);
    const t = h("table.t");
    t.innerHTML = '<thead><tr><th>Customer</th><th class="num">Invoices</th><th class="num">Billed</th><th class="num">Open</th><th class="num">Avg. days to pay</th><th>Last invoice</th></tr></thead>';
    const tb = h("tbody");
    for (const r of rows) tb.append(h("tr.clickable", { tabindex: 0, title: `Show ${r.c.name}'s invoices`, onclick: () => { inv.customerId = r.c.id; inv.tab = "all"; MB.app.refresh(); }, onkeydown: (e) => { if (e.key === "Enter") { inv.customerId = r.c.id; inv.tab = "all"; MB.app.refresh(); } } },
      h("td", h("div.row", UI().monoAvatar(r.c.name), h("div", h("b", r.c.name), h("small.faint", { style: { display: "block" } }, [r.c.email, TERMS.find(([d]) => d === r.c.terms)?.[1] || (r.c.terms ? `Net ${r.c.terms}` : "")].filter(Boolean).join(" · "))))),
      h("td.num", String(r.n)), h("td.num", money(r.billed)), h("td.num", { class: r.open ? "" : "faint" }, money(r.open)), h("td.num", r.avg == null ? "—" : `${r.avg} days`), h("td.acct-date", r.last ? fmtDate(r.last) : "—")));
    t.append(tb);
    wrap.append(h("div.table-wrap", t));
    return wrap;
  }
  function customerDialog(onAdded) {
    const name = fbox("Customer name", UI().input({ autofocus: true, maxlength: 120 }));
    const email = fbox("Billing email", UI().input({ type: "email", placeholder: "ap@customer.example" }), { hint: "Optional. Used on the invoice; nothing is emailed from here." });
    const terms = UI().select(TERMS.map(([d, l]) => ({ value: String(d), label: l })), "30", { "aria-label": "Payment terms" });
    const d = UI().dialog({ title: "Add a customer", body: h("div.stack", name.el, email.el, UI().field("Payment terms", terms)),
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn("Add customer", { kind: "primary", onClick: () => {
        const n = name.control.value.trim(), em = email.control.value.trim();
        let ok = name.error(!n ? "Enter the customer's name." : S().customers().some((c) => c.name.toLowerCase() === n.toLowerCase()) ? "You already have a customer with that name." : "");
        ok = email.error(em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em) ? "That email doesn't look right." : "") && ok;
        if (!ok) return;
        const id = U.uid("cu");
        S().act(`Added customer ${n}`, (data) => { data.customers.push({ id, name: n, email: em, terms: Number(terms.value) }); }, `Added customer ${n}`);
        api.close();
        onAdded?.(id);
      } })) });
    d.el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); $q(".btn.primary", d.el)?.click(); } });
  }
  const $q = (s, el) => el.querySelector(s);
  /** Core trapFocus lands on the sheet's close button; move focus to the first field. */
  const focusFirst = (sh, el) => setTimeout(() => { if (sh.el.isConnected && el) el.focus(); }, 60);
  /** Core sheet/dialog fill() can't take arrays; hand it a fragment. */
  function frag(...kids) { const f = document.createDocumentFragment(); kids.flat().filter(Boolean).forEach((k) => f.append(k)); return f; }

  function invoiceSheet(id) {
    const draw = () => {
      const i = S().invoices().find((x) => x.id === id);
      if (!i) return h("p.muted", "This invoice no longer exists.");
      const s = invStatus(i);
      const cu = S().customers().find((c) => c.id === i.customerId);
      const wrap = h("div.stack");
      wrap.append(h("div.row.wrap", statusChip(i), s === "overdue" ? h("span.neg.small", `${U.daysBetween(i.dueDate, today())} days past due`) : null, i.status === "void" && i.voidReason ? h("span.muted.small", `Reason: ${i.voidReason}`) : null));
      const dl = h("dl.kv");
      const kv = (k, v) => dl.append(h("dt", k), h("dd", v));
      kv("Customer", cu ? `${cu.name}${cu.email ? ` · ${cu.email}` : ""}` : "Unknown customer");
      kv("Issued", fmtDate(i.issueDate, { year: true }));
      const days = U.daysBetween(i.issueDate, i.dueDate);
      kv("Due", `${fmtDate(i.dueDate, { year: true })} · ${TERMS.find(([d]) => d === days)?.[1] || `Net ${days}`}`);
      if (i.memo) kv("Memo", i.memo);
      wrap.append(dl);
      const t = h("table.t.acct-lines");
      t.innerHTML = '<thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Rate</th><th>Category</th><th class="num">Amount</th></tr></thead>';
      const tb = h("tbody");
      for (const l of i.lines) { const led = S().ledger(l.ledgerId); tb.append(h("tr", h("td", l.desc), h("td.num", String(l.qty)), h("td.num", money(l.rate)), h("td", UI().chip(led?.name || "—", { color: S().ledgerColor(led) })), h("td.num", money(Math.round(l.qty * l.rate))))); }
      tb.append(h("tr.total", h("td", { colspan: 4 }, "Total"), h("td.num", money(L().invoiceTotal(i)))));
      if (L().invoicePaid(i)) tb.append(h("tr", h("td.muted", { colspan: 4 }, "Paid"), h("td.num.pos", money(-L().invoicePaid(i)))), h("tr.total", h("td", { colspan: 4 }, "Open"), h("td.num", money(Math.max(0, L().invoiceOpen(i))))));
      t.append(tb);
      wrap.append(h("div.table-wrap", t));
      // Payments
      wrap.append(h("h3.acct-sub", "Payments applied"));
      if (!(i.payments || []).length) wrap.append(h("p.muted.small", s === "draft" ? "Mark the invoice as sent, then record payments as deposits arrive." : s === "void" ? "Void invoices don't take payments." : "No payments yet."));
      else for (const p of i.payments) {
        const e = S().entry(p.entryId);
        wrap.append(h("div.list-row", h("div.grow", h("b", `${money(p.amount)} on ${fmtDate(p.date, { year: true })}`), h("small", e ? `${e.payee} deposit · ${S().account(e.accountId)?.name || ""}` : "Deposit no longer in the books")),
          e ? UI().btn("Open deposit", { sm: true, kind: "ghost", icon: "eye", onClick: () => { sh.close(); go("transactions", { open: e.id }); } }) : null,
          ro() || (e && S().isLocked(e.date)) ? null : UI().btn("Unapply", { sm: true, kind: "ghost", onClick: () => S().act(`Unapplied a payment from invoice #${i.number}`, (data) => { const x = data.invoices.find((y) => y.id === id); x.payments = x.payments.filter((y) => y.entryId !== p.entryId); hist(x, `Payment of ${money(p.amount)} unapplied`); recomputeStatus(x); }, `Unapplied ${money(p.amount)} from #${i.number}`) })));
      }
      wrap.append(h("h3.acct-sub", "Timeline"));
      const tl = h("ol.acct-timeline");
      for (const ev of timeline(i)) tl.append(h("li", h("b", ev.what), h("small.faint", fmtDate(ev.at.slice(0, 10), { year: true }))));
      wrap.append(tl);
      return wrap;
    };
    const foot = () => {
      const i = S().invoices().find((x) => x.id === id);
      if (!i || ro()) return h("span.faint.small", ro() ? "Read-only in the Mercury mirror." : "");
      const s = invStatus(i);
      const out = [];
      if (s === "draft") out.push(UI().btn("Delete draft", { kind: "ghost", icon: "trash", onClick: () => { sh.close(); S().act(`Deleted draft invoice #${i.number}`, (data) => { data.invoices = data.invoices.filter((y) => y.id !== id); }, `Deleted draft #${i.number}`); } }),
        UI().btn("Edit", { icon: "edit", onClick: () => { sh.close(); invoiceForm(id); } }),
        UI().btn("Mark as sent", { kind: "primary", icon: "send", onClick: () => S().act(`Marked invoice #${i.number} as sent`, (data) => { const x = data.invoices.find((y) => y.id === id); x.status = x.dueDate < today() ? "overdue" : "sent"; hist(x, "Marked as sent"); }, `Marked #${i.number} as sent. Copy the link to share it.`) }));
      if (["open", "partial", "overdue", "paid"].includes(s)) out.push(UI().btn("Copy invoice link", { kind: "ghost", icon: "link", onClick: () => copyLink(i) }));
      if (["open", "partial", "overdue"].includes(s)) {
        if (!(i.payments || []).length) out.push(UI().btn("Edit", { kind: "ghost", icon: "edit", onClick: () => { sh.close(); invoiceForm(id); } }));
        out.push(UI().btn("Void", { kind: "ghost", onClick: () => voidInvoice(id) }), UI().btn("Record a payment", { kind: "primary", icon: "plus", onClick: () => paymentSheet(id) }));
      }
      return out.length ? frag(out) : h("span.faint.small", s === "void" ? "Void invoices can't change." : "");
    };
    const i0 = S().invoices().find((x) => x.id === id);
    const sh = UI().sheet({ title: `Invoice #${i0.number}`, sub: esc(customerName(i0.customerId)), wide: true, body: draw, foot, onClose: () => off() });
    const off = liveSheet(() => { if (!S().invoices().some((x) => x.id === id)) { sh.close(); return; } sh.setBody(draw); sh.setFoot(foot); });
  }
  function copyLink(i) {
    const url = `https://pay.fernhill.example/invoice/${i.number}`;
    const done = () => UI().toast(`Copied the link to invoice #${i.number}`);
    try { navigator.clipboard.writeText(url).then(done, () => UI().toast(`Copy this link: ${url}`, { ttl: 9000 })); } catch { UI().toast(`Copy this link: ${url}`, { ttl: 9000 }); }
  }
  function voidInvoice(id) {
    const i = S().invoices().find((x) => x.id === id);
    if ((i.payments || []).length) { UI().toast("Unapply the payments on this invoice before voiding it.", { kind: "err" }); return; }
    const reason = fbox("Reason (kept with the invoice)", UI().input({ placeholder: "e.g. Billed twice by mistake", autofocus: true, maxlength: 200 }));
    const doVoid = (api) => {
      const r = reason.control.value.trim();
      if (!reason.error(!r ? "Add a reason. It's kept for your records and your accountant." : "")) return;
      api.close();
      S().act(`Voided invoice #${i.number}`, (data) => { const x = data.invoices.find((y) => y.id === id); x.status = "void"; x.voidReason = r; x.voidedAt = today(); hist(x, `Voided: ${r}`); }, `Voided #${i.number}`);
    };
    const d = UI().dialog({ title: `Void invoice #${i.number}?`,
      body: h("div.stack", h("p.muted", `${customerName(i.customerId)} will no longer owe ${money(L().invoiceTotal(i))}. The invoice stays in your records, marked void.`), reason.el),
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn("Void invoice", { kind: "danger", onClick: () => doVoid(api) })) });
    reason.control.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doVoid(d); } });
  }

  function invoiceForm(id) {
    if (ro()) return;
    const ex = id ? S().invoices().find((x) => x.id === id) : null;
    const st = { customerId: ex?.customerId || "", issue: ex?.issueDate || today(), terms: ex ? U.daysBetween(ex.issueDate, ex.dueDate) : 30, memo: ex?.memo || "",
      lines: ex ? ex.lines.map((l) => ({ ...l })) : [{ desc: "", qty: 1, rate: 0, ledgerId: "l_40000" }] };
    const custSel = h("select.select", { "aria-label": "Customer" });
    const fillCust = () => { custSel.innerHTML = ""; custSel.append(h("option", { value: "" }, "Pick a customer")); S().customers().forEach((c) => custSel.append(h("option", { value: c.id, selected: c.id === st.customerId }, c.name))); };
    fillCust();
    const cust = fbox("Customer", custSel);
    const addCust = h("button.link.small", { type: "button", onclick: () => customerDialog((cid) => { st.customerId = cid; const c = S().customers().find((x) => x.id === cid); if (c) st.terms = c.terms ?? st.terms; fillCust(); termsSel.value = String(st.terms); updDue(); cust.error(""); }) }, "Add a customer");
    { const lab = cust.el.querySelector("label"); const row = h("div.acct-labelrow"); lab.replaceWith(row); row.append(lab, addCust); }
    custSel.addEventListener("change", () => { st.customerId = custSel.value; const c = S().customers().find((x) => x.id === st.customerId); if (c && !ex) { st.terms = c.terms ?? 30; termsSel.value = String(st.terms); updDue(); } cust.error(""); });
    const issue = fbox("Invoice date", UI().input({ type: "date", value: st.issue }));
    issue.control.addEventListener("change", () => { st.issue = issue.control.value; updDue(); });
    const termOpts = TERMS.map(([d, l]) => ({ value: String(d), label: l }));
    if (!TERMS.some(([d]) => d === st.terms)) termOpts.push({ value: String(st.terms), label: `Net ${st.terms}` });
    const termsSel = UI().select(termOpts, String(st.terms), { "aria-label": "Terms" });
    termsSel.addEventListener("change", () => { st.terms = Number(termsSel.value); updDue(); });
    const dueOut = h("output.acct-due", "");
    const updDue = () => { dueOut.textContent = st.issue ? `Due ${fmtDate(U.addDays(st.issue, st.terms), { year: true })}` : ""; };
    updDue();
    const linesBox = h("div.acct-linesed");
    const linesErr = h("span.error", { role: "alert" }); linesErr.hidden = true;
    const totalOut = h("b.num");
    const incomes = incomeLedgers();
    const drawLines = () => {
      linesBox.innerHTML = "";
      linesBox.append(h("div.acct-line.acct-line-head", h("span", "Description"), h("span.right", "Qty"), h("span.right", "Rate"), h("span", "Income category"), h("span.right", "Amount"), h("span")));
      st.lines.forEach((l, k) => {
        const amt = h("span.num.right.acct-line-amt", money(Math.round(l.qty * l.rate)));
        const desc = UI().input({ value: l.desc, placeholder: "What you did", "aria-label": `Line ${k + 1} description` });
        desc.addEventListener("input", () => { l.desc = desc.value; });
        const qty = UI().input({ value: String(l.qty), inputmode: "decimal", class: "num", "aria-label": `Line ${k + 1} quantity` });
        qty.addEventListener("input", () => { const n = Number(qty.value); l.qty = Number.isFinite(n) ? n : 0; amt.textContent = money(Math.round(l.qty * l.rate)); total(); });
        const rate = moneyInput({ value: l.rate ? centsToInput(l.rate) : "", "aria-label": `Line ${k + 1} rate` });
        rate.addEventListener("input", () => { const c = readMoney(rate.value); l.rate = c && !Number.isNaN(c) ? c : 0; amt.textContent = money(Math.round(l.qty * l.rate)); total(); });
        const led = UI().select(incomes.map((x) => ({ value: x.id, label: x.name })), l.ledgerId, { "aria-label": `Line ${k + 1} income category` });
        led.addEventListener("change", () => { l.ledgerId = led.value; });
        const rm = icoBtn("x", `Remove line ${k + 1}`, () => { st.lines.splice(k, 1); if (!st.lines.length) st.lines.push({ desc: "", qty: 1, rate: 0, ledgerId: "l_40000" }); drawLines(); total(); });
        linesBox.append(h("div.acct-line", desc, qty, rate, led, amt, rm));
      });
      linesBox.append(h("div.row", UI().btn("Add a line", { sm: true, kind: "ghost", icon: "plus", onClick: () => { st.lines.push({ desc: "", qty: 1, rate: 0, ledgerId: st.lines.at(-1)?.ledgerId || "l_40000" }); drawLines(); linesBox.querySelectorAll(".acct-line:not(.acct-line-head) input")[(st.lines.length - 1) * 3]?.focus(); } }), h("span.spacer"), h("span.muted", "Total "), totalOut));
    };
    const total = () => { totalOut.textContent = money(U.sum(st.lines, (l) => Math.round(l.qty * l.rate))); };
    drawLines(); total();
    const memo = h("textarea.textarea", { placeholder: "Optional note shown on the invoice", "aria-label": "Memo" }, st.memo);
    const body = h("div.stack",
      h("div.form-grid", cust.el, issue.el, UI().field("Terms", termsSel), h("div.field", h("span.label", "Due date"), dueOut)),
      h("div.field", h("span.label", "Lines"), linesBox, linesErr),
      UI().field("Memo", memo, { hint: "Sending email is out of scope here: mark it as sent, then copy the invoice link." }));
    const save = (send) => {
      st.memo = memo.value.trim();
      let ok = cust.error(!st.customerId || !S().customers().some((c) => c.id === st.customerId) ? "Pick a customer, or add one." : "");
      ok = issue.error(!st.issue ? "Pick the invoice date." : "") && ok;
      const bad = st.lines.findIndex((l) => !l.desc.trim() || !(l.qty > 0) || !(l.rate > 0));
      linesErr.hidden = bad < 0; linesErr.textContent = bad < 0 ? "" : `Line ${bad + 1} needs a description, a quantity above 0 and a rate.`;
      if (!ok || bad >= 0) return;
      const lines = st.lines.map((l) => ({ desc: l.desc.trim(), qty: l.qty, rate: l.rate, ledgerId: l.ledgerId }));
      const due = U.addDays(st.issue, st.terms);
      let num = ex?.number;
      S().act(ex ? `Edited invoice #${ex.number}` : "Created an invoice", (data) => {
        if (ex) {
          const x = data.invoices.find((y) => y.id === ex.id);
          Object.assign(x, { customerId: st.customerId, issueDate: st.issue, dueDate: due, lines, memo: st.memo });
          hist(x, "Edited");
          if (send && x.status === "draft") { x.status = "sent"; hist(x, "Marked as sent"); }
          recomputeStatus(x);
        } else {
          num = Math.max(data.nextInv || 1001, ...data.invoices.map((y) => y.number + 1));
          data.nextInv = num + 1;
          const x = { id: U.uid("inv"), number: num, customerId: st.customerId, issueDate: st.issue, dueDate: due, status: send ? (due < today() ? "overdue" : "sent") : "draft", lines, payments: [], memo: st.memo, history: [{ at: today(), what: "Created" }] };
          if (send) x.history.push({ at: today(), what: "Marked as sent" });
          data.invoices.push(x);
        }
      }, ex ? `Saved invoice #${ex.number}` : `Created invoice #${num || ""}${send ? " and marked it sent" : " as a draft"}`);
      sh.close();
    };
    const sh = UI().sheet({ title: ex ? `Edit invoice #${ex.number}` : "New invoice", sub: "Lines are quantity × rate. Each line posts to an income category when it's paid.", wide: true, body,
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), (!ex || ex.status === "draft") ? UI().btn(ex ? "Save draft" : "Save as draft", { onClick: () => save(false) }) : null,
        UI().btn(ex && ex.status !== "draft" ? "Save changes" : "Save and mark as sent", { kind: "primary", onClick: () => save(true) })) });
    focusFirst(sh, st.customerId ? linesBox.querySelector("input") : custSel);
  }

  function paymentSheet(id) {
    const i = S().invoices().find((x) => x.id === id);
    if (!i || ro()) return;
    const open = L().invoiceOpen(i);
    const ranked = rankDeposits(i);
    const near = ranked.filter((r) => r.near), rest = ranked.filter((r) => !r.near);
    let pick = near[0]?.entry.id || null, showAll = !near.length;
    const amtIn = fbox("Amount to apply", moneyInput({ value: centsToInput(pick ? Math.min(S().entry(pick).amount, open) : open) }), { hint: "Apply less than the open amount for a partial payment." });
    const ledName = S().ledger(invIncomeLedger(i))?.name || "Client Revenue";
    const listBox = h("div.radio-cards");
    const drawList = () => {
      listBox.innerHTML = "";
      const show = showAll ? [...near, ...rest] : near;
      if (!show.length) { listBox.append(UI().empty({ title: `No unmatched deposits since ${fmtDate(i.issueDate)}`, text: "Import or sync the bank account the payment landed in, then come back.", orb: false, action: UI().btn("Import a statement", { icon: "upload", onClick: () => { sh.close(); go("import", { kind: "bank" }); } }) })); return; }
      show.forEach((r, k) => {
        const e = r.entry;
        const inp = h("input", { type: "radio", name: "acct-dep", value: e.id });
        inp.checked = e.id === pick;
        inp.addEventListener("change", () => { pick = e.id; amtIn.control.value = centsToInput(Math.min(e.amount, open)); amtIn.error(""); });
        listBox.append(h("label.radio-card.acct-dep", inp, h("div.grow",
          h("div.row.wrap", h("b", `${e.payee} · ${money(e.amount)}`), k === 0 && r.near ? UI().chip("Best match", { kind: "ok" }) : null, S().isUncategorized(e) ? UI().chip("Uncategorized", { color: "var(--warn)" }) : null),
          h("small", `${fmtDate(e.date, { year: true })} · ${S().account(e.accountId)?.name || ""} · ${e.desc}`),
          h("small.faint", { style: { display: "block" } }, r.reasons.join(" · ")))));
      });
    };
    drawList();
    const toggle = rest.length ? h("button.link.small", { type: "button", onclick: () => { showAll = !showAll; toggle.textContent = showAll ? "Show only close matches" : `Show all ${ranked.length} deposits since ${fmtDate(i.issueDate)}`; drawList(); } }, showAll ? "Show only close matches" : `Show all ${ranked.length} deposits since ${fmtDate(i.issueDate)}`) : null;
    const body = h("div.stack",
      h("div.acct-pay-sum", stat("Invoice", `#${i.number}`), stat("Customer", customerName(i.customerId)), stat("Open", money(open))),
      h("div.field", h("span.label", near.length ? "Suggested deposits (within 10% of the open amount, after the invoice date)" : "Deposits since the invoice date"), listBox, toggle),
      amtIn.el,
      UI().callout("info", "What applying does", `The deposit is categorized to <b>${esc(ledName)}</b>, marked matched to #${i.number}, and the invoice becomes ${open > 0 ? "partly paid or paid" : "paid"}.`));
    const apply = () => {
      if (!pick) { UI().toast("Pick the deposit that paid this invoice.", { kind: "err" }); return; }
      const e = S().entry(pick);
      const c = readMoney(amtIn.control.value);
      if (!amtIn.error(c == null || Number.isNaN(c) || c <= 0 ? "Enter the amount this deposit paid." : c > e.amount ? `This deposit is only ${money(e.amount)}.` : c > open ? `Only ${money(open)} is open on this invoice.` : "")) return;
      const cu = customerName(i.customerId);
      S().act(`Applied a payment to invoice #${i.number}`, (data) => {
        const x = data.invoices.find((y) => y.id === id);
        if (data.invoices.some((y) => (y.payments || []).some((p) => p.entryId === pick))) S().fail("ALREADY_APPLIED", "That deposit is already applied to an invoice.");
        S().setCategory(pick, invIncomeLedger(x), { method: "matched", why: { text: `Matched to invoice #${x.number} (${cu}).` } })(data);
        (x.payments ||= []).push({ entryId: pick, amount: c, date: e.date });
        hist(x, `Payment of ${money(c)} applied from the ${fmtDate(e.date)} deposit`);
        recomputeStatus(x);
        if (x.status === "paid") hist(x, "Paid in full");
        for (const t of data.tasks || []) if (t.status === "open" && t.kind === "unmatchedDeposit" && (t.entryIds || []).includes(pick)) t.status = "resolved";
      }, `Applied ${money(c)} from ${e.payee} to #${i.number}`);
      sh.close();
    };
    const sh = UI().sheet({ title: `Record a payment on #${i.number}`, sub: "Payments come from deposits already in your books.", body,
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn("Apply payment", { kind: "primary", icon: "check", onClick: apply, disabled: !ranked.length })) });
    focusFirst(sh, listBox.querySelector("input:checked") || listBox.querySelector("input"));
  }

  /* ================================================================
     RULES
     ================================================================ */
  const DIR = { in: "Money in", out: "Money out" };
  const sortedRules = () => [...S().rules()].sort((a, b) => a.priority - b.priority);
  function rangeText(r) {
    if (r.min != null && r.max != null) return `${money(r.min, { dp: r.min % 100 ? 2 : 0 })} – ${money(r.max, { dp: r.max % 100 ? 2 : 0 })}`;
    if (r.min != null) return `Over ${money(r.min, { dp: r.min % 100 ? 2 : 0 })}`;
    if (r.max != null) return `Up to ${money(r.max, { dp: r.max % 100 ? 2 : 0 })}`;
    return "Any";
  }
  const matchedTerm = (r, e) => { const d = S().norm(`${e.desc} ${e.payee}`); return (r.contains || []).find((t) => S().norm(t) && d.includes(S().norm(t))) || r.contains?.[0] || ""; };
  /** Apply a rule to the given entries in place: category set, method rule, still unreviewed. */
  function applyRule(data, rule, ids) {
    for (const id of ids) {
      const e = data.entries.find((x) => x.id === id);
      if (!e) continue;
      S().setCategory(id, rule.ledgerId, { method: "rule", why: { text: `Rule: ${rule.name} (matched '${matchedTerm(rule, e)}')`, ruleId: rule.id } })(data);
      e.confidence = 1; e.reviewed = false;
    }
    rule.hits = (rule.hits || 0) + ids.length;
    if (ids.length) rule.lastApplied = today();
  }
  /** Vendor memory: payees with ≥3 consistent reviewed categorizations and no rule. */
  function suggestedRules() {
    const dismissed = new Set(S().d()?.ruleSuggestionsDismissed || []);
    const by = new Map();
    for (const e of S().entries()) {
      if (!e.accountId || !e.reviewed || !e.payee || e.method === "matched" || e.transferId || e.pending) continue;
      const c = S().categoryOf(e);
      if (c.split || !c.ledger || c.ledger.subtype === "uncategorized" || !["income", "expense"].includes(c.ledger.type)) continue;
      (by.get(e.payee) || by.set(e.payee, []).get(e.payee)).push({ e, l: c.ledger });
    }
    const out = [];
    for (const [payee, list] of by) {
      if (dismissed.has(payee) || list.length < 3) continue;
      const counts = new Map(); for (const x of list) counts.set(x.l.id, (counts.get(x.l.id) || 0) + 1);
      const [lid, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (n < 3 || n / list.length < 0.9) continue;
      const same = list.filter((x) => x.l.id === lid);
      const dir = same.every((x) => x.e.amount < 0) ? "out" : same.every((x) => x.e.amount > 0) ? "in" : null;
      const accts = new Set(same.map((x) => x.e.accountId));
      const rule = { name: payee, contains: [S().norm(payee)], direction: dir, accountId: accts.size === 1 ? [...accts][0] : null, min: null, max: null, ledgerId: lid, enabled: true };
      if (S().rules().some((r) => same.some((x) => S().ruleMatches({ ...r, enabled: true }, x.e)))) continue;
      out.push({ payee, rule, n, ledger: S().ledger(lid), preview: S().rulePreview(rule).length });
    }
    return out.sort((a, b) => b.n - a.n).slice(0, 6);
  }
  function createRule(data, draft) {
    const id = U.uid("r");
    const r = { id, name: draft.name, contains: draft.contains, direction: draft.direction || null, accountId: draft.accountId || null, min: draft.min ?? null, max: draft.max ?? null, ledgerId: draft.ledgerId,
      priority: Math.max(0, ...data.rules.map((x) => x.priority || 0)) + 1, enabled: true, hits: 0, lastApplied: null, createdFrom: draft.createdFrom || "manual", createdAt: today() };
    data.rules.push(r);
    return r;
  }

  function renderRules(view, params) {
    if (params.new && !ro()) { delete params.new; setTimeout(() => ruleSheet(), 0); }
    if (params.fromEntry && !ro()) { const id = params.fromEntry; delete params.fromEntry; setTimeout(() => ruleSheet(null, id), 0); }
    const rules = sortedRules();
    view.append(pageHead("Rules", "Rules categorize matching transactions when they arrive. Results still wait in your Inbox until you review them.", [ro() ? null : UI().btn("New rule", { kind: "primary", icon: "plus", onClick: () => ruleSheet() })]));
    const page = h("div.page.enter");
    view.append(page);
    if (ro()) page.append(roNote("This is the Mercury mirror. Rules are shown read-only."));
    // Suggestions
    if (!ro()) {
      const sugg = suggestedRules();
      if (sugg.length) {
        const box = h("section.data.card.acct-sugg", { style: `--i:${1}` }, h("div.card-head", h("span.ai-spark", { html: icon("sparkle") }), h("h3", "Suggested rules"), h("span.muted.small", "From vendor memory: payees you've categorized the same way at least 3 times")));
        const grid = h("div.acct-sugg-grid");
        for (const s of sugg) {
          grid.append(h("div.acct-sugg-item",
            h("div.grow", h("b", s.payee), h("div.row.wrap", h("span.muted.small", "→"), UI().chip(s.ledger.name, { color: S().ledgerColor(s.ledger) }), s.rule.direction ? h("small.faint", DIR[s.rule.direction]) : null),
              h("small.muted", `You've put ${s.n} ${s.payee} transactions in ${s.ledger.name}.${s.preview ? ` Matches ${s.preview} to review now.` : ""}`)),
            h("div.acct-sugg-acts",
              UI().btn("Create", { sm: true, kind: "primary", onClick: () => S().act(`Created rule ${s.payee}`, (data) => createRule(data, { ...s.rule, createdFrom: "suggestion" }), `Rule saved: ${s.payee}`) }),
              UI().btn("Edit first", { sm: true, kind: "ghost", onClick: () => ruleSheet(null, null, s.rule) }),
              icoBtn("x", `Dismiss the ${s.payee} suggestion`, () => S().act(`Dismissed the rule suggestion for ${s.payee}`, (data) => { (data.ruleSuggestionsDismissed ||= []).push(s.payee); }, `Dismissed ${s.payee}`)))));
        }
        box.append(grid);
        page.append(box);
      }
    }
    const card = h("section.data.card.acct-rules", { style: `--i:${2}` });
    page.append(card);
    if (!rules.length) {
      card.append(UI().empty({ title: "No rules yet", text: "Create a rule to categorize repeat vendors as soon as they arrive.", action: ro() ? null : UI().btn("New rule", { kind: "primary", icon: "plus", onClick: () => ruleSheet() }) }));
      return;
    }
    card.append(h("div.card-head", h("h3", `${rules.length} rule${rules.length === 1 ? "" : "s"}`), h("span.muted.small", "Rules run in priority order. The first match wins.")));
    const t = h("table.t.acct-rules-t");
    t.innerHTML = `<thead><tr><th class="acct-pri">#</th><th>Name</th><th>If description contains …</th><th>Direction</th><th>Account</th><th>Amount range</th><th>Then category</th><th class="num">Hits</th><th>Last applied</th><th>Enabled</th>${ro() ? "" : '<th><span class="sr-only">Actions</span></th>'}</tr></thead>`;
    const tb = h("tbody");
    let dragId = null;
    rules.forEach((r, k) => {
      const led = S().ledger(r.ledgerId);
      const sw = UI().toggle(r.enabled, (v) => S().act(`${v ? "Turned on" : "Turned off"} rule ${r.name}`, (data) => { data.rules.find((x) => x.id === r.id).enabled = v; }, `${r.name} is ${v ? "on" : "off"}`), `Rule ${r.name} enabled`);
      if (ro()) sw.disabled = true;
      const terms = h("div.acct-terms", (r.contains || []).flatMap((term, j) => [j ? h("span.faint.xs", "or") : null, h("code.acct-term", term)]));
      const tr = h(`tr.acct-rule-row${r.enabled ? "" : ".is-off"}${ro() ? "" : ".clickable"}`, { "data-id": r.id, draggable: ro() ? null : "true" },
        h("td.acct-pri", ro() ? h("span.num.faint", String(k + 1)) : h("span.acct-grip", { "aria-hidden": "true", title: "Drag to reorder", html: icon("more") }), ro() ? null : h("span.num.faint", String(k + 1))),
        h("td", h("b", r.name)), h("td", terms), h("td.muted", DIR[r.direction] || "Either"), h("td.muted", r.accountId ? S().account(r.accountId)?.name || "Removed account" : "Any account"),
        h("td.muted.num", rangeText(r)), h("td", UI().chip(led?.name || "Missing category", { color: S().ledgerColor(led) })), h("td.num", String(r.hits || 0)),
        h("td.muted.acct-date", r.lastApplied ? fmtDate(r.lastApplied) : "Never"), h("td.acct-sw", { onclick: (e) => e.stopPropagation() }, sw),
        ro() ? null : h("td.acct-row-acts", { onclick: (e) => e.stopPropagation() },
          icoBtn("chevDown", `Move ${r.name} up`, () => move(r.id, -1), { disabled: k === 0, class: "acct-up" }),
          icoBtn("chevDown", `Move ${r.name} down`, () => move(r.id, 1), { disabled: k === rules.length - 1 }),
          icoBtn("more", `More for ${r.name}`, (e) => UI().menu(e.currentTarget, [
            { label: "Edit rule", icon: "edit", onClick: () => ruleSheet(r.id) },
            { label: `Show matching transactions`, icon: "list", onClick: () => go("transactions", { ids: S().entries().filter((x) => x.accountId && S().ruleMatches({ ...r, enabled: true }, x)).map((x) => x.id), label: `Matches rule ${r.name}` }) },
            { divider: true },
            { label: "Delete rule", icon: "trash", danger: true, onClick: () => deleteRule(r.id) },
          ], { align: "end" }))));
      if (!ro()) {
        tr.addEventListener("click", () => ruleSheet(r.id));
        tr.addEventListener("dragstart", (e) => { dragId = r.id; tr.classList.add("is-dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.id); });
        tr.addEventListener("dragend", () => { tr.classList.remove("is-dragging"); U.$$(".is-drop-before, .is-drop-after", tb).forEach((x) => x.classList.remove("is-drop-before", "is-drop-after")); });
        tr.addEventListener("dragover", (e) => { if (!dragId || dragId === r.id) return; e.preventDefault(); const rc = tr.getBoundingClientRect(); const after = e.clientY > rc.top + rc.height / 2; tr.classList.toggle("is-drop-after", after); tr.classList.toggle("is-drop-before", !after); });
        tr.addEventListener("dragleave", () => tr.classList.remove("is-drop-before", "is-drop-after"));
        tr.addEventListener("drop", (e) => {
          e.preventDefault();
          const after = tr.classList.contains("is-drop-after");
          tr.classList.remove("is-drop-before", "is-drop-after");
          if (!dragId || dragId === r.id) return;
          const ids = sortedRules().map((x) => x.id).filter((x) => x !== dragId);
          const at = ids.indexOf(r.id) + (after ? 1 : 0);
          ids.splice(at, 0, dragId);
          dragId = null;
          reorder(ids);
        });
      }
      tb.append(tr);
    });
    t.append(tb);
    card.append(h("div.table-wrap", t));
    card.append(h("p.faint.xs", ro() ? "" : "Drag a row, or use Move up and Move down, to change the order. Turning a rule off keeps it for later."));
  }
  function move(id, d) {
    const ids = sortedRules().map((x) => x.id);
    const k = ids.indexOf(id), j = k + d;
    if (j < 0 || j >= ids.length) return;
    [ids[k], ids[j]] = [ids[j], ids[k]];
    reorder(ids);
  }
  function reorder(ids) {
    S().act("Reordered rules", (data) => { ids.forEach((id, i) => { const r = data.rules.find((x) => x.id === id); if (r) r.priority = i + 1; }); }, "Rule order saved");
  }
  function deleteRule(id) {
    const r = S().rules().find((x) => x.id === id);
    S().act(`Deleted rule ${r.name}`, (data) => { data.rules = data.rules.filter((x) => x.id !== id); }, `Deleted rule ${r.name}`);
  }

  /** RuleForm: new, edit, or prefilled from an entry or a suggestion. */
  function ruleSheet(id, fromEntryId, preset) {
    if (ro()) return;
    const ex = id ? S().rules().find((x) => x.id === id) : null;
    const fe = fromEntryId ? S().entry(fromEntryId) : null;
    const feCat = fe ? S().categoryOf(fe) : null;
    const d = ex ? { ...ex, contains: [...(ex.contains || [])] }
      : preset ? { ...preset }
      : fe ? { name: fe.payee, contains: [S().norm(fe.payee)], direction: fe.amount < 0 ? "out" : "in", accountId: null, min: null, max: null, ledgerId: feCat && !feCat.split && feCat.ledger?.subtype !== "uncategorized" ? feCat.ledger?.id : null }
      : { name: "", contains: [], direction: null, accountId: null, min: null, max: null, ledgerId: null };
    const name = fbox("Rule name", UI().input({ value: d.name || "", maxlength: 80, placeholder: "e.g. Cloudline Hosting", autofocus: true }));
    const terms = fbox("If description contains …", UI().input({ value: (d.contains || []).join(", "), placeholder: "e.g. CLOUDLINE, CLOUDLINE.IO" }), { hint: "Any of these, separated by commas. Case and punctuation don't matter." });
    const dirSeg = UI().seg([{ value: "", label: "Either" }, { value: "in", label: "Money in" }, { value: "out", label: "Money out" }], d.direction || "", (v) => { d.direction = v || null; preview(); }, { ariaLabel: "Direction" });
    const acctSel = UI().select([{ value: "", label: "Any account" }, ...S().accounts().filter((a) => !a.archived).map((a) => ({ value: a.id, label: `${a.name}${a.mask ? ` ••${a.mask}` : ""}` }))], d.accountId || "", { "aria-label": "Account" });
    acctSel.addEventListener("change", () => { d.accountId = acctSel.value || null; preview(); });
    const min = fbox("Minimum amount", moneyInput({ value: d.min != null ? centsToInput(d.min) : "", placeholder: "Any" }));
    const max = fbox("Maximum amount", moneyInput({ value: d.max != null ? centsToInput(d.max) : "", placeholder: "Any" }));
    const catBtn = h("button.btn.acct-catbtn", { type: "button", "aria-haspopup": "listbox" });
    const drawCat = () => { const l = S().ledger(d.ledgerId); catBtn.innerHTML = l ? `<span class="dot" style="--c:${S().ledgerColor(l)}"></span><span>${esc(l.name)}</span><small class="faint">${esc(l.code)}</small>` : '<span class="faint">Pick a category</span>'; };
    drawCat();
    const cat = fbox("Then category", catBtn);
    catBtn.addEventListener("click", () => UI().ledgerPicker(catBtn, { onPick: (it) => { d.ledgerId = it.id; drawCat(); cat.error(""); }, suggested: fe ? [MB.ai?.suggest?.(fe)?.ledgerId].filter(Boolean) : undefined }));
    const pv = h("div.acct-preview", { "aria-live": "polite" });
    let matches = [];
    const read = () => {
      d.name = name.control.value.trim();
      d.contains = terms.control.value.split(",").map((t) => t.trim()).filter(Boolean);
      const mn = readMoney(min.control.value), mx = readMoney(max.control.value);
      d.min = Number.isNaN(mn) || mn == null ? null : Math.abs(mn); d.max = Number.isNaN(mx) || mx == null ? null : Math.abs(mx);
      return { mn, mx };
    };
    const saveBtn = UI().btn("Save", { onClick: () => save(false) });
    const applyBtn = UI().btn("Save and apply to those 0", { kind: "primary", onClick: () => save(true) });
    function preview() {
      read();
      const ok = d.contains.some((t) => S().norm(t));
      matches = ok ? S().rulePreview({ ...d, enabled: true }) : [];
      pv.innerHTML = "";
      pv.append(h("div.row", h("span.acct-pv-n.num", String(matches.length)), h("b", `Matches ${matches.length} unreviewed, uncategorized transaction${matches.length === 1 ? "" : "s"}`)));
      if (!ok) pv.append(h("small.muted", "Add a description term to see what this rule would match."));
      else if (matches.length) {
        const ul = h("ul.acct-pv-list");
        matches.slice(0, 5).forEach((e) => ul.append(h("li", h("span.acct-date.faint", fmtDate(e.date)), h("span.grow", e.desc), h(`span.num${e.amount < 0 ? ".neg" : ".pos"}`, money(e.amount, { sign: true })))));
        if (matches.length > 5) ul.append(h("li.faint", `and ${matches.length - 5} more`));
        pv.append(ul);
      } else pv.append(h("small.muted", "Nothing waiting matches right now. The rule will still run on future imports."));
      applyBtn.lastElementChild.textContent = `Save and apply to those ${matches.length}`;
      applyBtn.disabled = !matches.length;
    }
    [name.control, terms.control, min.control, max.control].forEach((x) => x.addEventListener("input", U.debounce(preview, 120)));
    preview();
    const body = h("div.stack",
      name.el, terms.el,
      h("div.form-grid", h("div.field", h("span.label", "Direction"), dirSeg), UI().field("Account", acctSel)),
      h("div.form-grid", min.el, max.el),
      cat.el,
      pv,
      h("p.faint.xs", "Applying categorizes those transactions now but keeps them in your Inbox, unreviewed, so you can check them. Locked months are never changed."));
    function save(applyNow) {
      const { mn, mx } = read();
      let ok = name.error(!d.name ? "Give the rule a name." : "");
      ok = terms.error(!d.contains.some((t) => S().norm(t)) ? "Add at least one 'description contains' term." : "") && ok;
      ok = min.error(Number.isNaN(mn) ? "Enter an amount like 10.00." : "") && ok;
      ok = max.error(Number.isNaN(mx) ? "Enter an amount like 250.00." : d.min != null && d.max != null && d.max < d.min ? "The maximum must be at least the minimum." : "") && ok;
      ok = cat.error(!d.ledgerId ? "Pick the category this rule sets." : "") && ok;
      if (!ok) { sh.el.querySelector(".invalid")?.focus?.(); return; }
      const ids = applyNow ? matches.map((e) => e.id) : [];
      S().act(ex ? `Edited rule ${d.name}` : `Created rule ${d.name}`, (data) => {
        let r;
        if (ex) { r = data.rules.find((x) => x.id === ex.id); Object.assign(r, { name: d.name, contains: d.contains, direction: d.direction, accountId: d.accountId, min: d.min, max: d.max, ledgerId: d.ledgerId }); }
        else r = createRule(data, d);
        if (ids.length) applyRule(data, r, ids);
      }, ids.length ? `Rule saved: ${d.name}. Applied to ${ids.length} — they're waiting in your Inbox.` : `Rule saved: ${d.name}`);
      sh.close();
    }
    const sh = UI().sheet({ title: ex ? `Edit rule: ${ex.name}` : "New rule", sub: fe ? `From ${esc(fe.payee)} ${money(fe.amount)} on ${fmtDate(fe.date)}` : preset ? "Suggested from your history" : "If a transaction matches, set its category.", body,
      foot: (api) => frag(ex ? UI().btn("Delete", { kind: "ghost", icon: "trash", onClick: () => { api.close(); deleteRule(ex.id); } }) : null, h("span.spacer"), UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), saveBtn, applyBtn) });
    sh.el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) { e.preventDefault(); save(false); } });
    focusFirst(sh, fe || preset ? catBtn : name.control);
  }

  /* ------------------------------------------------------ Register */
  MB.screen("accounts", { title: "Accounts", icon: "bank", nav: "accounts", render: renderAccounts });
  MB.screen("reconcile", { title: "Reconcile", icon: "check", nav: "accounts", render: renderReconcile });
  MB.screen("invoices", { title: "Invoices", icon: "invoice", nav: "invoices", render: renderInvoices });
  MB.screen("rules", { title: "Rules", icon: "rule", nav: "rules", render: renderRules });
  MB.app.command({ group: "Actions", label: "Add an account", icon: "bank", keywords: "new bank card loan", run: () => go("accounts", { new: true }) });
  MB.app.command({ group: "Actions", label: "Reconcile an account", icon: "check", keywords: "statement balance", run: () => go("reconcile") });
  MB.app.command({ group: "Actions", label: "Record an invoice payment", icon: "invoice", keywords: "deposit match", run: () => { inv.tab = "open"; go("invoices"); } });
})();
