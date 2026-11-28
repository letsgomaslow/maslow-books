/* Maslow Books prototype — data store (MB.store).
   Double-entry, integer cents. Every business keeps its own data. Every change goes through
   mutate(): snapshot for undo, rule checks (closed period, read-only mirror), audit row, persist, emit. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const KEY = "mb-proto-v3";

  let state = null;
  const undoStack = [];

  /* ------------------------------------------------------------ Errors */
  class BooksError extends Error { constructor(code, message) { super(message); this.code = code; } }
  const fail = (code, msg) => { throw new BooksError(code, msg); };

  /* ------------------------------------------------------------- Load */
  function load() {
    state = U.storage.get(KEY, null);
    if (!state || state.v !== 3) { state = MB.seed.build(); persist(); }
    return state;
  }
  const persist = U.debounce(() => U.storage.set(KEY, state), 120);
  function resetAll() { U.storage.del(KEY); state = MB.seed.build(); persist(); undoStack.length = 0; U.emit("change", { reset: true }); }

  /* ----------------------------------------------------------- Access */
  const companies = () => state.companies.filter((c) => (state.demoMode ? c.kind === "demo" : c.kind !== "demo"));
  const allCompanies = () => state.companies;
  const company = (id = state.activeId) => state.companies.find((c) => c.id === id);
  const d = (id = state.activeId) => state.data[id];
  const isReadOnly = () => company()?.kind === "mirror";
  const user = () => state.user;
  const prefs = () => state.prefs;
  const providers = () => state.ai;

  const ledgers = () => d()?.ledgers || [];
  const ledger = (id) => ledgers().find((l) => l.id === id);
  const ledgerByCode = (code) => ledgers().find((l) => l.code === code);
  const accounts = () => d()?.accounts || [];
  const account = (id) => accounts().find((a) => a.id === id);
  const entries = () => d()?.entries || [];
  const entry = (id) => entries().find((e) => e.id === id);
  const rules = () => d()?.rules || [];
  const invoices = () => d()?.invoices || [];
  const customers = () => d()?.customers || [];
  const payees = () => d()?.payees || [];
  const receipts = () => d()?.receipts || [];
  const batches = () => d()?.batches || [];
  const audit = () => d()?.audit || [];
  const tags = () => d()?.tags || [];

  const LEDGER_COLORS = { income: "var(--m-teal)", expense: "var(--m-purple)", asset: "var(--m-cool-blue)", liability: "var(--m-orange)", equity: "var(--m-hot-pink)" };
  function ledgerColor(l) {
    if (!l) return "var(--text-3)";
    if (l.subtype === "uncategorized") return "var(--warn)";
    const palette = ["var(--m-teal)", "var(--m-purple)", "var(--m-orange)", "var(--m-hot-pink)", "var(--m-cool-blue)", "var(--m-tan)", "var(--m-alt-teal)", "var(--m-purpleish)"];
    if (l.type === "expense") return palette[(Number(l.code) / 100) % palette.length | 0];
    return LEDGER_COLORS[l.type];
  }
  /** Normal balance sign: debit-normal types show +sum, credit-normal show -sum. */
  const normal = (l) => (l.type === "asset" || l.type === "expense" ? 1 : -1);

  /** Category lines are every line except the source account's line. */
  function categoryLines(e) {
    const src = e.accountId ? account(e.accountId)?.ledgerId : null;
    return e.lines.filter((ln) => ln.ledgerId !== src);
  }
  function categoryOf(e) {
    const cl = categoryLines(e);
    if (cl.length > 1) return { split: true, ledger: null, lines: cl };
    return { split: false, ledger: ledger(cl[0]?.ledgerId), lines: cl };
  }
  const isUncategorized = (e) => categoryLines(e).some((ln) => ledger(ln.ledgerId)?.subtype === "uncategorized");
  const isLocked = (date) => { const c = company(); return !!(c?.closedThrough && date <= c.closedThrough); };
  const belowTaxFloor = (date) => { const c = company(); return !!(c?.taxesFiledThrough && date <= c.taxesFiledThrough); };

  /* ------------------------------------------------------------ Mutate */
  /**
   * mutate("Categorized Cloudline", (data, co) => {...}, {undoable, audit, allowMirror})
   * Returns the callback's result. Throws BooksError on rule violations.
   */
  function mutate(label, fn, opts = {}) {
    const { undoable = true, audit: auditMsg = label, allowMirror = false, companyId = state.activeId, silent = false } = opts;
    const co = company(companyId);
    if (co?.kind === "mirror" && !allowMirror) fail("READ_ONLY", "The Mercury mirror is read-only. Switch to your books to make changes.");
    const before = undoable ? JSON.stringify({ data: state.data[companyId], company: co, ai: state.ai }) : null;
    const result = fn(state.data[companyId], co);
    if (auditMsg && state.data[companyId]) state.data[companyId].audit.unshift({ id: U.uid("au"), at: new Date().toISOString(), who: state.user.name, what: auditMsg });
    if (undoable) { undoStack.push({ label, companyId, before }); if (undoStack.length > 30) undoStack.shift(); }
    persist();
    if (!silent) U.emit("change", { label, companyId });
    return result;
  }
  function undo() {
    const u = undoStack.pop();
    if (!u) return false;
    const snap = JSON.parse(u.before);
    state.data[u.companyId] = snap.data;
    const i = state.companies.findIndex((c) => c.id === u.companyId);
    if (i > -1 && snap.company) state.companies[i] = snap.company;
    if (snap.ai) state.ai = snap.ai;
    state.data[u.companyId].audit.unshift({ id: U.uid("au"), at: new Date().toISOString(), who: state.user.name, what: `Undid: ${u.label}` });
    persist();
    U.emit("change", { label: `Undo ${u.label}`, companyId: u.companyId });
    return true;
  }
  /** Run a mutation and show a toast with Undo. */
  function act(label, fn, toastText = label, opts) {
    try {
      const r = mutate(label, fn, opts);
      MB.ui.toast(toastText, { undo: () => undo() });
      return r;
    } catch (e) { report(e); return undefined; }
  }
  function report(e) {
    if (e instanceof BooksError) MB.ui.toast(e.message, { kind: "err", ttl: 6000 });
    else { console.error(e); MB.ui.toast("Something went wrong in the prototype. See the console.", { kind: "err" }); }
  }
  const guardOpen = (date, what = "This entry") => {
    if (isLocked(date)) fail("PERIOD_CLOSED", `${what} is in a closed period (through ${U.fmtDate(company().closedThrough, { year: true })}). Use a correcting entry instead.`);
  };
  const assertBalanced = (lines) => {
    const s = U.sum(lines, (l) => l.amount);
    if (s !== 0) fail("UNBALANCED", `Debits and credits are off by ${U.money(Math.abs(s))}. Entries must balance.`);
  };

  /* ------------------------------------------------------ Entry actions */
  function setCategory(entryId, ledgerId, { method = "manual", why } = {}) {
    return (data) => {
      const e = data.entries.find((x) => x.id === entryId);
      guardOpen(e.date);
      const src = e.accountId ? data.accounts.find((a) => a.id === e.accountId).ledgerId : null;
      e.lines = [{ ledgerId: src, amount: e.amount }, { ledgerId, amount: -e.amount }];
      e.method = method;
      e.why = why || (method === "manual" ? { text: "You chose this category." } : e.why);
      e.confidence = method === "manual" ? 1 : e.confidence;
      e.reviewed = true;
      e.suggestion = null;
      return e;
    };
  }
  function setSplit(entryId, parts) {
    return (data) => {
      const e = data.entries.find((x) => x.id === entryId);
      guardOpen(e.date);
      const total = U.sum(parts, (p) => p.amount);
      if (total !== -e.amount) fail("SPLIT_UNBALANCED", `Splits must add up to ${U.money(Math.abs(e.amount))}. They're ${U.money(Math.abs(total))}.`);
      const src = data.accounts.find((a) => a.id === e.accountId).ledgerId;
      e.lines = [{ ledgerId: src, amount: e.amount }, ...parts.map((p) => ({ ledgerId: p.ledgerId, amount: p.amount, memo: p.memo }))];
      e.method = "manual"; e.why = { text: "You split this transaction." }; e.reviewed = true;
    };
  }
  function setReviewed(ids, val = true) {
    return (data) => ids.forEach((id) => { const e = data.entries.find((x) => x.id === id); if (e && !isLocked(e.date)) e.reviewed = val; });
  }

  /* --------------------------------------------------------------- Rules */
  const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  function ruleMatches(r, e) {
    if (!r.enabled) return false;
    const desc = norm(`${e.desc} ${e.payee}`);
    const terms = (r.contains || []).map(norm).filter(Boolean);
    if (terms.length && !terms.some((t) => desc.includes(t))) return false;
    if (r.direction === "in" && e.amount < 0) return false;
    if (r.direction === "out" && e.amount > 0) return false;
    if (r.accountId && r.accountId !== e.accountId) return false;
    const a = Math.abs(e.amount);
    if (r.min != null && a < r.min) return false;
    if (r.max != null && a > r.max) return false;
    return true;
  }
  /** Transactions a rule would change: unreviewed, open period, uncategorized. */
  function rulePreview(r) {
    return entries().filter((e) => e.accountId && !e.reviewed && !isLocked(e.date) && isUncategorized(e) && ruleMatches(r, e));
  }
  const ruleFor = (e) => [...rules()].sort((a, b) => a.priority - b.priority).find((r) => ruleMatches(r, e));

  /* --------------------------------------------------------------- Tasks */
  const TASK_KINDS = {
    possibleDuplicate: { title: "Possible duplicate", tone: "warn", icon: "copy" },
    cardPaymentToCardPayable: { title: "Card payment posted to the card liability", tone: "warn", icon: "card" },
    uncategorizedBalance: { title: "Uncategorized in a closed month", tone: "warn", icon: "alert" },
    clearingBalanceNonZero: { title: "Transfers don't net to zero", tone: "err", icon: "sync" },
    automatedEquityCategorization: { title: "Automatic categorization to equity", tone: "ai", icon: "ai" },
    debtWithoutOrigination: { title: "Loan payments with no loan", tone: "warn", icon: "bank" },
    mercuryChangedAfterPost: { title: "Mercury changed a posted transaction", tone: "info", icon: "sync" },
    mercuryStatementMismatch: { title: "Statement doesn't match the books", tone: "err", icon: "file" },
    unmatchedDeposit: { title: "Deposit may pay an invoice", tone: "info", icon: "invoice" },
    missingReceipt: { title: "Large expense without a receipt", tone: "info", icon: "receipt" },
  };
  function tasks({ status = "open" } = {}) {
    const list = (d()?.tasks || []).filter((t) => status === "all" || t.status === status);
    // Live check: clearing ledgers must net to zero.
    if (status !== "dismissed" && status !== "resolved") {
      for (const code of ["19000", "19300"]) {
        const l = ledgerByCode(code);
        if (!l) continue;
        const bal = MB.ledger.balance(l.id);
        if (bal !== 0 && !list.some((t) => t.kind === "clearingBalanceNonZero" && t.ledgerId === l.id))
          list.push({ id: `live_${code}`, kind: "clearingBalanceNonZero", ledgerId: l.id, status: "open", live: true, amount: bal, createdAt: U.today(),
            text: `${l.name} shows ${U.money(Math.abs(bal))}. Every transfer should have both sides.` });
      }
    }
    return list;
  }
  const taskMeta = (k) => TASK_KINDS[k] || { title: k, tone: "info", icon: "info" };

  /* ------------------------------------------------------------ Inbox */
  /** Everything waiting on the user: unreviewed open-period bank entries + open tasks. */
  function inbox() {
    const covered = new Set(tasks().filter((t) => ["possibleDuplicate", "unmatchedDeposit", "automatedEquityCategorization"].includes(t.kind)).flatMap((t) => t.entryIds || []));
    const items = entries().filter((e) => e.accountId && !e.reviewed && !isLocked(e.date) && !e.pending && !covered.has(e.id))
      .sort((a, b) => a.date.localeCompare(b.date)).map((e) => ({ type: "txn", id: e.id, date: e.date, entry: e }));
    const ts = tasks().map((t) => ({ type: "task", id: t.id, date: t.createdAt, task: t }));
    return [...ts.filter((t) => ["possibleDuplicate", "cardPaymentToCardPayable", "unmatchedDeposit"].includes(t.task.kind)), ...items, ...ts.filter((t) => !["possibleDuplicate", "cardPaymentToCardPayable", "unmatchedDeposit"].includes(t.task.kind))];
  }

  /* ---------------------------------------------------------- Companies */
  function switchTo(id) {
    state.activeId = id;
    persist();
    U.emit("company", company());
    U.emit("change", { company: true });
  }
  function createCompany({ name, booksStart, taxClass = "unknown" }) {
    const c = MB.seed.blankCompany({ name, booksStart, taxClass });
    state.companies.push(c.company);
    state.data[c.company.id] = c.data;
    state.demoMode = false;
    state.activeId = c.company.id;
    state.data[c.company.id].audit.unshift({ id: U.uid("au"), at: new Date().toISOString(), who: state.user.name, what: `Created business ${name}` });
    persist();
    U.emit("company", company());
    U.emit("change", { company: true });
    return c.company;
  }
  function deleteCompany(id) {
    const c = company(id);
    if (!c || c.kind === "mirror") fail("NOT_ALLOWED", "This business can't be deleted.");
    state.companies = state.companies.filter((x) => x.id !== id);
    delete state.data[id];
    if (state.activeId === id) state.activeId = companies()[0]?.id || null;
    persist(); U.emit("company", company()); U.emit("change", { company: true });
  }
  function openDemo() {
    let demo = state.companies.find((c) => c.kind === "demo");
    if (!demo) { const b = MB.seed.demoCompany(); state.companies.push(b.company); state.data[b.company.id] = b.data; demo = b.company; }
    state.demoMode = true; state.activeId = demo.id; persist();
    U.emit("company", demo); U.emit("change", { company: true });
  }
  function exitDemo() {
    state.demoMode = false;
    state.activeId = state.companies.find((c) => c.kind === "working")?.id || null;
    persist(); U.emit("company", company()); U.emit("change", { company: true });
  }
  function resetDemo() {
    const old = state.companies.find((c) => c.kind === "demo");
    if (!old) return;
    if (company()?.kind !== "demo") fail("NOT_DEMO", "Reset is only for the demo business.");
    const b = MB.seed.demoCompany();
    b.company.id = old.id;
    state.companies = state.companies.map((c) => (c.id === old.id ? b.company : c));
    state.data[old.id] = b.data;
    persist(); U.emit("change", { company: true });
  }
  function updateCompany(patch, label = "Updated business details") {
    return mutate(label, (data, co) => Object.assign(co, patch));
  }
  function setPref(k, v) { state.prefs[k] = v; persist(); U.emit("prefs", state.prefs); }

  /* ------------------------------------------------------------ Close */
  function canClose(monthKey) {
    const end = U.endOfMonth(monthKey);
    const blockers = [];
    const unreviewed = entries().filter((e) => e.accountId && e.date <= end && !isLocked(e.date) && !e.reviewed).length;
    const pl = (n, one, many) => `${n} ${n === 1 ? one : many}`;
    if (unreviewed) blockers.push(`${pl(unreviewed, "transaction", "transactions")} to review`);
    const uncats = entries().filter((e) => e.accountId && e.date <= end && !isLocked(e.date) && isUncategorized(e)).length;
    if (uncats) blockers.push(`${uncats} uncategorized`);
    // Only problems inside the open part of this month block it; carried-over issues from closed months don't.
    const openTasks = tasks().filter((t) => !t.live && !t.locked && t.entryIds && t.entryIds.some((id) => { const dt = entry(id)?.date || ""; return dt <= end && !isLocked(dt); })).length;
    if (openTasks) blockers.push(pl(openTasks, "cleanup task", "cleanup tasks"));
    return blockers;
  }
  function closeThrough(date, note = "") {
    return mutate(`Closed the books through ${U.fmtDate(date, { year: true })}`, (data, co) => {
      if (co.closedThrough && date <= co.closedThrough) fail("ALREADY_CLOSED", "That month is already closed.");
      co.closedThrough = date;
      data.closes.unshift({ id: U.uid("cl"), through: date, at: new Date().toISOString(), by: state.user.name, note, kind: "close" });
    });
  }
  function reopenTo(date, reason) {
    return mutate(`Reopened the books to ${U.fmtDate(date, { year: true })}`, (data, co) => {
      if (!reason) fail("REASON_REQUIRED", "Add a reason for reopening. It's kept for your accountant.");
      if (co.taxesFiledThrough && date < co.taxesFiledThrough) fail("BELOW_TAX_FLOOR", `Taxes are filed through ${U.fmtDate(co.taxesFiledThrough, { year: true })}. The books can't reopen before that.`);
      co.closedThrough = date;
      data.closes.unshift({ id: U.uid("cl"), through: date, at: new Date().toISOString(), by: state.user.name, note: reason, kind: "reopen" });
    });
  }

  /* --------------------------------------------------- Journal entries */
  function addJournal({ date, memo, lines, correctsId, kind = "journal", recurringId = null, reversesId = null }) {
    return mutate(correctsId ? "Posted a correcting entry" : "Posted a journal entry", (data) => {
      guardOpen(date, "The entry date");
      assertBalanced(lines);
      if (lines.length < 2) fail("TOO_FEW_LINES", "A journal entry needs at least two lines.");
      const e = { id: U.uid("je"), kind, date, desc: memo || "Journal entry", payee: "", memo, accountId: null, amount: 0, lines: lines.map((l) => ({ ...l })), method: "manual", reviewed: true, correctsId: correctsId || null, recurringId, reversesId, number: data.nextJe++, createdAt: new Date().toISOString(), comments: [] };
      data.entries.push(e);
      if (correctsId) {
        const orig = data.entries.find((x) => x.id === correctsId);
        if (orig) orig.correctedBy = e.id;
        data.tasks.forEach((t) => { if (t.status === "open" && (t.entryIds || []).includes(correctsId)) { t.status = "resolved"; t.resolvedBy = e.id; } });
      }
      return e;
    });
  }

  MB.store = { load, resetAll, get state() { return state; }, companies, allCompanies, company, d, isReadOnly, user, prefs, providers,
    ledgers, ledger, ledgerByCode, ledgerColor, normal, accounts, account, entries, entry, rules, invoices, customers, payees, receipts, batches, audit, tags,
    categoryLines, categoryOf, isUncategorized, isLocked, belowTaxFloor, mutate, undo, act, report, fail, BooksError, guardOpen, assertBalanced,
    setCategory, setSplit, setReviewed, norm, ruleMatches, rulePreview, ruleFor, tasks, taskMeta, TASK_KINDS, inbox,
    switchTo, createCompany, deleteCompany, openDemo, exitDemo, resetDemo, updateCompany, setPref, canClose, closeThrough, reopenTo, addJournal };
})();
