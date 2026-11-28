/* Maslow Books prototype — Setup & import screens (owner: setup builder).
   Routes: welcome, onboarding (bare), import, import-review.
   Class prefixes: ob-* (welcome + onboarding), imp-* (import + review).
   All names and numbers are fictional. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { $, $$, h, esc, icon, money } = U;
  const S = () => MB.store;
  const UI = () => MB.ui;

  /* =====================================================================
     Shared helpers
     ===================================================================== */
  const KIND_LABEL = { checking: "Checking", savings: "Savings", creditCard: "Credit card", loan: "Loan", cash: "Cash", other: "Other" };
  const classOf = (kind) => (kind === "creditCard" ? "card" : kind === "loan" ? "loan" : "bank");
  const isOwed = (acct) => acct && (acct.kind === "creditCard" || acct.kind === "loan");
  const mask4 = (m) => (m ? `••${m}` : "");
  const acctLabel = (a) => (a ? `${a.name}${a.mask ? ` ${mask4(a.mask)}` : ""}` : "an account");
  const QUIET = { undoable: false, audit: "", silent: true };
  /** Persist a small UI-driven change without a re-render, undo entry or audit row. */
  function quietSave(fn) {
    try { return S().mutate("Setup progress", fn, QUIET); } catch (e) { S().report(e); return undefined; }
  }
  const firstOpenDay = (co) => (co?.closedThrough ? U.addDays(co.closedThrough, 1) : null);
  const lockDate = (co) => [co?.closedThrough, co?.taxesFiledThrough].filter(Boolean).sort().pop() || null;
  const isHeldDate = (co, date) => { const l = lockDate(co); return !!(l && date <= l); };
  const hashStr = (s) => { let n = 7; for (const c of String(s)) n = (n * 31 + c.charCodeAt(0)) >>> 0; return n; };
  const titleCase = (s) => s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\b(Llc|Llp|Inc|Co)\b/g, (m) => (m === "Co" ? "Co" : m.toUpperCase()));
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const fmtFull = (d) => U.fmtDate(d, { year: true });
  /** Amounts in a field: plain number, no symbol. */
  const plainAmt = (c) => (c == null ? "" : (c / 100).toFixed(2));
  const animOK = () => !U.reduced();
  /** Dialog feet must be one node: core's dialog() appends an array as text. */
  const frag = (...kids) => { const f = document.createDocumentFragment(); f.append(...kids.flat().filter(Boolean)); return f; };

  /* =====================================================================
     Accounts (used by onboarding step 3 and the import account picker)
     ===================================================================== */
  function uniqueLedger(data, l) {
    while (data.ledgers.some((x) => x !== l && x.id === l.id)) { l.code = String(Number(l.code) + 1); l.id = `l_${l.code}`; }
  }
  function openingEntry(data, acct) {
    return data.entries.find((e) => e.kind === "opening" && (e.openingFor === acct.id || (e.lines.length === 2 && e.lines.some((l) => l.ledgerId === acct.ledgerId) && e.lines.some((l) => l.ledgerId === "l_80100"))));
  }
  function postOpening(data, acct, date, amt) {
    const signed = isOwed(acct) ? -amt : amt; // debit-positive on the account's own ledger
    const e = { id: U.uid("je"), kind: "opening", date, desc: `Opening balance: ${acct.name}`, payee: "", memo: `Opening balance: ${acct.name}`, accountId: null, amount: 0,
      lines: [{ ledgerId: acct.ledgerId, amount: signed }, { ledgerId: "l_80100", amount: -signed }], method: "manual", reviewed: true, number: data.nextJe++,
      correctsId: null, openingFor: acct.id, comments: [], createdAt: new Date().toISOString() };
    data.entries.push(e);
    return e;
  }
  /** Adds a source account + its ledger + an optional opening balance (statement terms). Call inside mutate. */
  function addAccountTo(data, f) {
    if (f.openDate && f.openAmount) S().guardOpen(f.openDate, "The opening balance date");
    const acct = { id: U.uid("a"), name: f.name, kind: f.kind, institution: f.institution || "", mask: f.mask || "", source: f.source || "manual",
      openingDate: f.openDate || null, reconciledThrough: null, createdAt: U.today() };
    data.accounts.push(acct);
    const l = MB.seed.addAccountLedger(data, acct);
    uniqueLedger(data, l);
    acct.ledgerId = l.id;
    if (f.openDate && f.openAmount) postOpening(data, acct, f.openDate, f.openAmount);
    return acct;
  }
  function createAccount(f) {
    try {
      return S().mutate(`Added account ${f.name}`, (data) => addAccountTo(data, f));
    } catch (e) { S().report(e); return null; }
  }
  function updateAccount(id, f) {
    try {
      return S().mutate(`Edited account ${f.name}`, (data) => {
        const a = data.accounts.find((x) => x.id === id);
        const old = openingEntry(data, a);
        const newAmt = f.openDate && f.openAmount ? f.openAmount : 0;
        const oldAmt = old ? (isOwed(a) ? -1 : 1) * old.lines.find((l) => l.ledgerId === a.ledgerId).amount : 0;
        const changed = (old?.date || null) !== (newAmt ? f.openDate : null) || oldAmt !== newAmt;
        if (changed) {
          if (old) S().guardOpen(old.date, "The current opening balance");
          if (newAmt) S().guardOpen(f.openDate, "The opening balance date");
        }
        Object.assign(a, { name: f.name, institution: f.institution, mask: f.mask, openingDate: f.openDate || null });
        const led = data.ledgers.find((l) => l.id === a.ledgerId);
        if (led) led.name = f.name;
        if (changed) {
          if (old) data.entries.splice(data.entries.indexOf(old), 1);
          if (newAmt) postOpening(data, a, f.openDate, newAmt);
        }
        return a;
      });
    } catch (e) { S().report(e); return null; }
  }
  function removeAccount(id) {
    const a = S().account(id);
    if (!a) return;
    const used = S().entries().some((e) => e.accountId === id);
    if (used) { UI().toast(`${a.name} already has transactions, so it can't be removed here. Archive it on the Accounts screen.`, { kind: "err", ttl: 6000 }); return; }
    S().act(`Removed account ${a.name}`, (data) => {
      const acct = data.accounts.find((x) => x.id === id);
      const op = openingEntry(data, acct);
      if (op) { S().guardOpen(op.date, "Its opening balance"); data.entries.splice(data.entries.indexOf(op), 1); }
      data.accounts.splice(data.accounts.indexOf(acct), 1);
      const li = data.ledgers.findIndex((l) => l.id === acct.ledgerId);
      if (li > -1 && !data.entries.some((e) => e.lines.some((ln) => ln.ledgerId === acct.ledgerId))) data.ledgers.splice(li, 1);
    }, `Removed ${a.name}`);
  }
  function openingOf(acct) {
    const e = acct && openingEntry(S().d(), acct);
    if (!e) return null;
    return { date: e.date, amount: (isOwed(acct) ? -1 : 1) * e.lines.find((l) => l.ledgerId === acct.ledgerId).amount };
  }

  /**
   * Account form. kinds: allowed kinds (first is default). Returns {el, focus}.
   * onDone(account) after a successful save. existing: account to edit.
   */
  const KIND_HINT = {
    checking: { name: "e.g. Everyday Checking", inst: "e.g. Mercury" }, savings: { name: "e.g. Reserve Savings", inst: "e.g. Mercury" },
    creditCard: { name: "e.g. Summit Rewards Card", inst: "e.g. Summit Bank" }, loan: { name: "e.g. Equipment loan", inst: "e.g. Harbor Credit Union" },
    cash: { name: "e.g. Petty cash", inst: "Optional" }, other: { name: "Account name", inst: "Optional" },
  };
  function accountForm({ kind, existing, onDone, onCancel, submitLabel }) {
    const co = S().company();
    const k = existing?.kind || kind || "checking";
    const op = existing ? openingOf(existing) : null;
    const name = UI().input({ placeholder: KIND_HINT[k].name, value: existing?.name || "", autocomplete: "off" });
    const inst = UI().input({ placeholder: KIND_HINT[k].inst, value: existing?.institution || "", autocomplete: "off" });
    const last4 = UI().input({ placeholder: "1234", value: existing?.mask || "", inputmode: "numeric", maxlength: "4", autocomplete: "off" });
    const defDate = co?.booksStart ? U.addDays(co.booksStart, -1) : `${U.today().slice(0, 4)}-01-01`;
    const odate = UI().input({ type: "date", value: op?.date || "", max: U.today() });
    const oamt = UI().input({ placeholder: "0.00", value: op ? plainAmt(op.amount) : "", inputmode: "decimal", class: "num" });
    const owed = k === "creditCard" || k === "loan";
    const errs = {};
    const fld = (key, label, ctl, hint) => { const f = UI().field(label, ctl, { hint }); errs[key] = h("span.error", { hidden: true, "aria-live": "polite" }); f.append(errs[key]); return f; };
    const grid = h("div.form-grid",
      fld("name", "Account name", name),
      fld("inst", "Bank or card issuer", inst),
      fld("mask", "Last 4 digits", last4, "Helps you tell accounts apart. Optional."),
      h("div"),
      h("div.span-2.ob-optional", h("b", owed ? "Amount owed when your books start" : "Balance when your books start"), h("span", "Optional. Add it now or later from Accounts.")),
      fld("odate", "Balance date", odate, co?.booksStart ? `Usually ${fmtFull(defDate)}, the day before your books start.` : ""),
      fld("oamt", owed ? "Amount owed" : "Balance", oamt));
    const form = h("form.ob-acct-form", { novalidate: true });
    const submit = UI().btn(submitLabel || (existing ? "Save changes" : `Add ${KIND_LABEL[k].toLowerCase()} account`), { kind: "primary", type: "submit", icon: existing ? "check" : "plus" });
    const cancel = onCancel ? UI().btn("Cancel", { kind: "ghost", onClick: onCancel }) : null;
    form.append(grid, h("div.row.ob-form-foot", cancel, h("span.spacer"), submit));
    const setErr = (key, msg, ctl) => { errs[key].hidden = !msg; errs[key].textContent = msg || ""; ctl?.classList.toggle("invalid", !!msg); if (msg) ctl?.setAttribute("aria-invalid", "true"); else ctl?.removeAttribute("aria-invalid"); };
    odate.addEventListener("focus", () => { if (!odate.value && oamt.value) odate.value = defDate; });
    oamt.addEventListener("input", () => { if (!odate.value && oamt.value.trim()) odate.value = defDate; });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      let bad = null;
      const v = { kind: k, name: name.value.trim(), institution: inst.value.trim(), mask: last4.value.trim(), openDate: odate.value || null, openAmount: null };
      setErr("name", "", name); setErr("mask", "", last4); setErr("odate", "", odate); setErr("oamt", "", oamt);
      if (!v.name) { setErr("name", "Give the account a name.", name); bad = bad || name; }
      else if (S().accounts().some((a) => a.id !== existing?.id && a.name.toLowerCase() === v.name.toLowerCase())) { setErr("name", "You already have an account with this name.", name); bad = bad || name; }
      if (v.mask && !/^\d{4}$/.test(v.mask)) { setErr("mask", "Use the last 4 digits only.", last4); bad = bad || last4; }
      if (oamt.value.trim()) {
        const c = U.parseMoney(oamt.value);
        if (!Number.isFinite(c)) { setErr("oamt", "Enter an amount like 1250.00.", oamt); bad = bad || oamt; } else v.openAmount = c;
        if (!v.openDate) { setErr("odate", "Pick the date of this balance.", odate); bad = bad || odate; }
        else if (v.openDate > U.today()) { setErr("odate", "The date can't be in the future.", odate); bad = bad || odate; }
        else if (S().isLocked(v.openDate)) { setErr("odate", `This date is in a closed period (through ${fmtFull(co.closedThrough)}). Pick a later date.`, odate); bad = bad || odate; }
      } else v.openDate = null;
      if (bad) { bad.focus(); return; }
      const acct = existing ? updateAccount(existing.id, v) : createAccount(v);
      if (acct) onDone?.(acct);
    });
    return { el: form, focus: () => name.focus() };
  }

  /* =====================================================================
     CSV reading
     ===================================================================== */
  function parseCSV(text) {
    text = String(text).replace(/^﻿/, "");
    const firstLine = text.split(/\r?\n/).find((l) => l.trim()) || "";
    const delim = [",", ";", "\t", "|"].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += ch;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c));
  }
  function parseAmt(s) {
    if (s == null) return null;
    let t = String(s).trim();
    if (!t || /^[-–—]$/.test(t)) return null;
    const neg = /^\(.*\)$/.test(t) || /^[-−–]/.test(t) || /[-−]$/.test(t) || /\bDR\b/i.test(t) || /^\$\s*[-−]/.test(t);
    t = t.replace(/[^0-9.,]/g, "");
    if (!t) return null;
    if (/,\d{2}$/.test(t) && !/\.\d{2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
    else t = t.replace(/,/g, "");
    const n = Math.round(Number(t) * 100);
    if (!Number.isFinite(n)) return null;
    return neg ? -n : n;
  }
  const MONTH_IX = Object.fromEntries(U.MONTHS.map((m, i) => [m.toLowerCase(), i + 1]));
  const isoOk = (y, m, d) => {
    if (y < 100) y += 2000;
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
    const dt = new Date(y, m - 1, d);
    if (dt.getMonth() !== m - 1) return null;
    return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  const DATE_FMTS = [
    { id: "ymd", label: "2026-03-04 (year-month-day)" },
    { id: "mdy", label: "03/04/2026 (month/day/year)" },
    { id: "dmy", label: "04/03/2026 (day/month/year)" },
    { id: "text", label: "Mar 4, 2026 (written month)" },
  ];
  function parseDate(s, fmt) {
    const t = String(s || "").trim();
    let m;
    if ((m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return isoOk(+m[1], +m[2], +m[3]);
    if ((m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) return fmt === "dmy" ? isoOk(+m[3], +m[2], +m[1]) : isoOk(+m[3], +m[1], +m[2]);
    if ((m = t.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/))) return isoOk(+m[3], MONTH_IX[m[1].toLowerCase()], +m[2]);
    if ((m = t.match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$/))) return isoOk(+m[3], MONTH_IX[m[2].toLowerCase()], +m[1]);
    return null;
  }
  const looksDate = (c) => /^\d{1,4}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(c) || /^[A-Za-z]{3,9}\.? \d{1,2},? \d{4}$/.test(c) || /^\d{1,2} [A-Za-z]{3,9} \d{4}$/.test(c);
  const looksNum = (c) => c !== "" && /^[\s$()€£+\-−.,0-9]+( ?(CR|DR))?$/i.test(c) && /\d/.test(c);
  /** Date format from sample values: {fmt, ambiguous, example}. */
  function sniffDates(values) {
    const vs = values.filter(Boolean);
    if (vs.length && vs.every((v) => /^\d{4}[-/.]/.test(v))) return { fmt: "ymd", ambiguous: false };
    if (vs.length && vs.every((v) => /^[A-Za-z]|^\d{1,2} [A-Za-z]/.test(v))) return { fmt: "text", ambiguous: false };
    const slash = vs.map((v) => v.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/)).filter(Boolean);
    if (!slash.length) return { fmt: "mdy", ambiguous: false };
    if (slash.some((m) => +m[1] > 12)) return { fmt: "dmy", ambiguous: false };
    if (slash.some((m) => +m[2] > 12)) return { fmt: "mdy", ambiguous: false };
    const ex = slash.find((m) => m[1] !== m[2]) || slash[0];
    return { fmt: "mdy", ambiguous: true, example: ex[0] };
  }
  const ROLES = [["date", "Date"], ["desc", "Description"], ["amount", "Amount"], ["out", "Money out"], ["in", "Money in"], ["balance", "Balance"], ["ref", "Reference"], ["ignore", "Ignore"]];

  /** Work out the columns. Returns mapping {hdr, roles, dateFmt, sign} + {needs, reasons, dateAmbiguous, example}. */
  function autoMap(grid, kind) {
    const isHeader = (r) => r.filter((c) => c && !looksNum(c) && !looksDate(c)).length >= Math.max(2, r.filter(Boolean).length - 1) && r.some((c) => /date|desc|amount|debit|credit|memo|payee|balance|transaction|details/i.test(c));
    const hdr = grid.slice(0, 6).findIndex(isHeader);
    const head = hdr > -1 ? grid[hdr] : [];
    const body = grid.slice(hdr + 1).slice(0, 200);
    const n = Math.max(...grid.map((r) => r.length));
    const roles = Array(n).fill("ignore");
    const byName = (re, role) => { const i = head.findIndex((c, k) => re.test(c) && roles[k] === "ignore"); if (i > -1) roles[i] = role; return i > -1; };
    if (hdr > -1) {
      byName(/^(trans(action)?\.? ?)date$|^date$/i, "date") || byName(/date/i, "date");
      byName(/desc|memo|payee|details|narrative|merchant|^name$/i, "desc");
      byName(/balance/i, "balance");
      const hasAmt = head.some((c) => /^amount|^amt$|^value$/i.test(c));
      if (!hasAmt) { byName(/money out|debit|withdraw|paid out|^charges?$/i, "out"); byName(/money in|credit|deposit|paid in|^payments?$/i, "in"); }
      if (!(roles.includes("out") && roles.includes("in"))) { roles.forEach((r, i) => { if (r === "out" || r === "in") roles[i] = "ignore"; }); byName(/amount|^amt$|value/i, "amount"); }
      byName(/^ref|reference|check|cheque|^id$|number/i, "ref");
    } else {
      const col = (i) => body.map((r) => r[i] || "");
      const ratio = (i, f) => { const vs = col(i).filter(Boolean); return vs.length ? vs.filter(f).length / vs.length : 0; };
      const di = [...Array(n).keys()].sort((a, b) => ratio(b, looksDate) - ratio(a, looksDate))[0];
      if (ratio(di, looksDate) > 0.8) roles[di] = "date";
      const nums = [...Array(n).keys()].filter((i) => roles[i] === "ignore" && ratio(i, looksNum) > 0.8);
      if (nums.length === 1) roles[nums[0]] = "amount";
      else if (nums.length >= 2) {
        const [a, b] = nums;
        const comp = body.every((r) => !(r[a] && r[b]));
        if (comp) { roles[a] = "out"; roles[b] = "in"; if (nums[2] != null) roles[nums[2]] = "balance"; } else { roles[a] = "amount"; roles[nums.at(-1)] = "balance"; }
      }
      const texts = [...Array(n).keys()].filter((i) => roles[i] === "ignore").sort((a, b) => U.sum(col(b), (c) => c.length) - U.sum(col(a), (c) => c.length));
      if (texts.length) roles[texts[0]] = "desc";
    }
    const di = roles.indexOf("date");
    const ds = sniffDates(di > -1 ? body.map((r) => r[di]) : []);
    // Sign: a card file usually lists charges as positive numbers.
    let sign = "negOut";
    const ai = roles.indexOf("amount");
    if (ai > -1) {
      const amts = body.map((r) => parseAmt(r[ai])).filter((x) => x != null);
      const pos = amts.filter((x) => x > 0).length;
      if (kind === "card" && pos > amts.length / 2) sign = "posOut";
    }
    const reasons = [];
    if (hdr === -1) reasons.push("This file has no header row, so we guessed the columns.");
    if (di === -1) reasons.push("We couldn't find the date column.");
    if (!roles.includes("desc")) reasons.push("We couldn't find the description column.");
    if (!roles.includes("amount") && !(roles.includes("out") && roles.includes("in"))) reasons.push("We couldn't find the amounts.");
    if (ds.ambiguous) reasons.push(`Dates like ${ds.example} could be month/day or day/month.`);
    return { mapping: { hdr, roles, dateFmt: ds.fmt, sign }, needs: reasons.length > 0, reasons, dateAmbiguous: ds.ambiguous, example: ds.example, sig: head.join("|").toLowerCase() };
  }

  /** Payee from raw bank text: drop processor prefixes and trailing numbers, reuse a known payee when one matches. */
  function payeeFrom(desc) {
    const raw = String(desc || "");
    const N = S().norm(raw);
    const known = S().entries().find((e) => e.payee && e.desc && S().norm(e.desc) === N);
    if (known) return known.payee;
    let t = raw.toUpperCase().replace(/^(POS|SQ \*|SQ\*|TST\*|ACH|DEBIT|CHECKCARD|PURCHASE|PREAUTHORIZED|RECURRING)\s+/g, "")
      .replace(/\b(ACH|PMT|DEBIT|CREDIT|PURCHASE|ONLINE|INV|REF|ID)\b.*$/g, "").replace(/[#*].*$/, "").replace(/\b\d[\d\-/]*\b/g, "").replace(/\s{2,}/g, " ").trim();
    if (!t) t = raw.toUpperCase();
    const TAIL = /^(FARE|AIRFARE|COURSE|ANNUAL|LICENSE|TRIP|SUBSCR|SUBSCRIPTION|AUTOPAY|PREMIUM|MEMBERSHIP|PAYMENT|PMT|INVOICE|RETAINER|PORTLAND|OAKLAND|SEATTLE|CA|OR|WA|NY|TX)$/;
    let ws = t.split(" ").filter(Boolean);
    while (ws.length > 1 && TAIL.test(ws.at(-1))) ws.pop();
    const words = ws.slice(0, 3).join(" ");
    const short = words.split(" ").slice(0, 2).join(" ");
    const kp = S().entries().find((e) => e.payee && S().norm(e.payee).startsWith(S().norm(short)) && short.length > 4);
    return kp ? kp.payee : titleCase(words);
  }

  /** grid + mapping → rows (chronological) + balances from a Balance column. */
  function buildRows(grid, mapping, kind) {
    const { hdr, roles, dateFmt, sign } = mapping;
    const idx = (r) => roles.indexOf(r);
    const [di, si, ai, oi, ii, bi, ri] = ["date", "desc", "amount", "out", "in", "balance", "ref"].map(idx);
    const out = [];
    grid.slice(hdr + 1).forEach((r, k) => {
      const dateRaw = r[di] || "";
      const date = di > -1 ? parseDate(dateRaw, dateFmt) : null;
      let amount = null;
      if (ai > -1) { const a = parseAmt(r[ai]); if (a != null) amount = sign === "posOut" ? -a : a; }
      else if (oi > -1 || ii > -1) {
        const o = parseAmt(r[oi]), i = parseAmt(r[ii]);
        if (o != null || i != null) amount = Math.abs(i || 0) - Math.abs(o || 0);
      }
      const descParts = roles.map((x, j) => (x === "desc" ? r[j] : null)).filter(Boolean);
      const desc = descParts.join(" ").trim();
      if (!date && amount == null) return; // footer / blank line
      if (/^(total|balance|opening|closing|beginning|ending)/i.test(desc) && amount == null) return;
      const invalid = !date ? `We can't read the date "${dateRaw || "blank"}".` : amount == null ? "We can't read the amount." : null;
      out.push({ id: `r${k + 1}`, n: hdr + 2 + k, date: date || "", desc: desc || "(no description)", payee: payeeFrom(desc), amount: amount ?? 0,
        balance: bi > -1 ? parseAmt(r[bi]) : null, ref: ri > -1 ? r[ri] : "", invalid });
    });
    const valid = out.filter((r) => r.date);
    if (valid.length > 1 && valid[0].date > valid.at(-1).date) out.reverse();
    let beginning = null, ending = null;
    const first = out.find((r) => r.balance != null && !r.invalid), last = [...out].reverse().find((r) => r.balance != null && !r.invalid);
    if (first && last && out.every((r) => r.invalid || r.balance != null)) {
      beginning = kind === "card" ? first.balance + first.amount : first.balance - first.amount;
      ending = last.balance;
    }
    return { rows: out, beginning, ending };
  }

  /* =====================================================================
     Sample statements (synthetic, fictional) for an account
     ===================================================================== */
  const NEW_VENDORS = {
    bank: [["FERNWAY PRINT CO 0412", 18640], ["COPPERLINE SOFTWARE SUBSCR", 6400], ["TIDEWATER COURIERS INV 2231", 4275], ["LARKSPUR CATERING CO", 31820],
      ["QUARTZITE CLOUD HOSTING", 21100], ["MARIGOLD LEGAL LLP", 65000], ["BRIGHTLINE UTILITIES AUTOPAY", 13862], ["HARBORVIEW INSURANCE PREMIUM", 27410], ["OAKMOSS OFFICE SUPPLY", 5219]],
    card: [["SALTGRASS COFFEE #14", 785], ["ORIEL FONTS ANNUAL LICENSE", 9600], ["KITEWING AIRLINES FARE", 41230], ["RIDGEBACK RIDESHARE TRIP", 2340], ["MOSAIC PRINT LAB", 5816],
      ["CASCADE OFFICE SUPPLY", 3748], ["TERN HOTELS PORTLAND", 28954], ["QUARTZITE CLOUD HOSTING", 4412], ["SALTGRASS COFFEE #14", 1095], ["LANTERN WORKSHOP CO COURSE", 14900]],
  };
  /** Builds a CSV statement after the account's latest entry, with planted cases when real targets exist. */
  function sampleStatement(acct) {
    const co = S().company();
    const today = U.today();
    const cls = classOf(acct.kind) === "card" ? "card" : "bank";
    const own = S().entries().filter((e) => e.kind === "bank" && e.accountId === acct.id).sort((a, b) => a.date.localeCompare(b.date));
    const latest = own.at(-1)?.date || null;
    const op = openingOf(acct);
    let start = latest || (op ? U.addDays(op.date, 1) : co.booksStart || U.addDays(today, -30));
    // Recent activity (e.g. a Mercury sync yesterday): use the last 30 days so the sample has room.
    if (latest && U.daysBetween(latest, today) < 14) { const m30 = U.addDays(today, -30); start = co.booksStart && co.booksStart > m30 ? co.booksStart : m30; }
    const lock = lockDate(co);
    if (lock && lock >= (co.booksStart || "0000") && U.daysBetween(lock, today) <= 60 && lock < start) start = lock;
    if (start > today) start = today;
    let end = latest ? U.addDays(latest, 1) : start;
    end = U.addDays(start, 30) > end ? U.addDays(start, 30) : end;
    if (end > today) end = today;
    const span = Math.max(1, U.daysBetween(start, end));
    const seed = hashStr(acct.id) + S().batches().length * 97;
    const r = U.rng(seed);
    const dayAt = (f) => U.addDays(start, Math.min(span, Math.max(0, Math.round(f * span))));
    const rows = [];
    const add = (date, desc, amount, tag) => rows.push({ date, desc, amount, tag });
    const usedAmounts = (date, amt) => S().entries().some((e) => e.accountId === acct.id && Math.abs(U.daysBetween(e.date, date)) <= 3 && e.amount === amt);
    const unique = (date, amt) => { let a = amt; let guard = 0; while ((usedAmounts(date, a) || rows.some((x) => x.amount === a && Math.abs(U.daysBetween(x.date, date)) <= 3)) && guard++ < 50) a -= 7; return a; };

    // 1. Exact duplicate: the latest entry, because exports overlap by a day.
    const lastE = own.filter((e) => e.date >= start).at(-1);
    if (lastE) add(lastE.date, lastE.desc, lastE.amount, "dup");
    // 2. Held: a row dated in the closed month (only when the window reaches it).
    if (lock && start <= lock) add(lock, cls === "card" ? "HARBOR PRINT SHOP" : "QUILLFEATHER STATIONERY", unique(lock, cls === "card" ? -6418 : -11250), "held");
    // 3. Probable duplicate: same amount as an existing entry, a day later, slightly different text.
    const cand = own.filter((e) => e !== lastE && e.date > (lock || "0000") && e.date >= start && U.addDays(e.date, 1) <= end && e.amount < 0).at(-1);
    if (cand) add(U.addDays(cand.date, 1), `${cand.desc} ${cls === "card" ? "OAKLAND CA" : "REF 88214"}`, cand.amount, "possible");
    // 4. Transfer leg: a card payment that matches an existing bank payment with no card side yet.
    if (cls === "card") {
      const bankIds = new Set(S().accounts().filter((a) => classOf(a.kind) === "bank").map((a) => a.id));
      const pay = S().entries().filter((e) => bankIds.has(e.accountId) && e.amount < 0 && !e.transferId && e.date >= start && e.date < end && !isHeldDate(co, U.addDays(e.date, 1))
        && (/CARD (PAYMENT|PMT)|CREDIT CARD|CARD AUTOPAY/i.test(e.desc) || (acct.institution && e.desc.toUpperCase().includes(acct.institution.toUpperCase()))) && !S().entries().some((x) => x.accountId === acct.id && x.amount === -e.amount && Math.abs(U.daysBetween(x.date, e.date)) <= 6)).at(-1);
      if (pay) add(U.addDays(pay.date, 1), "PAYMENT RECEIVED - THANK YOU", -pay.amount, "transfer");
    } else {
      const card = S().accounts().find((a) => a.kind === "creditCard");
      if (card) { const d = dayAt(0.55); add(d, `${(card.institution || card.name).toUpperCase()} CARD PAYMENT`, unique(d, -(140000 + Math.round(r() * 120000))), "cardpay"); }
    }
    // 5. Known vendors (rules or vendor memory will recognise them).
    const known = [...new Map(own.filter((e) => e.amount < 0 && e.payee && !e.transferId && !/PAYMENT|TRANSFER/i.test(e.desc)).reverse().map((e) => [e.payee, e])).values()].slice(0, 3);
    known.forEach((e, i) => { const d = dayAt(0.15 + i * 0.3 + r() * 0.1); add(d, e.desc, unique(d, Math.round(e.amount * (0.92 + r() * 0.16)))); });
    // 6. Money in.
    if (cls === "bank") {
      const cu = S().customers()[Math.floor(r() * Math.max(1, S().customers().length))];
      const d = dayAt(0.35);
      add(d, cu ? `${cu.name.toUpperCase().replace(/[^A-Z0-9 ]/g, "")} ACH PMT` : "ALDER AND PINE ACH CREDIT", unique(d, 385000 + Math.round(r() * 300000)));
      if (acct.kind === "savings") add(end, "INTEREST PAYMENT", unique(end, 1200 + Math.round(r() * 900)));
    }
    // 7. New vendors spread across the window.
    const pool = NEW_VENDORS[cls];
    const count = Math.min(pool.length, Math.max(6, Math.round(span / 4)));
    for (let i = 0; i < count; i++) {
      const [desc, cents] = pool[(i + (seed % pool.length)) % pool.length];
      const d = dayAt((i + 0.5) / count);
      add(d, desc, unique(d, -Math.round(cents * (0.9 + r() * 0.2))));
    }
    rows.sort((a, b) => a.date.localeCompare(b.date));
    // Balances: beginning = books at start − 1, so continuity holds.
    const beginning = MB.ledger.accountBalance(acct.id, U.addDays(start, -1));
    let run = beginning;
    const csvRows = rows.map((x) => { run += cls === "card" ? -x.amount : x.amount; return { ...x, bal: run }; });
    const ending = run;
    const dmy = (iso) => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
    const q = (s) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    let text;
    if (cls === "card") text = ["Transaction Date,Description,Amount", ...csvRows.map((x) => `${x.date},${q(x.desc)},${(-x.amount / 100).toFixed(2)}`)].join("\n");
    else text = ["Date,Description,Money out,Money in,Balance", ...csvRows.map((x) => `${dmy(x.date)},${q(x.desc)},${x.amount < 0 ? (-x.amount / 100).toFixed(2) : ""},${x.amount > 0 ? (x.amount / 100).toFixed(2) : ""},${(x.bal / 100).toFixed(2)}`)].join("\n");
    const slug = (acct.institution || acct.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    return { text, file: `${slug}-${acct.mask || "statement"}-${end}.csv`, beginning, ending, start, end };
  }

  /* =====================================================================
     Staging + analysis
     ===================================================================== */
  const norm = (s) => S().norm(s);
  const tokens = (s) => new Set(norm(s).replace(/\b\d+\b/g, " ").split(" ").filter((w) => w.length > 1));
  function similarity(a, b) {
    const A = tokens(a), B = tokens(b);
    if (!A.size || !B.size) return 0;
    let n = 0; for (const t of A) if (B.has(t)) n++;
    return n / (A.size + B.size - n);
  }
  const looksPayment = (row, acct) => (classOf(acct.kind) === "card" ? row.amount > 0 && /PAYMENT|THANK YOU|AUTOPAY|AUTO PAY/i.test(row.desc)
    : row.amount < 0 && S().accounts().some((a) => a.kind === "creditCard" && (/(CARD|CREDIT)\b.*\b(PAYMENT|PMT|AUTOPAY)|\b(PAYMENT|PMT)\b.*\bCARD/i.test(row.desc)
      || (a.institution && new RegExp(`${a.institution.replace(/[^A-Za-z ]/g, "")}.*(PAYMENT|PMT|AUTOPAY)`, "i").test(row.desc)))));
  const CLEARING = { card: "l_19300", own: "l_19000" };

  /** Classify each row against the books. Keeps decisions when the match is unchanged. */
  function analyze(b) {
    const co = S().company();
    const acct = S().account(b.accountId);
    if (!acct) return b;
    const existing = S().entries().filter((e) => e.kind === "bank" && e.accountId === acct.id && e.batchId !== b.id);
    const fp = (x) => `${x.date}|${x.amount}|${norm(x.desc)}`;
    const pool = new Map();
    existing.forEach((e) => { const k = fp(e); (pool.get(k) || pool.set(k, []).get(k)).push(e); });
    const usedPossible = new Set(), usedTransfer = new Set();
    const others = S().entries().filter((e) => e.kind === "bank" && e.accountId && e.accountId !== acct.id && !e.transferId);
    const dupOf = new Map(); // exact duplicates first, so a near match can't steal their entry
    for (const r of b.rows) { if (r.invalid || r.excluded) continue; const hit = pool.get(fp(r)); if (hit?.length) { const e = hit.shift(); dupOf.set(r.id, e.id); usedPossible.add(e.id); } }
    for (const r of b.rows) {
      const prev = { status: r.status, match: r.matchId };
      r.status = "new"; r.matchId = null; r.transfer = null;
      if (r.invalid) { r.status = "invalid"; continue; }
      if (r.excluded) { r.status = "excluded"; }
      if (!r.excluded && dupOf.has(r.id)) { r.status = "dup"; r.matchId = dupOf.get(r.id); }
      else if (!r.excluded && isHeldDate(co, r.date)) r.status = "held";
      else if (!r.excluded) {
        const cands = existing.filter((e) => !usedPossible.has(e.id) && e.amount === r.amount && fp(e) !== fp(r)).map((e) => ({ e, d: Math.abs(U.daysBetween(e.date, r.date)), s: similarity(e.desc, r.desc) }))
          .filter((x) => x.d <= 1 || (x.d <= 3 && x.s >= 0.5)).sort((a, b2) => a.d - b2.d || b2.s - a.s);
        if (cands.length) { r.status = "possible"; r.matchId = cands[0].e.id; usedPossible.add(cands[0].e.id); }
        else {
          const t = others.filter((e) => !usedTransfer.has(e.id) && e.amount === -r.amount && Math.abs(U.daysBetween(e.date, r.date)) <= 6)
            .map((e) => {
              const other = S().account(e.accountId);
              const cat = S().categoryOf(e).ledger;
              const ok = /PAYMENT|TRANSFER|AUTOPAY|THANK YOU/i.test(`${e.desc} ${r.desc}`) || ["19000", "19300", "21000"].includes(cat?.code) || cat?.subtype === "uncategorized";
              return ok && other ? { e, other, cat, d: Math.abs(U.daysBetween(e.date, r.date)) } : null;
            }).filter(Boolean).sort((a, c) => a.d - c.d)[0];
          if (t) {
            const cardSide = acct.kind === "creditCard" || t.other.kind === "creditCard";
            const clearing = cardSide ? CLEARING.card : CLEARING.own;
            const needsMove = t.cat && t.cat.id !== clearing && (t.cat.code === "21000" || t.cat.subtype === "uncategorized" || t.cat.code === "19000" || t.cat.code === "19300");
            r.status = "transfer"; r.matchId = t.e.id; usedTransfer.add(t.e.id);
            r.transfer = { entryId: t.e.id, accountId: t.other.id, clearing, from: needsMove ? t.cat.id : null, locked: S().isLocked(t.e.date) };
          }
        }
      }
      if (prev.match !== r.matchId || prev.status !== r.status) r.decision = null;
    }
    return b;
  }

  function stageBatch({ acct, kind, file, source, grid, mapping, built, beginning, ending, balancesFrom, parseError, readBy }) {
    const b = { id: U.uid("b"), accountId: acct.id, kind, file, source, status: "staged", createdAt: new Date().toISOString(),
      rows: built?.rows || [], beginning: beginning ?? built?.beginning ?? null, ending: ending ?? built?.ending ?? null,
      balancesFrom: balancesFrom || (built?.beginning != null ? "file" : null), mapping: mapping || null, grid: grid ? grid.slice(0, 1500) : null,
      groups: {}, parseError: parseError || null, readBy: readBy || null, counts: null, tiesOut: false };
    analyze(b);
    S().mutate(`Staged import ${file}`, (data) => { data.batches.push(b); }, { undoable: false });
    return b;
  }
  const batchById = (id) => S().batches().find((x) => x.id === id);
  /** Edit a staged batch quietly (no re-render); fn gets the live batch. */
  function editBatch(id, fn) {
    return quietSave((data) => { const b = data.batches.find((x) => x.id === id); if (b) { fn(b); analyze(b); } return b; });
  }

  /* ---- Tie-out ------------------------------------------------------ */
  function tieOut(b) {
    const acct = S().account(b.accountId);
    const owed = isOwed(acct);
    const rows = b.rows.filter((r) => !r.excluded && !r.invalid);
    const sum = U.sum(rows, (r) => r.amount);
    const computed = b.beginning == null ? null : owed ? b.beginning - sum : b.beginning + sum;
    const ok = computed != null && b.ending != null && computed === b.ending;
    let firstDiff = null;
    if (!ok && b.beginning != null && rows.some((r) => r.balance != null)) {
      let run = b.beginning;
      for (const r of rows) { run = owed ? run - r.amount : run + r.amount; if (r.balance != null && r.balance !== run) { firstDiff = r; break; } }
    }
    return { owed, sum, computed, ok, off: computed != null && b.ending != null ? b.ending - computed : null, firstDiff, count: rows.length };
  }
  function plan(b) {
    const out = { post: [], dup: [], held: [], transfers: [], undecided: [], excluded: [], invalid: [] };
    for (const r of b.rows) {
      if (r.excluded) { out.excluded.push(r); continue; }
      if (r.status === "invalid") { out.invalid.push(r); continue; }
      if (r.status === "dup") { out.dup.push(r); continue; }
      if (r.status === "held") { out.held.push(r); continue; }
      if (r.status === "possible") { if (!r.decision) out.undecided.push(r); else if (r.decision === "skip") out.dup.push(r); else out.post.push(r); continue; }
      if (r.status === "transfer") { if (!r.decision) out.undecided.push(r); else { out.post.push(r); if (r.decision === "confirm") out.transfers.push(r); } continue; }
      out.post.push(r);
    }
    return out;
  }
  function blockers(b) {
    const t = tieOut(b), p = plan(b), out = [];
    if (b.parseError || !b.rows.length) out.push({ code: "PARSE_FAILED", text: b.parseError ? "We couldn't read this file yet. Read it with AI, or upload a CSV export instead." : "This file has no transactions we can read." });
    else if (p.invalid.length) out.push({ code: "PARSE_FAILED", text: `${plural(p.invalid.length, "row")} can't be read. Edit ${p.invalid.length === 1 ? "it" : "them"} or exclude ${p.invalid.length === 1 ? "it" : "them"}.` });
    if (!b.parseError && b.rows.length && (b.beginning == null || b.ending == null)) out.push({ code: "NEEDS_BALANCES", text: `Add the statement's beginning and ending ${t.owed ? "amounts owed" : "balances"} so we can check the total.` });
    else if (!b.parseError && b.rows.length && !t.ok) out.push({ code: "NOT_TIED_OUT", text: `The statement doesn't tie out yet: it's off by ${money(Math.abs(t.off))}. Check the balances, then edit, add or exclude rows.` });
    if (p.undecided.length) out.push({ code: "UNDECIDED_ROWS", text: `Decide on ${plural(p.undecided.length, "row")} under Needs your decision.` });
    return out;
  }

  /* ---- Payee groups -------------------------------------------------- */
  function groupsOf(b) {
    const acct = S().account(b.accountId);
    const p = plan(b);
    const rows = p.post.filter((r) => !(r.status === "transfer" && r.decision === "confirm"));
    const by = U.groupBy(rows, (r) => r.payee);
    return Object.entries(by).map(([payee, list]) => {
      const sample = { ...list[0], accountId: acct.id, id: null };
      const rule = S().ruleFor(sample);
      const g = b.groups[payee] || {};
      const pay = list.every((r) => looksPayment(r, acct));
      return { payee, rows: list, total: U.sum(list, (r) => r.amount), rule, pick: g, cardPayment: pay && !g.ledgerId && !rule };
    }).sort((a, c) => Math.abs(c.total) - Math.abs(a.total));
  }

  /* ---- Posting -------------------------------------------------------- */
  function entryFrom(acct, r, batchId, source) {
    return { id: U.uid("e"), kind: "bank", date: r.date, accountId: acct.id, amount: r.amount, payee: r.payee, desc: r.desc,
      lines: [{ ledgerId: acct.ledgerId, amount: r.amount }, { ledgerId: r.amount > 0 ? "l_43600" : "l_59900", amount: -r.amount }],
      method: "uncategorized", confidence: null, why: null, reviewed: false, suggestion: null, memo: "", tags: [], receiptIds: [], source, batchId, transferId: null, comments: [], createdAt: new Date().toISOString() };
  }
  const setCat = (e, ledgerId) => { e.lines = [{ ledgerId: e.lines[0].ledgerId, amount: e.amount }, { ledgerId, amount: -e.amount }]; };
  /** Without a provider on, keep only rule and vendor-memory suggestions (AI is never on until the user turns it on). */
  function scrubAI(list) {
    if (MB.ai.anyOn()) return;
    list.forEach((e) => { if (e.suggestion && !["Rule", "Vendor memory", "Invoice match"].includes(e.suggestion.by)) e.suggestion = null; });
  }
  function postBatch(id) {
    const b0 = batchById(id);
    const p0 = plan(b0);
    const n = p0.post.length;
    const acct0 = S().account(b0.accountId);
    let result = null;
    S().act(`Posted import ${b0.file} (${plural(n, "transaction")})`, (data, co) => {
      const b = data.batches.find((x) => x.id === id);
      const acct = data.accounts.find((a) => a.id === b.accountId);
      const bl = blockers(b);
      if (bl.length) S().fail(bl[0].code, bl[0].text);
      const p = plan(b);
      const groups = groupsOf(b);
      const counts = { posted: 0, duplicates: p.dup.length, transfers: 0, held: p.held.length, corrections: 0, repoints: 0, excluded: p.excluded.length, rules: 0, categorized: 0 };
      const firstOpen = firstOpenDay(co) || U.today();
      // Rules ticked in review come first, so this batch uses them.
      const ruleFor = {};
      for (const g of groups) {
        if (!g.pick.rule || !g.pick.ledgerId) continue;
        const term = norm(g.rows[0].desc).split(" ").filter((w) => !/^\d+$/.test(w)).slice(0, 2).join(" ");
        const rl = { id: U.uid("r"), name: g.payee, contains: [term], direction: g.total < 0 ? "out" : "in", accountId: null, min: null, max: null, ledgerId: g.pick.ledgerId,
          priority: (Math.max(0, ...data.rules.map((x) => x.priority || 0)) + 1), enabled: true, hits: g.rows.length, lastApplied: g.rows.at(-1).date, createdFrom: "import" };
        data.rules.push(rl); ruleFor[g.payee] = rl; counts.rules++;
      }
      const fresh = [];
      const src = b.source === "pdf" ? "pdf" : "csv";
      for (const r of p.post) {
        const e = entryFrom(acct, r, b.id, src);
        if (r.status === "transfer" && r.decision === "confirm") {
          const other = data.entries.find((x) => x.id === r.transfer.entryId);
          const otherAcct = data.accounts.find((a) => a.id === r.transfer.accountId);
          const tid = U.uid("tr");
          setCat(e, r.transfer.clearing);
          e.method = "matched"; e.transferId = tid; e.confidence = 1;
          e.why = { text: `Matched to ${otherAcct.name} on ${U.fmtDate(other.date)} (${money(Math.abs(other.amount))}).` };
          if (r.transfer.from && other) {
            const fromL = S().ledger(r.transfer.from);
            if (S().isLocked(other.date)) {
              const line = other.lines.find((ln) => ln.ledgerId === r.transfer.from);
              const je = { id: U.uid("je"), kind: "correction", date: firstOpen, desc: `Move ${U.fmtDate(other.date, { year: true })} ${other.desc} to ${S().ledger(r.transfer.clearing).name}`, payee: "",
                memo: `Prior-period correction from import ${b.file}: move ${other.desc} from ${fromL.name} to ${S().ledger(r.transfer.clearing).name}.`, accountId: null, amount: 0,
                lines: [{ ledgerId: r.transfer.from, amount: -line.amount }, { ledgerId: r.transfer.clearing, amount: line.amount }], method: "manual", reviewed: true, number: data.nextJe++,
                correctsId: other.id, batchId: b.id, comments: [], createdAt: new Date().toISOString() };
              data.entries.push(je); other.correctedBy = je.id; counts.corrections++;
            } else {
              other.lines.forEach((ln) => { if (ln.ledgerId === r.transfer.from) ln.ledgerId = r.transfer.clearing; });
              other.method = "matched"; other.why = { text: `Matched to ${acct.name} on ${U.fmtDate(r.date)}. Moved from ${fromL.name} to ${S().ledger(r.transfer.clearing).name}.` };
              other.repointedBy = b.id; other.suggestion = null;
              counts.repoints++;
            }
          }
          if (other && !S().isLocked(other.date)) other.transferId = tid;
          counts.transfers++;
        } else {
          const g = groups.find((x) => x.payee === r.payee);
          const pick = g?.pick || {};
          if (ruleFor[r.payee]) {
            const rl = ruleFor[r.payee];
            setCat(e, rl.ledgerId); e.method = "rule"; e.confidence = 1; e.why = { text: `Rule: ${rl.name} (matched '${rl.contains[0]}')`, ruleId: rl.id };
            counts.categorized++;
          } else if (pick.ledgerId && pick.by === "you") {
            setCat(e, pick.ledgerId); e.method = "manual"; e.confidence = 1; e.why = { text: "You chose this category in import review." };
            counts.categorized++;
          } else if (pick.ledgerId && pick.by === "ai") {
            setCat(e, pick.ledgerId); e.method = "ai"; e.confidence = pick.confidence ?? 0.8; e.why = { text: `${pick.why || "Suggested"} (suggested by ${pick.provider} in import review)` };
          } else if (g?.cardPayment) {
            setCat(e, CLEARING.card); e.method = "auto"; e.why = { text: classOf(acct.kind) === "card" ? "Looks like a card payment. It waits in Credit Card Payments in Transit until the bank side arrives." : "Looks like a card payment. It waits in Credit Card Payments in Transit until the card statement arrives." };
          } else fresh.push(e);
        }
        data.entries.push(e);
        counts.posted++;
      }
      // Held rows the user chose to post as corrections.
      for (const r of p.held) {
        if (r.heldAction !== "correct" || !r.correction?.ledgerId) continue;
        const date = r.correction.date || firstOpen;
        S().guardOpen(date, "The correction date");
        const led = S().ledger(r.correction.ledgerId);
        data.entries.push({ id: U.uid("je"), kind: "correction", date, desc: `Prior-period correction: ${r.desc}`, payee: r.payee,
          memo: `Prior-period correction for ${U.fmtDate(r.date, { year: true })} ${r.desc} (${money(r.amount)}) from import ${b.file}.${r.correction.note ? ` ${r.correction.note}` : ""}`,
          accountId: null, amount: 0, lines: [{ ledgerId: acct.ledgerId, amount: r.amount }, { ledgerId: led.id, amount: -r.amount }], method: "manual", reviewed: true, number: data.nextJe++,
          correctsId: null, batchId: b.id, comments: [], createdAt: new Date().toISOString() });
        counts.corrections++;
      }
      MB.ai.autoCategorize(data, fresh);
      scrubAI(fresh);
      b.status = "posted"; b.postedAt = new Date().toISOString(); b.counts = counts; b.tiesOut = true;
      b.grid = null; // the raw file isn't needed once posted; keeps storage small
      acct.lastImport = U.today();
      result = counts;
    }, `Posted ${plural(n, "transaction")} to ${acct0.name}`);
    return result;
  }
  function discardBatch(id, then) {
    const b = batchById(id);
    S().act(`Discarded import ${b.file}`, (data) => { const x = data.batches.find((y) => y.id === id); x.status = "discarded"; x.discardedAt = new Date().toISOString(); x.grid = null; }, `Discarded ${b.file}`);
    then?.();
  }
  function summaryText(c) {
    const parts = [`Posted ${c.posted}`];
    if (c.duplicates) parts.push(`skipped ${plural(c.duplicates, "duplicate")}`);
    if (c.transfers) parts.push(`${plural(c.transfers, "transfer")} matched`);
    if (c.repoints) parts.push(`${plural(c.repoints, "earlier payment")} moved to Credit Card Payments in Transit`);
    if (c.corrections) parts.push(`${plural(c.corrections, "correcting entry", "correcting entries")} posted`);
    if (c.held) parts.push(`${c.held} held for a closed period`);
    if (c.rules) parts.push(`${plural(c.rules, "rule")} created`);
    return parts.join(" · ");
  }

  /* =====================================================================
     Mercury (onboarding): token steps, account mapping, first sync
     ===================================================================== */
  const SYNC_VENDORS = [
    ["HARBOR COWORKING MEMBERSHIP", -45000, "Harbor Coworking"], ["NORTHWIND CLOUD SUBSCR", -8900, "Northwind Cloud"], ["ORBIT PAYROLL NET+TAX", -612000, "Orbit Payroll"],
    ["KESTREL INSURANCE PREMIUM", -31000, "Kestrel Insurance"], ["LUMENET FIBER INTERNET", -9500, "Lumenet Fiber"], ["OUTGOING WIRE FEE", -1500, "Mercury"],
    ["CORNER BISTRO", -6240, "Corner Bistro"], ["STRIPE PAYOUT", 284500, "Stripe"], ["BRIGHTWATER CO ACH PMT", 520000, "Brightwater Co."], ["PAGEWISE DOCS", -2400, "Pagewise Docs"],
    ["TANDEM TRAVEL AIRFARE", -48820, "Tandem Travel"], ["BLUEBIRD OFFICE SUPPLY", -4318, "Bluebird Office Supply"], ["CLOUDLINE HOSTING PRO", -56000, "Cloudline Hosting"],
  ];
  function mercuryAccountsFor(co) {
    const base = hashStr(co.id);
    const m = (k) => String(1000 + ((base >> k) % 9000)).slice(-4);
    return [{ id: "m1", name: "Mercury Checking", kind: "checking", mask: m(1) }, { id: "m2", name: "Mercury Savings", kind: "savings", mask: m(5) }, { id: "m3", name: "Mercury Credit", kind: "creditCard", mask: m(9) }];
  }
  function firstSync(mapping, daily) {
    const co = S().company();
    return S().mutate("Ran the first Mercury sync", (data) => {
      const counts = { posted: 0, auto: 0, suggested: 0, paused: [] };
      const fresh = [];
      const r = U.rng(hashStr(co.id) + 3);
      for (const ma of data.mercury.accounts) {
        const target = mapping[ma.id];
        ma.mapsTo = null; ma.status = "Not synced";
        if (!target || target === "none") continue;
        let acct = target === "new" ? null : data.accounts.find((a) => a.id === target);
        if (!acct) acct = addAccountTo(data, { name: ma.name, kind: ma.kind, institution: "Mercury", mask: ma.mask, source: "mercury" });
        acct.source = "mercury";
        ma.mapsTo = acct.id;
        if (ma.kind === "creditCard") { ma.status = "Paused: card sign"; counts.paused.push(acct.name); continue; }
        ma.status = "Synced";
        const list = ma.kind === "savings" ? [["INTEREST PAYMENT", 1640, "Mercury Savings"]] : SYNC_VENDORS;
        const n = ma.kind === "savings" ? 2 : 20;
        const batchId = U.uid("b");
        let made = 0;
        for (let i = 0; i < n; i++) {
          const [desc, cents, payee] = list[i % list.length];
          const date = ma.kind === "savings" ? U.endOfMonth(U.addMonths(U.monthKey(U.today()), -1 - i)) : U.addDays(U.today(), -1 - Math.round((i / n) * 58 + r() * 2));
          if (isHeldDate(co, date) || date < (co.booksStart || "0000")) continue;
          const amount = Math.round(cents * (0.94 + r() * 0.12));
          if (data.entries.some((e) => e.accountId === acct.id && e.date === date && e.amount === amount)) continue;
          const e = entryFrom(acct, { date, amount, desc, payee }, batchId, "mercury");
          data.entries.push(e); fresh.push(e); made++;
        }
        data.batches.push({ id: batchId, accountId: acct.id, kind: classOf(acct.kind), file: `Mercury sync · ${U.fmtDate(U.today())}`, source: "mercury", status: "posted",
          postedAt: new Date().toISOString(), rows: [], counts: { posted: made, duplicates: 0, transfers: 0, held: 0 }, tiesOut: true });
        counts.posted += made;
      }
      const res = MB.ai.autoCategorize(data, fresh);
      scrubAI(fresh);
      counts.auto = res.auto; counts.suggested = fresh.filter((e) => e.suggestion).length;
      data.mercury.lastSync = `${U.today()}T09:58:00`;
      data.mercury.schedulerOn = !!daily;
      data.mercury.newSinceLast = counts.posted;
      data.mercury.firstSyncCounts = counts;
      return counts;
    });
  }

  /* ---- Mercury dialogs ------------------------------------------------ */
  const TOKEN_STEPS = [
    "In Mercury, open <b>Settings → API Tokens</b>.",
    "Create an API Token.",
    "Pick <b>Read Only</b>. You don't need an IP allowlist. Maslow Books never moves money or changes anything in Mercury.",
    "Copy the token. It starts with <code>secret-token:</code>.",
    "Paste it here.",
  ];
  function mercuryBlocked() {
    const co = S().company();
    if (co?.kind === "mirror") return "The Mercury mirror is read-only, so it can't connect to Mercury.";
    if (co?.kind === "demo") return "The demo business uses sample data and never syncs with Mercury.";
    return null;
  }
  /** Token → (mapping → first sync) dialog. purpose: "sync" | "fill". */
  function mercuryDialog({ purpose = "sync", onDone } = {}) {
    const blocked = mercuryBlocked();
    if (blocked) { UI().toast(blocked, { kind: "err" }); return; }
    const m = S().d().mercury;
    if (m.connected && purpose === "fill") { fillFromMercury(); return; }
    const d = UI().dialog({ title: "Connect Mercury", wide: true, onClose: () => { onDone?.(); setTimeout(() => MB.app.refresh(), 0); } });
    d.el.classList.add("ob-merc");
    const setBody = (...kids) => { d.body.innerHTML = ""; d.body.append(...kids); };
    const setFoot = (...kids) => { d.foot.innerHTML = ""; d.foot.append(...kids.filter(Boolean)); };
    if (m.connected && purpose === "sync") return mapStage();
    tokenStage();

    function tokenStage() {
      const pw = h("input.input", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: "secret-token:…", "aria-describedby": "obTokHint" });
      pw.value = ""; // never prefilled
      const err = h("span.error", { hidden: true, role: "alert" });
      const form = h("form.stack", { novalidate: true },
        h("p.muted", "If you bank with Mercury, connect it to bring transactions in every day."),
        h("ol.ob-token-steps", TOKEN_STEPS.map((s, i) => h("li", { style: { "--i": i } }, h("span.ob-token-n", String(i + 1)), h("span", { html: s })))),
        h("div.field", h("label", { for: "obTok" }, "Mercury API token"), Object.assign(pw, { id: "obTok" }), err,
          h("span.hint", { id: "obTokHint" }, "It's kept in your Mac's Keychain, never in your books. We only show its last 4 characters.")),
        UI().callout("info", "Mercury deletes a token that goes unused for 45 days.", "The daily sync keeps it in use."));
      const go = UI().btn("Connect", { kind: "primary", type: "submit", icon: "link" });
      go.setAttribute("form", "obTokForm"); form.id = "obTokForm";
      setBody(form);
      setFoot(UI().btn("Cancel", { kind: "ghost", onClick: () => d.close() }), go);
      setTimeout(() => pw.focus(), 60);
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        const v = pw.value.trim();
        const msg = !v ? "Paste your token first." : !/^secret-token:/.test(v) ? "That doesn't look like a Mercury token. It should start with secret-token:" : v.length < 24 ? "That token looks too short. Copy the whole token from Mercury." : null;
        err.hidden = !msg; err.textContent = msg || ""; pw.classList.toggle("invalid", !!msg);
        if (msg) { pw.focus(); return; }
        go.disabled = true; go.innerHTML = `<span class="imp-spin" aria-hidden="true"></span><span>Checking the token…</span>`;
        setTimeout(() => {
          const co = S().company();
          try {
            S().mutate("Connected Mercury", (data) => {
              data.mercury = { ...data.mercury, connected: true, org: co.legalName || co.name, tokenLast4: v.slice(-4), lastSync: data.mercury.lastSync || null,
                accounts: data.mercury.accounts?.length ? data.mercury.accounts : mercuryAccountsFor(co).map((a) => ({ ...a, mapsTo: null, status: "Needs mapping" })) };
            }, { silent: true });
          } catch (ex) { S().report(ex); d.close(); return; }
          pw.value = "";
          UI().toast(`Connected to Mercury · token ••••${v.slice(-4)}`);
          if (purpose === "fill") { d.close(); fillFromMercury(); } else mapStage();
        }, U.reduced() ? 50 : 900);
      });
    }

    function mapStage() {
      const mm = S().d().mercury;
      const accts = S().accounts();
      const sel = {};
      const rows = mm.accounts.map((ma) => {
        const same = accts.filter((a) => classOf(a.kind) === classOf(ma.kind));
        const exact = same.find((a) => a.mask === ma.mask) || same.find((a) => /mercury/i.test(a.institution) && a.kind === ma.kind);
        const opts = [...same.map((a) => ({ value: a.id, label: acctLabel(a) })), { value: "new", label: "Create a new account" }, { value: "none", label: "Don't sync" }];
        const s = UI().select(opts, ma.mapsTo || (exact ? exact.id : "new"), { "aria-label": `Maps to, for ${ma.name}` });
        sel[ma.id] = s;
        const byMask = exact && exact.mask === ma.mask;
        const status = h("span.chip", byMask ? "Matched by account number" : "Suggested");
        if (byMask) status.classList.add("ok");
        return h("tr", h("td", h("b", ma.name), h("div.faint.xs", KIND_LABEL[ma.kind])), h("td.num", mask4(ma.mask)), h("td", s), h("td", status));
      });
      const daily = h("input", { type: "checkbox", checked: true });
      setBody(h("div.stack",
        h("p", h("span.chip.ok", `Connected to ${mm.org} · token ••••${mm.tokenLast4}`)),
        h("p.muted", "Choose where each Mercury account's transactions go. Nothing posts until you run the first sync."),
        h("div.table-wrap", h("table.t.ob-map", h("thead", h("tr", h("th", "Mercury account"), h("th.num", "Last 4"), h("th", "Maps to"), h("th", "Status"))), h("tbody", rows))),
        h("label.check", daily, h("span", h("b", "Sync every day"), h("br"), h("small.muted", "Brings in new transactions each morning and keeps your token in use.")))));
      setFoot(UI().btn("Not now", { kind: "ghost", onClick: () => d.close() }), UI().btn("Run the first sync", { kind: "primary", icon: "sync", onClick: () => syncStage(Object.fromEntries(Object.entries(sel).map(([k, s]) => [k, s.value])), daily.checked) }));
    }

    function syncStage(mapping, daily) {
      const mm = S().d().mercury;
      const names = mm.accounts.filter((a) => mapping[a.id] !== "none").map((a) => a.name);
      const bar = h("div.progress", h("i", { style: { "--w": "4%" } }));
      const line = h("p.muted", { "aria-live": "polite" }, "Starting…");
      setBody(h("div.stack.ob-syncing", h("div.row", h("span.imp-spin.lg", { "aria-hidden": "true" }), h("b", "Bringing in the last 60 days")), bar, line));
      setFoot();
      let i = 0;
      const steps = [...names.map((n) => `Reading ${n}…`), "Applying your rules…", "Lining up suggestions…"];
      const tick = () => {
        if (!d.el.isConnected) return;
        if (i < steps.length) { line.textContent = steps[i]; bar.firstChild.style.setProperty("--w", `${Math.round(((i + 1) / (steps.length + 1)) * 100)}%`); i++; setTimeout(tick, U.reduced() ? 30 : 520); return; }
        let counts;
        try { counts = firstSync(mapping, daily); } catch (ex) { S().report(ex); d.close(); return; }
        bar.firstChild.style.setProperty("--w", "100%");
        doneStage(counts);
      };
      setTimeout(tick, 200);
    }

    function doneStage(c) {
      const card = S().accounts().find((a) => a.kind === "creditCard" && a.source === "mercury");
      const pausedBox = c.paused.length ? h("div.callout.warn", h("span", { html: icon("alert") }), h("div",
        h("b", `Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted for ${c.paused.join(", ")}.`),
        h("div.row.wrap", { style: { marginTop: "8px" } }, UI().btn("Check again", { sm: true, icon: "sync", onClick: (e) => {
          const b = e.currentTarget; b.disabled = true;
          setTimeout(() => { b.disabled = false; UI().toast("Still unconfirmed. Import one statement for this card so we can compare amounts."); }, U.reduced() ? 30 : 700);
        } }), card ? UI().btn("Import a card statement", { sm: true, kind: "ghost", icon: "upload", onClick: () => { d.close(); MB.app.go("import", { kind: "card", accountId: card.id, back: MB.app.current === "onboarding" ? "onboarding" : undefined }); } }) : null))) : null;
      setBody(h("div.stack.ob-sync-done",
        h("div.ob-sync-head", h("span.ob-mini-seal", { html: icon("check") }), h("div", h("h3", `Brought in ${plural(c.posted, "transaction")}`), h("p.muted", "They're waiting in your inbox. Nothing is final until you review it."))),
        h("dl.kv", h("dt", "Categorized by your rules"), h("dd.num", String(c.auto)), h("dt", "With a suggestion to check"), h("dd.num", String(c.suggested)), h("dt", "Needs a category"), h("dd.num", String(Math.max(0, c.posted - c.auto - c.suggested)))),
        pausedBox));
      setFoot(UI().btn("Done", { kind: "primary", onClick: () => { d.close(); MB.app.refresh(); } }));
    }
  }

  /** Fill from Mercury: a field-by-field table with a checkbox per row. */
  function fillFromMercury() {
    const co = S().company();
    const m = S().d().mercury;
    if (!m?.connected) { mercuryDialog({ purpose: "fill" }); return; }
    const legal = /\b(LLC|Inc\.?|Corp\.?|Co\.)$/i.test(co.legalName || co.name) ? (co.legalName || co.name) : `${co.name} LLC`;
    const from = { legalName: legal, ein: `••-•••${String(1000 + (hashStr(co.id) % 9000))}`, address: "1450 Larkin Street, Suite 300, San Francisco, CA 94109" };
    const LABEL = { legalName: "Legal name", ein: "EIN", address: "Address" };
    const draft = ob.step2 || draft2(co);
    const checks = {};
    const rows = Object.keys(from).map((k) => {
      const cur = k === "ein" ? (co.ein || "") : draft[k] || co[k] || "";
      const cb = h("input", { type: "checkbox", checked: cur !== from[k], "aria-label": `Use Mercury's ${LABEL[k].toLowerCase()}` });
      checks[k] = cb;
      return h("tr", h("td", cb), h("td", h("b", LABEL[k])), h("td.muted", cur || "—"), h("td", from[k]));
    });
    const rename = h("input", { type: "checkbox" });
    UI().dialog({
      title: "Fill from Mercury", wide: true,
      body: h("div.stack",
        h("p.muted", `From ${m.org} · token ••••${m.tokenLast4}. Tick what you want to use. The EIN stays masked.`),
        h("div.table-wrap", h("table.t", h("thead", h("tr", h("th", h("span.sr-only", "Use")), h("th", "Field"), h("th", "Current"), h("th", "From Mercury"))), h("tbody", rows))),
        legal !== co.name ? h("label.check", rename, h("span", `Also rename this business to “${legal}”`)) : null,
        h("div.ob-fill-yourself", h("b", "Fill these yourself"), h("span.muted", "Mercury doesn't provide legal structure, tax classification, formation state and date, NAICS code or registered states."))),
      foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn("Use these details", { kind: "primary", icon: "check", onClick: () => {
        const picked = Object.keys(from).filter((k) => checks[k].checked);
        if (!picked.length && !rename.checked) { api.close(); return; }
        // Update the draft first: the store change re-renders the form from it.
        picked.forEach((k) => { if (k !== "ein") draft[k] = from[k]; ob.filled.add(k); });
        api.close();
        S().act("Filled business details from Mercury", (data, c) => {
          picked.forEach((k) => { c[k] = from[k]; });
          if (rename.checked) c.name = legal;
        }, `Filled ${plural(picked.length, "field")} from Mercury`);
      } })),
    });
  }

  /* ---- Celebration ----------------------------------------------------- */
  function celebrate(co, then) {
    const pref = S().prefs().celebrate || "full";
    if (pref === "off") { UI().toast(`You're set up. ${co.name} is ready.`); then(); return; }
    const full = pref === "full" && animOK();
    const motes = full ? Array.from({ length: 26 }, (_, i) => h("i", { style: { "--x": `${(i * 37) % 100}%`, "--d": `${(i * 53) % 1400}ms`, "--s": `${4 + (i % 4) * 2}px`, "--h": `${30 + ((i * 17) % 40)}vh` } })) : [];
    const go = UI().btn("Go to Today", { kind: "primary", icon: "arrow", onClick: () => finish() });
    const el = h("div.ob-done", { role: "dialog", "aria-modal": "true", "aria-label": "You're set up" },
      h("div.ob-motes", { "aria-hidden": "true" }, motes),
      h("div.ob-done-card",
        h("div.ob-seal", { html: `<svg viewBox="0 0 150 150" aria-hidden="true"><defs><linearGradient id="obSealGrad" x1="0" x2="1"><stop offset="0" stop-color="#f377b3"/><stop offset=".5" stop-color="#a9a1b0"/><stop offset="1" stop-color="#6dc4ad"/></linearGradient></defs><circle class="trk" cx="75" cy="75" r="68"/><circle class="r" cx="75" cy="75" r="68"/><path class="tick" d="M50 77 l17 17 l34 -38"/></svg>` }),
        h("h2", "You're set up"),
        h("p", `${co.name} is ready. Today shows what needs you first.`),
        go));
    document.body.append(el);
    setTimeout(() => go.focus({ preventScroll: true }), 50);
    let done = false;
    const t = setTimeout(finish, full ? 2600 : 1400);
    function finish() {
      if (done) return; done = true; clearTimeout(t);
      el.classList.add("out");
      setTimeout(() => el.remove(), U.reduced() ? 0 : 320);
      then();
    }
    el.addEventListener("keydown", (e) => { if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); finish(); } });
  }

  /* =====================================================================
     Welcome
     ===================================================================== */
  let lockupN = 0;
  function lockup(big) {
    // The rail's copy of the mark may sit in a hidden subtree, so give this one its own gradient id.
    const svg = MB.LOGO_SVG.replace(/mbLogoGrad/g, `obLogoGrad${++lockupN}`);
    return h(`div.ob-lockup${big ? ".big" : ""}`, h("span.ob-mark", { html: svg }), h("span.ob-word", "MASLOW"), h("span.ob-pipe", "|"), h("span.ob-ai", "AI"));
  }
  function backLinks() {
    const working = S().allCompanies().filter((c) => c.kind === "working");
    if (!working.length) return null;
    const open = (c) => U.transition(() => {
      if (S().state.demoMode) S().exitDemo();
      S().switchTo(c.id);
      MB.app.go(c.onboardedAt ? "today" : "onboarding");
    });
    return h("p.ob-back", h("span.faint", working.length === 1 ? "Or go back to " : "Or go back to one of your businesses: "),
      working.map((c, i) => [i ? h("span.faint", " · ") : null, h("button.link", { type: "button", onclick: () => open(c) }, c.onboardedAt ? c.name : `${c.name} (setting up)`)]));
  }
  function renderWelcome(view, params) {
    if (params.setup) return renderWizard(view, { co: null, step: 1, createMode: true });
    const root = h("div.ob-root.ob-welcome");
    const set = UI().btn("Set up your business", { kind: "primary", icon: "arrow", onClick: () => U.transition(() => MB.app.go("welcome", { setup: true })) });
    set.classList.add("lg");
    const demo = UI().btn("Explore the demo business", { icon: "eye", onClick: () => U.transition(() => {
      S().openDemo(); MB.app.go("today");
      UI().toast("Opened the demo business. Sample data only. Exit demo mode from the business menu.");
    }) });
    demo.classList.add("lg");
    const tile = (ic, t, s, i) => h("div.ob-tile.glass", { style: { "--i": i } }, h("span.ob-tile-ic", { html: icon(ic) }), h("div", h("b", t), h("small", s)));
    root.append(h("div.ob-halo", { "aria-hidden": "true" }),
      h("main.ob-hero",
        h("div.ob-in", { style: { "--i": 0 } }, lockup(true), h("span.ob-product", "Books")),
        h("h1.ob-in", { style: { "--i": 1 } }, "Welcome to Maslow Books"),
        h("p.ob-lede.ob-in", { style: { "--i": 2 } }, "Keep your business's books on this Mac: bring in your bank and card statements, and every number ties out before it lands."),
        h("div.ob-actions.ob-in", { style: { "--i": 3 } }, set, demo),
        h("div.ob-in", { style: { "--i": 4 } }, backLinks()),
        h("div.ob-tiles", tile("shield", "Statements tie out first", "Nothing posts until the balances add up.", 5),
          tile("rule", "Rules and AI suggest", "You decide. Every category shows why.", 6),
          tile("lock", "Close each month", "Closed months stay locked for your accountant.", 7))),
      h("p.ob-note.faint", "A prototype. All names and numbers are fictional."));
    view.append(root);
    setTimeout(() => $("h1", root)?.focus?.(), 0);
  }

  /* =====================================================================
     Onboarding wizard
     ===================================================================== */
  const STEPS = ["Business", "Details", "Accounts", "Data"];
  const ob = { companyId: undefined, step1: null, step2: null, acctKind: null, editing: null, filled: new Set(), lastStep: null, lastCo: null };
  function obSync(co) {
    const id = co?.id || null;
    if (ob.companyId !== id) { Object.assign(ob, { companyId: id, step1: null, step2: null, acctKind: null, editing: null, filled: new Set() }); }
  }
  function resumeStep(co) {
    if (!co) return 1;
    if (co.onboardingStep) return co.onboardingStep;
    return S().accounts().length ? 4 : 3;
  }
  function goStep(n) {
    const co = S().company();
    if (co && co.kind !== "mirror") quietSave((data, c) => { c.onboardingStep = n; });
    U.transition(() => MB.app.go("onboarding", { step: n }));
  }
  const draft1 = (co) => ({ name: co?.name || "", booksStart: co?.booksStart || `${U.today().slice(0, 4)}-01-01`, taxClass: co ? co.taxClass : null });
  const draft2 = (co) => ({ legalName: co.legalName || co.name, dba: co.dba || "", structure: co.structure || "", taxClass: co.taxClass || "unknown", einNew: "",
    formationState: co.formationState || "", formedOn: co.formedOn || "", states: [...(co.states || [])], naics: co.naics || "", address: co.address || "" });

  function renderWizard(view, { co, step, createMode = false }) {
    obSync(createMode ? null : co);
    const root = h("div.ob-root.ob-wiz");
    const name = createMode ? (ob.step1?.name || "") : co?.name;
    const changed = ob.lastStep !== step || ob.lastCo !== (co?.id || null);
    ob.lastStep = step; ob.lastCo = co?.id || null;
    const others = S().allCompanies().filter((c) => c.kind === "working" && c.onboardedAt && c.id !== co?.id);
    const side = h("aside.ob-side",
      lockup(false),
      h("div.ob-side-title", h("small.faint", "Setting up"), h("b", name || "Your business")),
      h("p.ob-stepno", { "aria-live": "polite" }, `Step ${step} of 4`),
      h("ol.ob-steps", { "aria-label": "Setup progress" }, STEPS.map((s, i) => {
        const n = i + 1, st = n < step ? "done" : n === step ? "now" : "todo";
        const can = !createMode && co && n !== step && (n < step || n <= resumeStep(co) || S().accounts().length || n === 2);
        const inner = [h("span.ob-dot", { html: st === "done" ? icon("check") : String(n) }), h("span", s)];
        return h(`li.is-${st}`, { "aria-current": st === "now" ? "step" : null }, can ? h("button", { type: "button", onclick: () => goStep(n) }, inner) : h("span.ob-step-static", inner));
      })),
      h("div.ob-side-foot",
        others.length && !createMode ? h("button.link", { type: "button", onclick: () => U.transition(() => { S().switchTo(others[0].id); MB.app.go("today"); }) }, `Switch to ${others[0].name}`) : null,
        createMode ? h("button.link", { type: "button", onclick: () => U.transition(() => MB.app.go("welcome")) }, "Back to welcome") : null,
        co?.onboardedAt ? h("button.link", { type: "button", onclick: () => MB.app.go("today") }, "Back to Today") : null));
    const card = h("section.ob-card.data", { "aria-labelledby": "obStepHead" });
    const body = step === 1 ? step1(co, createMode) : step === 2 ? step2(co) : step === 3 ? step3(co) : step4(co);
    card.append(body);
    root.append(h("div.ob-halo.soft", { "aria-hidden": "true" }), h("div.ob-wizard", side, h("main.ob-main", { class: changed ? "is-new" : "" }, card)));
    view.append(root);
    // Focus the step heading on a new step, or when a re-render dropped focus.
    setTimeout(() => { const a = document.activeElement; if (changed || !a || a === document.body || !a.isConnected) $("#obStepHead", root)?.focus({ preventScroll: true }); }, 30);
    if (ob.filled.size) setTimeout(() => ob.filled.clear(), 1600);
  }
  function stepHead(title, sub, extra) {
    return h("header.ob-step-head", h("div", h("h2", { id: "obStepHead", tabindex: "-1" }, title), sub ? h("p", sub) : null), extra || null);
  }
  function errSpan() { return h("span.error", { hidden: true, role: "alert" }); }
  function showErr(span, ctl, msg) {
    span.hidden = !msg; span.textContent = msg || "";
    if (ctl) { ctl.classList?.toggle("invalid", !!msg); if (msg) ctl.setAttribute?.("aria-invalid", "true"); else ctl.removeAttribute?.("aria-invalid"); }
  }
  function footer(...kids) { return h("footer.ob-foot", ...kids.filter(Boolean)); }

  /* ---- Step 1 --------------------------------------------------------- */
  function step1(co, createMode) {
    const d = ob.step1 || (ob.step1 = draft1(createMode ? null : co));
    const name = UI().input({ value: d.name, placeholder: "e.g. Juniper Ceramics", autocomplete: "organization", id: "obName" });
    const start = UI().input({ type: "date", value: d.booksStart, max: U.today(), id: "obStart" });
    name.addEventListener("input", () => { d.name = name.value; const t = $(".ob-side-title b"); if (t) t.textContent = name.value.trim() || "Your business"; });
    start.addEventListener("input", () => { d.booksStart = start.value; });
    const eName = errSpan(), eStart = errSpan(), eTax = errSpan();
    const radios = h("div.radio-cards.ob-tax", { role: "radiogroup", "aria-labelledby": "obTaxLabel" }, MB.chart.TAX_CLASSES.map(([k, label]) => {
      const [, t, form] = label.match(/^(.*?)(?: \((.*)\))?$/);
      const r = h("input", { type: "radio", name: "obTax", value: k, checked: d.taxClass === k });
      r.addEventListener("change", () => { d.taxClass = k; showErr(eTax, null, ""); });
      return h("label.radio-card", r, h("span", h("b", t), h("small", form ? `Files ${form}` : "Pick later. Your accountant can tell you.")));
    }));
    const form = h("form.ob-form", { novalidate: true },
      stepHead(createMode ? "Let's set up your business" : "The business", "Three things to start the books. You can change them later in Settings."),
      h("div.stack",
        h("div.field", h("label", { for: "obName" }, "Business name"), name, eName),
        h("div.field", h("label", { for: "obStart" }, "Books start date"), start, h("span.hint", "The first day you want these books to cover"), eStart),
        h("div.field", h("span.label", { id: "obTaxLabel" }, "Tax classification"), radios, eTax)),
      footer(h("span.spacer"), h("small.faint.ob-enter", "Press Enter to continue"), UI().btn(createMode ? "Create the business" : "Save and continue", { kind: "primary", type: "submit", icon: "arrow" })));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      d.name = name.value.trim(); d.booksStart = start.value;
      let bad = null;
      showErr(eName, name, ""); showErr(eStart, start, ""); showErr(eTax, null, "");
      if (!d.name) { showErr(eName, name, "Enter the business's name."); bad = bad || name; }
      else if (createMode && S().allCompanies().some((c) => c.kind === "working" && c.name.toLowerCase() === d.name.toLowerCase())) { showErr(eName, name, `You already have a business called ${d.name}. Use a different name.`); bad = bad || name; }
      if (!d.booksStart) { showErr(eStart, start, "Pick the first day these books cover."); bad = bad || start; }
      else if (d.booksStart > U.today()) { showErr(eStart, start, "The start date can't be in the future."); bad = bad || start; }
      else if (d.booksStart < "2000-01-01") { showErr(eStart, start, "Pick a date after 2000."); bad = bad || start; }
      if (!d.taxClass) { showErr(eTax, null, "Pick one, or choose Not sure yet."); bad = bad || $("input", radios); }
      if (bad) { bad.focus(); return; }
      if (createMode) {
        const c = S().createCompany({ name: d.name, booksStart: d.booksStart, taxClass: d.taxClass });
        quietSave((data, x) => { x.legalName = d.name; x.onboardingStep = 2; });
        ob.companyId = c.id; ob.step1 = null;
        MB.app.go("onboarding", { step: 2 });
        return;
      }
      try {
        S().mutate("Updated business details", (data, c) => {
          if (c.legalName === c.name) c.legalName = d.name;
          c.name = d.name; c.booksStart = d.booksStart; c.taxClass = d.taxClass; c.onboardingStep = Math.max(2, c.onboardingStep || 2);
        }, { silent: true });
      } catch (ex) { S().report(ex); return; }
      if (ob.step2) { ob.step2.taxClass = d.taxClass; }
      goStep(2);
    });
    return form;
  }

  /* ---- Step 2 --------------------------------------------------------- */
  const US_STATES = ["Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "District of Columbia", "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming"];
  const NAICS = [["541430", "Graphic design services"], ["541511", "Custom computer programming services"], ["541512", "Computer systems design services"], ["541611", "Administrative management consulting services"],
    ["541613", "Marketing consulting services"], ["541810", "Advertising agencies"], ["541820", "Public relations agencies"], ["541922", "Commercial photography"], ["541211", "Offices of certified public accountants"],
    ["541110", "Offices of lawyers"], ["541310", "Architectural services"], ["541330", "Engineering services"], ["611430", "Professional and management development training"],
    ["711510", "Independent artists, writers, and performers"], ["722330", "Mobile food services"], ["812990", "All other personal services"]];
  function step2(co) {
    const d = ob.step2 || (ob.step2 = draft2(co));
    const ro = S().isReadOnly();
    const bind = (ctl, key) => { ctl.addEventListener("input", () => { d[key] = ctl.value; }); ctl.addEventListener("change", () => { d[key] = ctl.value; }); if (ob.filled.has(key)) ctl.classList.add("ob-filled"); return ctl; };
    const legal = bind(UI().input({ value: d.legalName, id: "obLegal", autocomplete: "organization" }), "legalName");
    const dba = bind(UI().input({ value: d.dba, id: "obDba", placeholder: "Optional" }), "dba");
    const structure = bind(UI().select([{ value: "", label: "Choose…" }, ...MB.chart.LEGAL_STRUCTURES.map(([v, l]) => ({ value: v, label: l }))], d.structure, { id: "obStruct" }), "structure");
    const tax = bind(UI().select(MB.chart.TAX_CLASSES.map(([v, l]) => ({ value: v, label: l })), d.taxClass, { id: "obTaxSel" }), "taxClass");
    const ein = UI().input({ id: "obEin", value: d.einNew, inputmode: "numeric", autocomplete: "off", placeholder: co.ein ? `${co.ein} saved — type to replace` : "12-3456789" });
    if (ob.filled.has("ein")) ein.classList.add("ob-filled");
    ein.addEventListener("input", () => { const dg = ein.value.replace(/\D/g, "").slice(0, 9); ein.value = dg.length > 2 ? `${dg.slice(0, 2)}-${dg.slice(2)}` : dg; d.einNew = ein.value; });
    ein.addEventListener("blur", () => { ein.type = ein.value ? "password" : "text"; });
    ein.addEventListener("focus", () => { ein.type = "text"; });
    const fstate = bind(UI().select([{ value: "", label: "Choose…" }, ...US_STATES], d.formationState, { id: "obFState" }), "formationState");
    const formed = bind(UI().input({ type: "date", value: d.formedOn, max: U.today(), id: "obFormed" }), "formedOn");
    const naics = bind(UI().input({ value: d.naics, id: "obNaics", inputmode: "numeric", maxlength: "6", placeholder: "541430" }), "naics");
    const naicsName = h("span.hint", NAICS.find(([c]) => c === d.naics)?.[1] || "Six digits. Use Find a code if you're not sure.");
    naics.addEventListener("input", () => { naicsName.textContent = NAICS.find(([c]) => c === naics.value)?.[1] || "Six digits. Use Find a code if you're not sure."; });
    const find = UI().btn("Find a code", { sm: true, icon: "search", onClick: (e) => UI().picker(e.currentTarget, NAICS.map(([c, l]) => ({ id: c, label: l, hint: c })), {
      placeholder: "Search common codes", width: 360, onPick: (it) => { naics.value = it.id; d.naics = it.id; naicsName.textContent = it.label; naics.classList.add("ob-filled"); naics.focus(); } }) });
    const address = bind(h("textarea.textarea.ob-addr", { id: "obAddr", rows: 2, placeholder: "Street, city, state, ZIP" }, d.address), "address");
    const chips = h("div.row.wrap.ob-states");
    const drawStates = () => {
      chips.innerHTML = "";
      d.states.forEach((s) => chips.append(h("span.chip.ob-state", s, h("button", { type: "button", "aria-label": `Remove ${s}`, onclick: () => { d.states = d.states.filter((x) => x !== s); drawStates(); }, html: icon("x") }))));
      const add = UI().select([{ value: "", label: d.states.length ? "Add another state…" : "Add a state…" }, ...US_STATES.filter((s) => !d.states.includes(s))], "", { "aria-label": "Add a registered state" });
      add.addEventListener("change", () => { if (add.value) { d.states.push(add.value); drawStates(); $(".ob-states select")?.focus(); } });
      chips.append(add);
    };
    drawStates();
    const eLegal = errSpan(), eEin = errSpan(), eNaics = errSpan(), eFormed = errSpan();
    const m = S().d().mercury;
    const blocked = mercuryBlocked();
    const mercBtn = blocked ? null : m?.connected
      ? UI().btn("Fill from Mercury", { icon: "download", onClick: () => fillFromMercury() })
      : UI().btn("Connect Mercury first", { kind: "ghost", icon: "link", onClick: () => mercuryDialog({ purpose: "fill" }) });
    const mercHint = blocked || m?.connected ? null : h("small.faint", "Fill from Mercury appears once a token is saved.");
    const f = (label, ctl, err, opts = {}) => h(`div.field${opts.span2 ? ".span-2" : ""}`, h("label", { for: ctl.id }, label), ctl, opts.hint || null, err || null);
    const form = h("form.ob-form", { novalidate: true },
      stepHead("Business details", "Your accountant and the tax screens use these. Skip anything you don't have handy.", h("div.ob-head-actions", mercBtn, mercHint)),
      ro ? UI().callout("warn", "The Mercury mirror is read-only.", "Switch to your books to change details.") : null,
      h("div.form-grid",
        f("Legal name", legal, eLegal), f("Doing business as (DBA)", dba),
        f("Legal structure", structure), f("Tax classification", tax),
        f("EIN", ein, eEin, { hint: h("span.hint", "Stored masked. Only the last 4 digits are shown.") }), f("Formation state", fstate),
        f("Date formed", formed, eFormed),
        h("div.field", h("label", { for: "obNaics" }, "NAICS code"), h("div.row.ob-naics", naics, find), naicsName, eNaics),
        h("div.field.span-2", h("span.label", "Registered states"), chips, h("span.hint", "Where the business is registered to do business.")),
        f("Business address", address, null, { span2: true })),
      footer(UI().btn("Back", { kind: "ghost", icon: "back", onClick: () => goStep(1) }), h("span.spacer"),
        UI().btn("Skip for now", { kind: "ghost", onClick: () => goStep(3) }),
        UI().btn("Save and continue", { kind: "primary", type: "submit", icon: "arrow", disabled: ro })));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (ro) return;
      let bad = null;
      [[eLegal, legal], [eEin, ein], [eNaics, naics], [eFormed, formed]].forEach(([s, c]) => showErr(s, c, ""));
      if (!legal.value.trim()) { showErr(eLegal, legal, "Enter the legal name, or skip this step."); bad = bad || legal; }
      const dg = ein.value.replace(/\D/g, "");
      if (dg && dg.length !== 9) { showErr(eEin, ein, "An EIN has 9 digits, like 12-3456789."); bad = bad || ein; }
      if (naics.value && !/^\d{6}$/.test(naics.value)) { showErr(eNaics, naics, "NAICS codes have 6 digits. Use Find a code if you're not sure."); bad = bad || naics; }
      if (formed.value && formed.value > U.today()) { showErr(eFormed, formed, "The formation date can't be in the future."); bad = bad || formed; }
      if (bad) { ein.type = "text"; bad.focus(); return; }
      try {
        S().mutate("Updated business details", (data, c) => {
          Object.assign(c, { legalName: legal.value.trim(), dba: dba.value.trim(), structure: structure.value, taxClass: tax.value, formationState: fstate.value, formedOn: formed.value,
            states: [...d.states], naics: naics.value, address: address.value.trim() });
          if (dg) c.ein = `••-•••${dg.slice(-4)}`;
          c.onboardingStep = Math.max(3, c.onboardingStep || 3);
        }, { silent: true });
      } catch (ex) { S().report(ex); return; }
      d.einNew = "";
      goStep(3);
    });
    return form;
  }

  /* ---- Step 3 --------------------------------------------------------- */
  const KIND_CARDS = [["checking", "bank", "Everyday business banking"], ["savings", "shield", "Reserves and interest"], ["creditCard", "card", "Cards you pay off"], ["loan", "journal", "Money the business owes over time"], ["cash", "archive", "Petty cash and cash sales"]];
  function step3(co) {
    const accts = S().accounts();
    const ro = S().isReadOnly();
    const wrap = h("div.ob-form");
    wrap.append(stepHead("Which accounts does the business use?", "Add each bank account, card and loan you keep books for. Each one gets its own ledger."));
    const kinds = h("div.ob-kinds", { role: "group", "aria-label": "Account kinds" }, KIND_CARDS.map(([k, ic, sub], i) => h(`button.ob-kind${ob.acctKind === k && !ob.editing ? ".is-on" : ""}`, {
      type: "button", "aria-pressed": String(ob.acctKind === k && !ob.editing), disabled: ro, style: { "--i": i },
      onclick: () => { ob.acctKind = ob.acctKind === k && !ob.editing ? null : k; ob.editing = null; MB.app.refresh(); setTimeout(() => $(".ob-acct-form input")?.focus(), 40); },
    }, h("span.ob-kind-ic", { html: icon(ic) }), h("b", KIND_LABEL[k]), h("small", sub))));
    wrap.append(kinds);
    if (ob.acctKind && !ob.editing) {
      const f = accountForm({ kind: ob.acctKind, onCancel: () => { ob.acctKind = null; MB.app.refresh(); }, onDone: (a) => { ob.acctKind = null; ob.justAdded = a.id; UI().toast(`Added ${a.name}`, { undo: () => S().undo() }); } });
      wrap.append(h("div.ob-form-panel", h("h3", `New ${KIND_LABEL[ob.acctKind].toLowerCase()} account`), f.el));
    }
    const list = h("div.ob-acct-list");
    if (!accts.length) list.append(h("p.ob-none", "No accounts yet. Pick a kind above to add the first one."));
    accts.forEach((a) => {
      if (ob.editing === a.id) {
        const f = accountForm({ existing: a, onCancel: () => { ob.editing = null; MB.app.refresh(); }, onDone: () => { ob.editing = null; UI().toast(`Saved ${a.name}`, { undo: () => S().undo() }); } });
        list.append(h("div.ob-form-panel", h("h3", `Edit ${a.name}`), f.el));
        return;
      }
      const op = openingOf(a);
      list.append(h(`div.ob-acct${ob.justAdded === a.id ? ".is-new" : ""}`,
        h("span.ob-acct-ic", { html: icon(KIND_CARDS.find(([k]) => k === a.kind)?.[1] || "bank") }),
        h("div.grow", h("b", a.name), h("small", [KIND_LABEL[a.kind], a.institution, mask4(a.mask)].filter(Boolean).join(" · ")),
          op ? h("small.ob-op", `${isOwed(a) ? "Owed" : "Balance"} ${money(op.amount)} on ${fmtFull(op.date)}`) : null),
        ro ? null : h("div.row", UI().btn("Edit", { sm: true, kind: "ghost", icon: "edit", onClick: () => { ob.editing = a.id; ob.acctKind = null; MB.app.refresh(); setTimeout(() => $(".ob-acct-form input")?.focus(), 40); } }),
          UI().btn("", { sm: true, kind: "ghost", icon: "trash", title: `Remove ${a.name}`, onClick: () => removeAccount(a.id) }))));
    });
    ob.justAdded = null;
    wrap.append(h("div.ob-acct-wrap", h("h3.ob-sub", accts.length ? `Added (${accts.length})` : "Added"), list));
    const cont = UI().btn("Continue", { kind: "primary", icon: "arrow", disabled: !accts.length, onClick: () => goStep(4) });
    wrap.append(footer(UI().btn("Back", { kind: "ghost", icon: "back", onClick: () => goStep(2) }), h("span.spacer"),
      accts.length ? null : h("button.link", { type: "button", onclick: () => goStep(4) }, "Skip — I'll add them later"), cont));
    if (!accts.length) wrap.append(h("p.faint.xs.ob-right", "Add at least one account to continue, or skip for now."));
    return wrap;
  }

  /* ---- Step 4 --------------------------------------------------------- */
  function step4(co) {
    const d = S().d();
    const posted = (cls) => S().batches().filter((b) => b.status === "posted" && b.source !== "mercury" && classOf(S().account(b.accountId)?.kind) === cls).length;
    const staged = S().batches().filter((b) => b.status === "staged").length;
    const firstOf = (cls) => S().accounts().find((a) => classOf(a.kind) === cls)?.id;
    const m = d.mercury || {};
    const blocked = mercuryBlocked();
    const aiOn = MB.ai.anyOn();
    const card = ({ ic, title, sub, status, action, tone, i, optional }) => h(`article.ob-data${tone ? `.${tone}` : ""}`, { style: { "--i": i } },
      h("span.ob-data-ic", { html: icon(ic) }),
      h("div.grow", h("h3", title, optional ? h("span.chip.ob-opt", "Optional") : null), h("p", sub), status ? h("p.ob-status", { html: `${icon("check")}<span>${esc(status)}</span>` }) : null,
        h("div.ob-data-act", action)));
    const btn = (label, onClick, kind) => UI().btn(label, { sm: true, kind, icon: "arrow", onClick });
    const bankN = posted("bank"), cardN = posted("card");
    const recN = S().receipts().length;
    const wrap = h("div.ob-form",
      stepHead("Bring in your transactions", "Start with any of these, or come back later. Everything you bring in waits for your review."),
      staged ? UI().callout("info", `${plural(staged, "statement")} waiting for review.`, "Finish reviewing in Import, or discard them there.") : null,
      h("div.ob-data-grid",
        card({ i: 0, ic: "upload", title: "Upload bank statements", sub: "CSV or PDF from checking, savings or cash accounts.", status: bankN ? `${plural(bankN, "statement")} posted` : null,
          action: btn(bankN ? "Add another" : "Upload", () => MB.app.go("import", { kind: "bank", accountId: firstOf("bank"), back: "onboarding" })) }),
        card({ i: 1, ic: "card", title: "Upload card statements", sub: "CSV or PDF from your business credit cards.", status: cardN ? `${plural(cardN, "statement")} posted` : null,
          action: btn(cardN ? "Add another" : "Upload", () => MB.app.go("import", { kind: "card", accountId: firstOf("card"), back: "onboarding" })) }),
        card({ i: 2, ic: "receipt", title: "Add receipts", sub: "Photos or PDFs. We match them to transactions; attaching never changes the books.", status: recN ? `${plural(recN, "receipt")} added` : null,
          action: btn("Add receipts", () => MB.app.go("receipts", { upload: true, back: "onboarding" })) }),
        card({ i: 3, ic: "sync", title: "Connect Mercury", sub: "If you bank with Mercury, connect it to bring transactions in every day.", tone: m.connected ? "is-on" : "",
          status: blocked ? null : m.connected ? `Connected to ${m.org} · token ••••${m.tokenLast4}${m.lastSync ? ` · synced ${MB.app.timeAgo(m.lastSync)}` : ""}` : null,
          action: blocked ? h("small.faint", blocked) : btn(m.connected ? (m.lastSync ? "Accounts and sync" : "Map accounts and sync") : "Connect", () => mercuryDialog({ purpose: "sync" })) }),
        card({ i: 4, ic: "ai", title: "Turn on AI", optional: true, sub: "Let an AI model read PDF statements and receipts and suggest categories. Nothing is sent until you turn a provider on.", tone: "ai",
          status: aiOn ? `On: ${MB.ai.providerFor("default")?.name || "a provider"}` : null, action: btn(aiOn ? "AI settings" : "Choose a provider", () => MB.app.go("settings-ai"), "ghost") })),
      footer(UI().btn("Back", { kind: "ghost", icon: "back", onClick: () => goStep(3) }), h("span.spacer"),
        UI().btn("Finish setup", { kind: "primary", icon: "check", onClick: () => finishSetup() })));
    return wrap;
  }
  function finishSetup() {
    const co = S().company();
    if (co.kind !== "mirror") {
      try { S().mutate(`Finished setting up ${co.name}`, (data, c) => { if (!c.onboardedAt) c.onboardedAt = U.today(); c.onboardingStep = null; }, { silent: true, undoable: false }); }
      catch (ex) { S().report(ex); return; }
    }
    celebrate(co, () => U.transition(() => MB.app.go("today")));
  }

  function renderOnboarding(view, params) {
    const co = S().company();
    if (!co) return renderWelcome(view, { setup: true });
    if (co.kind === "mirror") {
      const root = h("div.ob-root.ob-wiz", h("div.ob-halo.soft", { "aria-hidden": "true" }), h("main.ob-solo.data",
        lockup(false), h("h1", "Nothing to set up here"), h("p.muted", "The Mercury mirror is a read-only copy of Mercury Books. Setup happens in your own books."),
        UI().btn("Back to your books", { kind: "primary", icon: "arrow", onClick: () => U.transition(() => { const w = S().allCompanies().find((c) => c.kind === "working"); if (w) S().switchTo(w.id); MB.app.go("today"); }) })));
      view.append(root);
      return;
    }
    let step = Number(params.step) || resumeStep(co);
    step = Math.min(4, Math.max(1, step));
    renderWizard(view, { co, step });
  }

  MB.screen("welcome", { title: "Welcome", icon: "today", bare: true, hidden: true, render: renderWelcome });
  MB.screen("onboarding", { title: "Set up your business", icon: "building", bare: true, hidden: true, render: renderOnboarding });

  /* =====================================================================
     Import: chooser → account → file (+ mapping step)
     ===================================================================== */
  const imp = { key: null, kind: null, accountId: null, adding: false, addKind: "checking", pending: null, error: null, busy: "" };
  const CHOICES = [
    { id: "bank", icon: "bank", title: "Bank account statement", sub: "Checking, savings or cash (CSV or PDF)" },
    { id: "card", icon: "card", title: "Credit card statement", sub: "CSV or PDF" },
    { id: "receipts", icon: "receipt", title: "Receipts", sub: "Photos or PDFs" },
  ];
  const acctsOfClass = (cls) => S().accounts().filter((a) => !a.archived && classOf(a.kind) === cls);
  const lastImport = (a) => S().batches().filter((b) => b.accountId === a.id && b.status === "posted").map((b) => (b.postedAt || "").slice(0, 10)).sort().pop();
  function readText(file) {
    return new Promise((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result || "")); fr.onerror = () => reject(fr.error); fr.readAsText(file); });
  }
  function mismatch(acct, kind) {
    if (!acct || !kind) return null;
    const cls = classOf(acct.kind);
    if (kind === "card" && cls !== "card") return `${acct.name} is a ${KIND_LABEL[acct.kind].toLowerCase()} account, so a credit card statement can't go onto it. Pick a card account, or choose “Bank account statement”.`;
    if (kind === "bank" && cls !== "bank") return `${acct.name} is a ${KIND_LABEL[acct.kind].toLowerCase()}, so a bank statement can't go onto it. Pick a checking, savings or cash account, or choose “Credit card statement”.`;
    return null;
  }
  /** CSV text → staged batch, or a pending mapping step. */
  function processCsv(text, file, acct, kind, { interactive = true, source = "csv", beginning, ending } = {}) {
    const grid = parseCSV(text);
    if (grid.length < 2) return { error: `${file} looks empty. Export the statement again as CSV and try once more.` };
    const head = grid.slice(0, 3).flat().join(" ");
    const descs = grid.slice(1, 60).flat().join(" ");
    if (classOf(acct.kind) === "bank" && (/card ?member|card ?no|cardholder|card number/i.test(head) || /PAYMENT (RECEIVED )?- THANK YOU/i.test(descs)))
      return { error: `This looks like a credit card statement, but ${acct.name} is a bank account. Choose “Credit card statement” and a card account instead.`, code: "ACCOUNT_KIND_MISMATCH" };
    const auto = autoMap(grid, kind);
    const saved = source === "csv" && acct.csvMapping && acct.csvMapping.sig === auto.sig ? acct.csvMapping : null;
    const mapping = saved ? { hdr: auto.mapping.hdr, roles: [...saved.roles], dateFmt: saved.dateFmt, sign: saved.sign } : auto.mapping;
    const pend = { file, grid, auto, mapping: { ...mapping, roles: [...mapping.roles] }, kind, accountId: acct.id, source, beginning, ending, remember: true };
    if (auto.needs && !saved && interactive) return { pending: pend };
    return { batch: stageFromPending(pend) };
  }
  function stageFromPending(p) {
    const acct = S().account(p.accountId);
    const built = buildRows(p.grid, p.mapping, p.kind);
    if (p.remember && p.source === "csv") quietSave((data) => { const a = data.accounts.find((x) => x.id === acct.id); if (a) a.csvMapping = { sig: p.auto.sig, roles: [...p.mapping.roles], dateFmt: p.mapping.dateFmt, sign: p.mapping.sign }; });
    const fromStatement = p.beginning != null && built.beginning == null;
    return stageBatch({ acct, kind: p.kind, file: p.file, source: p.source === "sample" ? "csv" : p.source, grid: p.grid, mapping: p.mapping, built,
      beginning: fromStatement ? p.beginning : undefined, ending: fromStatement ? p.ending : undefined, balancesFrom: fromStatement ? "statement" : undefined });
  }
  function stagePdf(file, acct, kind, { scanned } = {}) {
    if (scanned) return stageBatch({ acct, kind, file, source: "pdf", parseError: { code: "PARSE_FAILED", reason: "This PDF is a scanned image, so there's no text to read on this Mac." } });
    const s = sampleStatement(acct);
    const grid = parseCSV(s.text);
    const auto = autoMap(grid, kind);
    const built = buildRows(grid, auto.mapping, kind);
    const b = stageBatch({ acct, kind, file, source: "pdf", built, beginning: s.beginning, ending: s.ending, balancesFrom: "file" });
    quietSave((data) => { const x = data.batches.find((y) => y.id === b.id); if (x) x.readBy = "On this Mac"; });
    return b;
  }

  function renderImport(view, params) {
    const key = JSON.stringify([params.kind || null, params.accountId || null, params.back || null]);
    if (imp.key !== key) Object.assign(imp, { key, kind: params.kind || null, accountId: params.accountId || null, adding: false, pending: null, error: null, busy: "" });
    const co = S().company();
    const back = params.back === "onboarding" ? UI().btn("Back to setup", { kind: "ghost", icon: "back", onClick: () => MB.app.go("onboarding", { step: 4 }) }) : null;
    view.append(h("div.page-head", h("div", h("h1", "Import a statement"), h("p", "Bring in a bank or card statement. Nothing posts until it ties out and you've reviewed it.")), h("div.actions", back)));
    const page = h("div.page.enter.imp-page");
    view.append(page);
    if (S().isReadOnly()) {
      page.append(h("div.card.data", { style: { "--i": 0 } }, UI().empty({ title: "The Mercury mirror is read-only", text: "Imports go into your own books. Switch back to them to bring in a statement.",
        action: UI().btn("Back to your books", { kind: "primary", onClick: () => { const w = S().allCompanies().find((c) => c.kind === "working"); if (w) { S().switchTo(w.id); MB.app.go("import"); } } }) })));
      return;
    }
    // 1. Kind
    const kinds = h("div.imp-choices", { role: "group", "aria-label": "What are you bringing in?" }, CHOICES.map((c, i) => h(`button.imp-choice${imp.kind === c.id ? ".is-on" : ""}`, {
      type: "button", "aria-pressed": String(imp.kind === c.id), style: { "--i": i },
      onclick: () => {
        if (c.id === "receipts") { MB.app.go("receipts", { upload: true, back: params.back }); return; }
        if (imp.kind !== c.id) { imp.kind = c.id; imp.pending = null; imp.error = null; const list = acctsOfClass(c.id); imp.accountId = list.length === 1 ? list[0].id : (list.find((a) => a.id === imp.accountId)?.id || null); imp.adding = !list.length; }
        redrawImport(view, params);
      },
    }, h("span.imp-choice-ic", { html: icon(c.icon) }), h("span", h("b", c.title), h("small", c.sub)), h("span.imp-choice-tick", { html: icon("check") }))));
    page.append(section(1, "What are you bringing in?", null, kinds, 0));
    if (!imp.kind) { page.append(stagedList(params, 2)); return; }

    // 2. Account
    const list = acctsOfClass(imp.kind);
    let chosen = S().account(imp.accountId);
    const mm = mismatch(chosen, imp.kind);
    const acctBox = h("div.stack");
    if (mm) { acctBox.append(UI().callout("err", "That account doesn't match this statement.", esc(mm))); chosen = null; }
    if (list.length) {
      acctBox.append(h("div.radio-cards.imp-accts", { role: "radiogroup", "aria-label": "Account" }, list.map((a) => {
        const r = h("input", { type: "radio", name: "impAcct", value: a.id, checked: chosen?.id === a.id });
        r.addEventListener("change", () => { imp.accountId = a.id; imp.pending = null; imp.error = null; imp.adding = false; redrawImport(view, params); });
        const li = lastImport(a);
        return h("label.radio-card", r, h("span", h("b", acctLabel(a)), h("small", [KIND_LABEL[a.kind], a.institution, li ? `last import ${U.fmtDate(li)}` : "no imports yet"].filter(Boolean).join(" · "))));
      })));
    }
    if (imp.adding) {
      const kindsFor = imp.kind === "card" ? ["creditCard"] : ["checking", "savings", "cash"];
      if (!kindsFor.includes(imp.addKind)) imp.addKind = kindsFor[0];
      const segEl = kindsFor.length > 1 ? UI().seg(kindsFor.map((k) => ({ value: k, label: KIND_LABEL[k] })), imp.addKind, (v) => { imp.addKind = v; redrawImport(view, params); }, { ariaLabel: "Account kind" }) : null;
      const f = accountForm({ kind: imp.addKind, onCancel: list.length ? () => { imp.adding = false; redrawImport(view, params); } : null,
        onDone: (a) => { imp.accountId = a.id; imp.adding = false; UI().toast(`Added ${a.name}`, { undo: () => S().undo() }); } });
      acctBox.append(h("div.ob-form-panel.imp-add", h("div.row.wrap", h("h3", list.length ? "Add an account" : "Add the account this statement is for"), h("span.spacer"), segEl), f.el));
      setTimeout(() => f.focus(), 40);
    } else acctBox.append(h("div", UI().btn("Add an account", { kind: "ghost", icon: "plus", onClick: () => { imp.adding = true; redrawImport(view, params); } })));
    page.append(section(2, "Which account is it for?", imp.kind === "card" ? "Card accounts only. A card file can't go onto a bank account." : "Checking, savings and cash accounts.", acctBox, 1));
    if (!chosen) { page.append(stagedList(params, 3)); return; }

    // 3. File (or mapping)
    if (imp.pending) page.append(section(3, "Check the columns", null, mappingStep(imp.pending, {
      onApply: (p) => { imp.pending = null; const b = stageFromPending(p); goReview(b, [], params); },
      onCancel: () => { imp.pending = null; redrawImport(view, params); } }), 2));
    else page.append(section(3, "Choose the file", null, dropZone(chosen, view, params), 2));
    page.append(stagedList(params, 3));
  }
  let importHost = null;
  function redrawImport(_view, params) {
    const view = importHost;
    if (!view?.isConnected) return;
    const st = $("#stage")?.scrollTop || 0;
    const tmp = h("div");
    renderImport(tmp, params);
    $(".page", tmp)?.classList.remove("enter");
    view.replaceChildren(...tmp.childNodes);
    if ($("#stage")) $("#stage").scrollTop = st;
  }
  function section(n, title, sub, body, i) {
    return h("section.card.data.imp-sec", { style: { "--i": i } }, h("header.imp-sec-head", h("span.imp-n", String(n)), h("div", h("h2", title), sub ? h("p", sub) : null)), body);
  }
  function goReview(b, more, params) {
    MB.app.go("import-review", { batchId: b.id, more: more.map((x) => x.id), back: params.back });
  }
  function dropZone(acct, view, params) {
    const kind = imp.kind;
    const input = h("input.imp-file", { type: "file", accept: ".csv,.pdf", multiple: true, id: "impFile" });
    const label = h("label.imp-drop", { for: "impFile" },
      h("span.imp-drop-ic", { html: icon("upload") }),
      h("b", "Drop CSV or PDF statements here, or choose files"),
      h("small", `For ${acctLabel(acct)}. Each file becomes its own statement to review.`));
    const status = h("p.imp-busy", { "aria-live": "polite" }, imp.busy ? h("span.imp-spin", { "aria-hidden": "true" }) : null, imp.busy || "");
    const err = imp.error ? UI().callout("err", "We couldn't use that file.", esc(imp.error)) : null;
    const handle = async (files) => {
      const list = [...files].slice(0, 10);
      if (!list.length) return;
      imp.error = null; imp.busy = `Reading ${list.length === 1 ? list[0].name : plural(list.length, "file")}…`; redrawImport(view, params);
      const made = [];
      try {
        for (const f of list) {
          const ext = (f.name.split(".").pop() || "").toLowerCase();
          if (ext === "pdf" || f.type === "application/pdf") { made.push(stagePdf(f.name, acct, kind, { scanned: /scan|photo|image|img/i.test(f.name) })); continue; }
          if (ext !== "csv" && !/csv|text\/plain/.test(f.type)) { imp.error = `${f.name} isn't a CSV or PDF. Export the statement as CSV or download the PDF.`; continue; }
          const res = processCsv(await readText(f), f.name, acct, kind, { interactive: list.length === 1 });
          if (res.error) { imp.error = res.error; continue; }
          if (res.pending) { imp.pending = res.pending; imp.busy = ""; redrawImport(view, params); return; }
          made.push(res.batch);
        }
      } catch (e) { S().report(e); }
      imp.busy = "";
      if (made.length) goReview(made[0], made.slice(1), params); else redrawImport(view, params);
    };
    input.addEventListener("change", () => handle(input.files));
    ["dragenter", "dragover"].forEach((ev) => label.addEventListener(ev, (e) => { e.preventDefault(); label.classList.add("is-over"); }));
    ["dragleave", "drop"].forEach((ev) => label.addEventListener(ev, (e) => { e.preventDefault(); label.classList.remove("is-over"); }));
    label.addEventListener("drop", (e) => handle(e.dataTransfer?.files || []));
    const sample = UI().btn("Use a sample statement", { icon: "file", onClick: () => {
      const s = sampleStatement(acct);
      const res = processCsv(s.text, s.file, acct, kind, { interactive: true, source: "sample", beginning: s.beginning, ending: s.ending });
      if (res.error) { imp.error = res.error; redrawImport(view, params); return; }
      if (res.pending) { imp.pending = res.pending; redrawImport(view, params); return; }
      goReview(res.batch, [], params);
    } });
    const scan = UI().btn("Try a scanned PDF", { kind: "ghost", icon: "eye", onClick: () => goReview(stagePdf(`${(acct.institution || acct.name).toLowerCase().replace(/[^a-z0-9]+/g, "-")}-scan.pdf`, acct, kind, { scanned: true }), [], params) });
    return h("div.stack", err, h("div.imp-drop-wrap", input, label), status,
      h("div.row.wrap.imp-samples", h("span.faint.small", "No file handy?"), sample, scan),
      h("p.faint.xs", "CSV exports and PDF statements both work. Prototype note: the sample is fictional and built from this account's books."));
  }
  function stagedList(params, i) {
    const staged = S().batches().filter((b) => b.status === "staged").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!staged.length) return document.createDocumentFragment();
    return h("section.card.data.imp-sec", { style: { "--i": i } }, h("header.imp-sec-head", h("span.imp-n", { html: icon("inbox") }), h("div", h("h2", "Waiting for review"), h("p", "Statements you started. Finish them or discard them."))),
      h("div", staged.map((b) => { const a = S().account(b.accountId); return h("div.list-row", h("span.imp-file-ic", { html: icon("file") }), h("div.grow", h("b", b.file), h("small", `${acctLabel(a)} · started ${U.fmtDate(b.createdAt.slice(0, 10))} · ${plural(b.rows.length, "row")}`)),
        UI().btn("Review", { sm: true, icon: "arrow", onClick: () => MB.app.go("import-review", { batchId: b.id, back: params.back }) }),
        UI().btn("", { sm: true, kind: "ghost", icon: "trash", title: `Discard ${b.file}`, onClick: () => discardBatch(b.id) })); })));
  }

  /** MappingStep: first 8 rows, a role per column, date format, sign, remember. */
  function mappingStep(p, { onApply, onCancel, applyLabel = "Use these columns" }) {
    const m = p.mapping;
    const wrap = h("div.stack.imp-map");
    const head = m.hdr > -1 ? p.grid[m.hdr] : [];
    const body = p.grid.slice(m.hdr + 1, m.hdr + 9);
    const n = Math.max(...p.grid.map((r) => r.length));
    if (p.auto?.reasons?.length) wrap.append(UI().callout("warn", "We need you to check how this file is laid out.", p.auto.reasons.map(esc).join(" ")));
    const err = h("span.error", { hidden: true, role: "alert" });
    const preview = h("p.imp-map-preview.small");
    const selects = [...Array(n).keys()].map((i) => {
      const s = UI().select(ROLES.map(([v, l]) => ({ value: v, label: l })), m.roles[i] || "ignore", { "aria-label": `Column ${i + 1}${head[i] ? ` (${head[i]})` : ""}` });
      s.addEventListener("change", () => { m.roles[i] = s.value; refresh(); });
      return s;
    });
    const table = h("table.t.imp-map-t", h("thead",
      h("tr", selects.map((s) => h("th", s))),
      head.length ? h("tr.imp-map-orig", [...Array(n).keys()].map((i) => h("th", head[i] || ""))) : null),
      h("tbody", body.map((r) => h("tr", [...Array(n).keys()].map((i) => h("td", r[i] || ""))))));
    wrap.append(h("div.table-wrap.imp-map-wrap", table));
    const fmtSel = UI().select(DATE_FMTS.map((f) => ({ value: f.id, label: f.label })), m.dateFmt, { id: "impDateFmt" });
    const q = h("div.imp-q");
    const drawQ = () => {
      q.innerHTML = "";
      if (!p.auto?.dateAmbiguous) return;
      const ex = p.auto.example;
      const [a, b2] = ex.split(/[-/.]/).map(Number);
      const opt = (val, label) => { const r = h("input", { type: "radio", name: "impDmy", value: val, checked: m.dateFmt === val }); r.addEventListener("change", () => { m.dateFmt = val; fmtSel.value = val; refresh(); }); return h("label.radio-card", r, h("span", h("b", label))); };
      q.append(h("span.label", `Is ${ex} ${U.MONTHS_LONG[a - 1] || "?"} ${b2} or ${U.MONTHS_LONG[b2 - 1] || "?"} ${a}?`),
        h("div.radio-cards.imp-q-opts", opt("mdy", `${U.MONTHS_LONG[a - 1]} ${b2} (month first)`), opt("dmy", `${U.MONTHS_LONG[b2 - 1]} ${a} (day first)`)));
    };
    let fmtTouched = false, lastDi = m.roles.indexOf("date");
    fmtSel.addEventListener("change", () => { fmtTouched = true; m.dateFmt = fmtSel.value; drawQ(); refresh(); });
    const signBox = h("div.field");
    const remember = h("input", { type: "checkbox", checked: p.remember !== false });
    remember.addEventListener("change", () => { p.remember = remember.checked; });
    wrap.append(h("div.form-grid", h("div.field", h("label", { for: "impDateFmt" }, "Date format"), fmtSel), signBox), q);
    function refresh() {
      selects.forEach((s, i) => { s.value = m.roles[i] || "ignore"; });
      const di = m.roles.indexOf("date");
      if (di !== lastDi) { // a new date column: sniff its format and ask if it's ambiguous
        lastDi = di;
        const ds = sniffDates(di > -1 ? p.grid.slice(m.hdr + 1).map((r) => r[di]) : []);
        p.auto = { ...(p.auto || {}), dateAmbiguous: ds.ambiguous, example: ds.example };
        if (!fmtTouched) { m.dateFmt = ds.fmt; fmtSel.value = ds.fmt; }
        drawQ();
      }
      signBox.innerHTML = "";
      if (m.roles.includes("amount")) {
        const opt = (val, label) => { const r = h("input", { type: "radio", name: "impSign", value: val, checked: m.sign === val }); r.addEventListener("change", () => { m.sign = val; refresh(); }); return h("label.check", r, h("span", label)); };
        signBox.append(h("span.label", "Amounts"), h("div.row.wrap", opt("negOut", "Money out is negative"), opt("posOut", "Money out is positive")));
      }
      const built = buildRows(p.grid, m, p.kind);
      const first = built.rows.find((r) => !r.invalid);
      const bad = built.rows.filter((r) => r.invalid).length;
      preview.innerHTML = first ? `${icon("eye")}<span>First row reads as <b>${esc(fmtFull(first.date))}</b> · ${esc(first.desc)} · <b class="${first.amount < 0 ? "neg" : "pos"}">${esc(money(first.amount, { sign: true }))}</b>${bad ? ` · <span class="neg">${plural(bad, "row")} can't be read</span>` : ""}</span>` : `${icon("alert")}<span>No rows can be read with these columns yet.</span>`;
    }
    drawQ(); refresh();
    wrap.append(preview, h("label.check", remember, h("span", h("b", "Remember for this account"), h("br"), h("small.muted", "Next time a file with these columns skips this step."))), err);
    const apply = UI().btn(applyLabel, { kind: "primary", icon: "check", onClick: () => {
      const has = (r) => m.roles.includes(r);
      const msg = !has("date") ? "Pick the Date column." : !has("desc") ? "Pick the Description column." : !(has("amount") || (has("out") && has("in"))) ? "Pick an Amount column, or both Money out and Money in." : m.roles.filter((r) => r === "date").length > 1 ? "Pick only one Date column." : null;
      err.hidden = !msg; err.textContent = msg || "";
      if (!msg) onApply({ ...p, mapping: m });
    } });
    wrap.append(h("div.row.imp-map-foot", onCancel ? UI().btn("Cancel", { kind: "ghost", onClick: onCancel }) : null, h("span.spacer"), apply));
    return wrap;
  }

  /* =====================================================================
     Import review
     ===================================================================== */
  const rev = { id: null, tiePrev: null, flash: new Set(), settling: new Set(), filter: "all", reading: false, suggesting: false, first: true };
  const STATUS = {
    new: ["New", "ok"], dup: ["Duplicate — skipped", ""], possible: ["Possible duplicate", "warn"], held: ["Held: closed period", "locked"], invalid: ["Can't read this row", "err"], excluded: ["Excluded", ""],
  };
  function statusChip(r) {
    if (r.excluded) return UI().chip("Excluded");
    if (r.status === "possible" && r.decision === "post") return UI().chip("New · posting anyway", { kind: "ok" });
    if (r.status === "possible" && r.decision === "skip") return UI().chip("Duplicate — skipped");
    if (r.status === "transfer") {
      const other = S().account(r.transfer.accountId);
      if (r.decision === "reject") return UI().chip("New", { kind: "ok" });
      return UI().chip(`Transfer ↔ ${other?.name || "account"}`, { kind: "rule" });
    }
    const [label, kind] = STATUS[r.status] || STATUS.new;
    const c = UI().chip(label, { kind });
    if (r.status === "held") c.insertAdjacentHTML("afterbegin", icon("lock"));
    return c;
  }
  const fileKindLabel = (b) => (b.source === "pdf" ? "PDF" : b.source === "mercury" ? "Mercury" : "CSV");
  function periodOf(b) {
    const ds = b.rows.filter((r) => r.date).map((r) => r.date).sort();
    return ds.length ? `${U.fmtDate(ds[0])} – ${fmtFull(ds.at(-1))}` : "No dates yet";
  }

  function renderReview(view, params) {
    let b = params.batchId ? batchById(params.batchId) : null;
    if (!b) b = S().batches().filter((x) => x.status === "staged").sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0];
    if (!b) {
      view.append(h("div.page-head", h("div", h("h1", "Review an import"), h("p", "Statements wait here until they tie out and you post them."))),
        h("div.page.enter", h("div.card.data", { style: { "--i": 0 } }, UI().empty({ title: "Nothing to review", text: "Import a bank or card statement and it will wait here for you.", action: UI().btn("Import a statement", { kind: "primary", icon: "upload", onClick: () => MB.app.go("import", { back: params.back }) }) }))));
      return;
    }
    if (rev.id !== b.id) Object.assign(rev, { id: b.id, tiePrev: null, flash: new Set(), settling: new Set(), filter: "all", reading: false, suggesting: false, first: true });
    const acct = S().account(b.accountId);
    const ro = S().isReadOnly();
    const backBtn = params.back === "onboarding" ? UI().btn("Back to setup", { kind: "ghost", icon: "back", onClick: () => MB.app.go("onboarding", { step: 4 }) }) : null;
    const staged = b.status === "staged";
    view.append(h("div.page-head", h("div", h("h1", staged ? `Review ${b.file}` : b.file),
      h("p", `${acctLabel(acct)} · ${periodOf(b)} · ${plural(b.rows.length, "row")} · ${fileKindLabel(b)}${b.readBy ? ` · read by ${b.readBy}` : ""}`)),
      h("div.actions", backBtn,
        staged && b.grid && b.mapping && !ro ? UI().btn("Change columns", { icon: "edit", onClick: () => changeColumns(b, view, params) }) : null,
        staged && !ro ? UI().btn("Discard", { kind: "ghost", icon: "trash", onClick: () => discardBatch(b.id, () => MB.app.go("import", { kind: classOf(acct?.kind), accountId: acct?.id, back: params.back })) }) : null)));
    const page = h(`div.page.imp-review${rev.first ? ".enter" : ""}`);
    view.append(page);
    if (!acct) { page.append(UI().callout("err", "This import's account no longer exists.", "Discard it and import again.")); return; }
    if (b.status === "posted") { page.append(postedSummary(b, acct, params)); rev.first = false; return; }
    if (b.status === "discarded") {
      page.append(h("div.card.data", { style: { "--i": 0 } }, UI().empty({ title: "You discarded this import", text: "Nothing from it was posted.", action: UI().btn("Import a statement", { kind: "primary", icon: "upload", onClick: () => MB.app.go("import", { kind: classOf(acct.kind), accountId: acct.id, back: params.back }) }) })));
      return;
    }
    if (ro) page.append(UI().callout("warn", "The Mercury mirror is read-only.", "Switch to your books to post imports."));
    const more = (params.more || []).map(batchById).filter((x) => x && x.status === "staged");
    if (more.length) page.append(h("div.imp-more", { style: { "--i": 0 } }, h("span.muted", `${plural(more.length, "more file")} waiting:`), more.map((x) => h("button.chip", { type: "button", onclick: () => MB.app.go("import-review", { batchId: x.id, more: (params.more || []).filter((id) => id !== x.id), back: params.back }) }, x.file))));
    const again = S().batches().find((x) => x.id !== b.id && x.file === b.file && x.accountId === b.accountId && x.status === "posted");
    if (again) page.append(UI().callout("info", `You uploaded this file on ${fmtFull((again.postedAt || again.createdAt).slice(0, 10))}.`, "Rows already in your books show as duplicates and won't post twice."));
    page.append(tiePanel(b, acct, view, params));
    if (b.parseError || !b.rows.length) page.append(cantRead(b, acct, view, params));
    else {
      page.append(decisions(b, acct, view, params));
      page.append(categorize(b, acct, view, params));
      page.append(rowsGrid(b, acct, view, params));
      const held = b.rows.filter((r) => r.status === "held" && !r.excluded);
      if (held.length) page.append(heldPanel(b, acct, held, view, params));
    }
    page.append(footerBar(b, acct, view, params));
    rev.first = false;
    rev.flash.clear();
  }
  let reviewHost = null; // the shell's live view; closures may hold a temp container from a redraw
  function redrawReview(_view, params) {
    const view = reviewHost;
    if (!view?.isConnected) return;
    const st = $("#stage")?.scrollTop || 0;
    const focusId = document.activeElement?.id;
    const tmp = h("div");
    renderReview(tmp, params);
    view.replaceChildren(...tmp.childNodes);
    if ($("#stage")) $("#stage").scrollTop = st;
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  }
  const sec = (cls, i, ...kids) => h(`section.card.data.imp-block.${cls}`, { style: { "--i": i } }, ...kids);
  const secHead = (title, sub, ...actions) => h("header.imp-block-head", h("div", h("h2", title), sub ? h("p", sub) : null), actions.length ? h("div.row.wrap", ...actions) : null);

  /* ---- 1. Tie-out -------------------------------------------------------- */
  function tiePanel(b, acct, view, params) {
    const t = tieOut(b);
    const owed = t.owed;
    const eff = owed ? -t.sum : t.sum; // effect on the balance (or on what's owed)
    const need = b.beginning == null || b.ending == null;
    const state = !b.rows.length ? "need" : need ? "need" : t.ok ? "ok" : "off";
    const justTied = state === "ok" && rev.tiePrev !== "ok";
    const moneyIn = (val, id, label) => {
      const inp = h("input.input.num.imp-bal", { id, inputmode: "decimal", value: val == null ? "" : plainAmt(val), placeholder: "0.00", "aria-label": label, disabled: S().isReadOnly() || !b.rows.length });
      inp.addEventListener("change", () => {
        const raw = inp.value.trim();
        const v = raw === "" ? null : U.parseMoney(raw);
        if (raw !== "" && !Number.isFinite(v)) { inp.classList.add("invalid"); inp.setAttribute("aria-invalid", "true"); return; }
        editBatch(b.id, (x) => { x[id === "impBegin" ? "beginning" : "ending"] = v; x.balancesFrom = "you"; });
        redrawReview(view, params);
      });
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); inp.blur(); } });
      return inp;
    };
    const pill = state === "ok"
      ? h(`span.imp-pill.ok${justTied ? ".draw" : ""}`, { html: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M7 12.5l3.2 3.2L17 9"/></svg><span>Ties out</span>` })
      : state === "off" ? h("span.imp-pill.off", { html: `${icon("x")}<span>Off by ${esc(money(Math.abs(t.off)))}</span>` })
        : h("span.imp-pill.need", { html: `${icon("alert")}<span>${b.rows.length ? "Needs balances" : "Waiting for rows"}</span>` });
    const cell = (label, content, cls = "") => h(`div.imp-eq-cell${cls}`, h("span.imp-eq-label", label), content);
    const val = (c, extra = "") => h(`span.imp-eq-val.num${extra}`, c == null ? "—" : money(c));
    const eq = h("div.imp-eq",
      cell(owed ? "Owed at start" : "Beginning balance", moneyIn(b.beginning, "impBegin", owed ? "Owed at start" : "Beginning balance")),
      h("span.imp-op", { "aria-hidden": "true" }, owed ? "−" : "+"),
      cell(`${plural(t.count, "transaction")}`, val(t.sum, t.sum < 0 ? ".neg" : "")),
      h("span.imp-op", { "aria-hidden": "true" }, "="),
      cell("Works out to", val(t.computed)),
      h("span.imp-op.vs", { "aria-hidden": "true" }, "vs"),
      cell(owed ? "Owed at end (statement)" : "Statement ending", moneyIn(b.ending, "impEnd", owed ? "Owed at end" : "Statement ending")));
    const notes = h("div.imp-tie-notes");
    if (state === "off") {
      notes.append(h("p.imp-tie-why", { html: t.firstDiff ? `${icon("alert")}<span>✗ Off by ${esc(money(Math.abs(t.off)))} — first difference at row ${t.firstDiff.n} (${esc(fmtFull(t.firstDiff.date))}). The running balance there doesn't match the file.</span>`
        : `${icon("alert")}<span>✗ Off by ${esc(money(Math.abs(t.off)))}. Check the two balances against the statement, then look for a missing, extra or edited row.</span>` }));
    } else if (state === "need" && b.rows.length) notes.append(h("p.imp-tie-why", { html: `${icon("info")}<span>This file doesn't include balances. Type the ${owed ? "amounts owed" : "beginning and ending balances"} from the statement and we'll check the total.</span>` }));
    else if (state === "ok") notes.append(h("p.imp-tie-why.ok", { html: `${icon("check")}<span>${esc(money(b.beginning))} ${eff >= 0 ? "+" : "−"} ${esc(money(Math.abs(eff)))} = ${esc(money(t.computed))}, the same as the statement. ${b.balancesFrom === "you" ? "You entered the balances." : b.balancesFrom === "file" ? "Balances come from the file." : "Balances come from the statement."}</span>` }));
    // Continuity: shown, never blocking.
    const ds = b.rows.filter((r) => r.date).map((r) => r.date).sort();
    if (ds.length && b.beginning != null) {
      const before = U.addDays(ds[0], -1);
      const hasPrior = S().entries().some((e) => e.date <= before && (e.accountId === acct.id || e.lines.some((l) => l.ledgerId === acct.ledgerId)));
      const books = MB.ledger.accountBalance(acct.id, before);
      notes.append(h("p.imp-cont", { html: !hasPrior ? `${icon("info")}<span>This is the first statement for ${esc(acct.name)}.</span>`
        : books === b.beginning ? `${icon("link")}<span>Connects to your books: ${esc(acct.name)} shows ${esc(money(books))} ${owed ? "owed " : ""}on ${esc(fmtFull(before))}.</span>`
          : `${icon("info")}<span>Your books show ${esc(money(books))} ${owed ? "owed " : ""}on ${esc(fmtFull(before))}; this statement starts at ${esc(money(b.beginning))}. Shown for your information; it doesn't block posting.</span>` }));
    }
    rev.tiePrev = state;
    return sec(`imp-tie.is-${state}`, 0, h("header.imp-block-head", h("div", h("h2", "Tie-out"), h("p", owed ? "What you owed at the start, minus these transactions, should equal what the statement says you owe at the end." : "The beginning balance plus these transactions should equal the statement's ending balance.")), pill), eq, notes);
  }

  /* ---- 2. Can't read it --------------------------------------------------- */
  function cantRead(b, acct, view, params) {
    const p = MB.ai.providerFor("statements");
    const canPdf = p && p.caps.includes("pdf");
    const read = UI().btn(rev.reading ? `Reading with ${p?.name}…` : `Read with ${p?.name || "AI"}`, { kind: "ai", icon: "ai", disabled: rev.reading || S().isReadOnly(), onClick: async () => {
      rev.reading = true; redrawReview(view, params);
      try {
        await MB.ai.readStatement(b);
        const s = sampleStatement(acct);
        const grid = parseCSV(s.text);
        const built = buildRows(grid, autoMap(grid, b.kind).mapping, b.kind);
        built.rows.forEach((r) => { r.ai = true; });
        editBatch(b.id, (x) => { x.rows = built.rows; x.beginning = s.beginning; x.ending = s.ending; x.balancesFrom = "file"; x.parseError = null; x.readBy = p.name; });
        S().mutate("Changed AI settings", () => {}, { undoable: false, silent: true, audit: `Read ${b.file} with ${p.name}` });
        UI().toast(`${p.name} read ${plural(built.rows.length, "row")}. Check the tie-out before posting.`);
      } catch (e) { S().report(e); }
      rev.reading = false; redrawReview(view, params);
    } });
    return sec("imp-cant", 1,
      h("div.imp-cant-body", h("span.imp-cant-ic", { html: icon("file") }), h("div.grow",
        h("h2", "Can't read it"),
        h("p", b.parseError?.reason || "We couldn't find any transactions in this file."),
        canPdf ? h("div.stack.imp-cant-act", h("div.row.wrap", read, rev.reading ? h("span.imp-spin", { "aria-hidden": "true" }) : null),
          h("small.muted", `The file is sent to ${p.sendsTo || p.name} to read it. The result still has to tie out before anything posts.`))
          : h("div.stack.imp-cant-act", h("p.muted", p ? `${p.name} can't read PDFs. Pick another provider for statements in Settings → AI providers.` : "Turn on an AI provider in Settings → AI providers to read this file."),
            h("div.row.wrap", UI().btn("Open AI providers", { icon: "ai", onClick: () => MB.app.go("settings-ai") }), UI().btn("Upload a CSV instead", { kind: "ghost", icon: "upload", onClick: () => MB.app.go("import", { kind: b.kind, accountId: acct.id, back: params.back }) }))))));
  }

  /* ---- 3. Needs your decision -------------------------------------------- */
  function decisions(b, acct, view, params) {
    const items = b.rows.filter((r) => !r.excluded && (r.status === "possible" || r.status === "transfer"));
    if (!items.length) return sec("imp-dec.is-empty", 1, h("p.imp-quiet", { html: `${icon("check")}<span>Nothing needs your decision. No possible duplicates or transfers in this file.</span>` }));
    const open = items.filter((r) => !r.decision).length;
    const decide = (r, val) => {
      rev.settling.add(r.id); rev.flash.add(r.id);
      editBatch(b.id, (x) => { const y = x.rows.find((z) => z.id === r.id); y.decision = val; });
      // Let the card settle before the layout changes.
      const card = $(`[data-dec="${r.id}"]`, reviewHost || view);
      if (card && animOK()) { card.classList.add("is-leaving"); setTimeout(() => { rev.settling.delete(r.id); redrawReview(view, params); }, 260); }
      else { rev.settling.delete(r.id); redrawReview(view, params); }
    };
    const side = (title, date, desc, amount, extra) => h("div.imp-side", h("span.imp-side-label", title), h("b", desc), h("div.row", h("span.muted.small", fmtFull(date)), h("span.spacer"), h(`span.num.${amount < 0 ? "neg" : "pos"}`, money(amount, { sign: true }))), extra || null);
    const list = h("div.imp-dec-list", items.map((r) => {
      const e = S().entry(r.matchId);
      if (r.decision) {
        const txt = r.status === "possible" ? (r.decision === "skip" ? `Skipping ${r.payee} on ${U.fmtDate(r.date)}. It's the same as the ${U.fmtDate(e?.date || r.date)} entry.` : `Posting ${r.payee} on ${U.fmtDate(r.date)} as a new transaction.`)
          : r.decision === "confirm" ? `${r.payee} on ${U.fmtDate(r.date)} is a transfer with ${S().account(r.transfer.accountId)?.name}.` : `${r.payee} on ${U.fmtDate(r.date)} posts as a regular transaction.`;
        return h(`div.imp-dec-done${rev.flash.has(r.id) ? ".is-new" : ""}`, h("span.imp-dec-tick", { html: icon("check") }), h("span.grow", txt),
          S().isReadOnly() ? null : h("button.link", { type: "button", onclick: () => decide(r, null) }, "Change"));
      }
      if (r.status === "possible") {
        const days = e ? Math.abs(U.daysBetween(e.date, r.date)) : 0;
        return h("article.imp-dec", { "data-dec": r.id },
          h("header", h("span.chip.warn", "Possible duplicate"), h("span.muted.small", `Same amount, ${days === 0 ? "same day" : plural(days, "day")} apart. Is this the same transaction?`)),
          h("div.imp-sides", side("On this statement", r.date, r.desc, r.amount), h("span.imp-vs", { "aria-hidden": "true" }, "≈"),
            e ? side("Already in your books", e.date, e.desc, e.amount, h("small.faint", `${e.source === "mercury" ? "From Mercury" : ["csv", "pdf"].includes(e.source) || e.batchId ? "From an earlier import" : "Entered by hand"}${e.reviewed ? " · reviewed" : " · not reviewed yet"}`)) : h("div.imp-side", "The earlier entry is gone.")),
          h("footer.row.wrap", h("span.spacer"), UI().btn("Post anyway", { sm: true, onClick: () => decide(r, "post") }), UI().btn("Skip", { sm: true, kind: "primary", onClick: () => decide(r, "skip") })));
      }
      const other = S().account(r.transfer.accountId);
      const fromL = r.transfer.from ? S().ledger(r.transfer.from) : null;
      const toL = S().ledger(r.transfer.clearing);
      const repoint = fromL ? (r.transfer.locked
        ? `That payment is in a closed month, so we'll post a prior-period correction on ${fmtFull(firstOpenDay(S().company()) || U.today())} that moves ${U.fmtDate(e.date, { year: true })} ${e.desc} from ${fromL.name} to ${toL.name}.`
        : `Also move ${U.fmtDate(e.date, { year: true })} ${e.desc} from ${fromL.name} to ${toL.name}.`) : null;
      return h("article.imp-dec", { "data-dec": r.id },
        h("header", h("span.chip.rule", `Transfer ↔ ${other?.name}`), h("span.muted.small", `Opposite amounts ${plural(Math.abs(U.daysBetween(e.date, r.date)), "day")} apart. Both sides will book to ${toL.name}.`)),
        h("div.imp-sides", side(`On this statement · ${acct.name}`, r.date, r.desc, r.amount), h("span.imp-vs", { "aria-hidden": "true" }, "↔"), side(`In your books · ${other?.name}`, e.date, e.desc, e.amount)),
        repoint ? h("p.imp-repoint", { html: `${icon("info")}<span>${esc(repoint)}</span>` }) : null,
        h("footer.row.wrap", h("span.spacer"), UI().btn("Not a transfer", { sm: true, onClick: () => decide(r, "reject") }), UI().btn("Confirm transfer", { sm: true, kind: "primary", onClick: () => decide(r, "confirm") })));
    }));
    return sec("imp-dec", 1, secHead("Needs your decision", open ? `${plural(open, "row")} to decide before you can post.` : "All decided. You can change any of these until you post."), list);
  }

  /* ---- 4. Categorize ------------------------------------------------------ */
  function categorize(b, acct, view, params) {
    const groups = groupsOf(b);
    const p = MB.ai.providerFor("categories");
    const ro = S().isReadOnly();
    const open = groups.filter((g) => !g.pick.ledgerId && !g.rule && !g.cardPayment);
    const suggestBtn = p ? UI().btn(rev.suggesting ? `Asking ${p.name}…` : "Suggest categories", { kind: "ai", icon: "ai", sm: true, disabled: rev.suggesting || !open.length || ro, onClick: async () => {
      rev.suggesting = true; redrawReview(view, params);
      await new Promise((res) => setTimeout(res, U.reduced() ? 0 : 700 + open.length * 60));
      const out = {};
      for (const g of open) {
        const s = MB.ai.suggest({ ...g.rows[0], accountId: acct.id, id: null });
        const l = s && S().ledger(s.ledgerId);
        if (l && ["income", "expense"].includes(l.type)) out[g.payee] = { ledgerId: l.id, by: "ai", provider: p.name, confidence: s.confidence, why: s.why };
      }
      MB.ai.logRun("Suggesting categories", p, true, Math.max(1, open.length / 5));
      editBatch(b.id, (x) => { Object.entries(out).forEach(([k, v]) => { x.groups[k] = { ...(x.groups[k] || {}), ...v }; }); });
      Object.keys(out).forEach((k) => rev.flash.add(`g:${k}`));
      rev.suggesting = false; redrawReview(view, params);
      UI().toast(Object.keys(out).length ? `${p.name} suggested ${plural(Object.keys(out).length, "category", "categories")}. They're prefilled; nothing is final until you post and review.` : `${p.name} had no confident suggestions.`);
    } }) : h("button.link.small", { type: "button", onclick: () => MB.app.go("settings-ai") }, "Turn on AI to get suggestions");
    if (!groups.length) return sec("imp-cat", 2, secHead("Categorize", "Nothing new to categorize in this file."));
    const setPick = (payee, patch) => { editBatch(b.id, (x) => { x.groups[payee] = patch ? { ...(x.groups[payee] || {}), ...patch } : {}; }); rev.flash.add(`g:${payee}`); redrawReview(view, params); };
    const rows = groups.map((g) => {
      const pick = g.pick;
      const l = pick.ledgerId ? S().ledger(pick.ledgerId) : null;
      let cat;
      if (l) {
        cat = h("div.imp-cat-cell", h("button.chip.imp-cat-btn", { type: "button", disabled: ro, onclick: (e) => openPicker(e, g) }, h("span.dot", { style: { "--c": S().ledgerColor(l) } }), l.name),
          pick.by === "ai" ? h("span.chip.ai.imp-by", { title: pick.why || "" }, `Suggested by ${pick.provider}`) : null,
          ro ? null : h("button.btn.ghost.icon.sm", { type: "button", "aria-label": `Clear the category for ${g.payee}`, onclick: () => setPick(g.payee, null), html: icon("x") }));
      } else if (g.rule) {
        cat = h("div.imp-cat-cell", h("span.chip.rule", `Rule: ${g.rule.name} → ${S().ledger(g.rule.ledgerId)?.name}`), ro ? null : h("button.link.small", { type: "button", onclick: (e) => openPicker(e, g) }, "Change"));
      } else if (g.cardPayment) {
        cat = h("div.imp-cat-cell", h("span.chip.rule", "Credit Card Payments in Transit"), h("small.faint", "Waits for the other side"), ro ? null : h("button.link.small", { type: "button", onclick: (e) => openPicker(e, g) }, "Change"));
      } else {
        cat = h("div.imp-cat-cell", h("button.btn.sm.imp-pick", { type: "button", disabled: ro, onclick: (e) => openPicker(e, g), html: `${icon("plus")}<span>Pick a category</span>` }));
      }
      const cb = h("input", { type: "checkbox", checked: !!pick.rule, disabled: ro || !pick.ledgerId, "aria-label": `Save ${g.payee} as a rule` });
      cb.addEventListener("change", () => setPick(g.payee, { rule: cb.checked }));
      return h(`tr${rev.flash.has(`g:${g.payee}`) ? ".is-flash" : ""}`, h("td", h("b", g.payee), h("div.faint.xs.imp-raw", g.rows[0].desc)), h("td.num", String(g.rows.length)),
        h(`td.num.${g.total < 0 ? "neg" : "pos"}`, money(g.total, { sign: true })), h("td", cat),
        h("td", h("label.check.imp-rule", { title: pick.ledgerId ? "" : "Pick a category first" }, cb, h("span.small", "Save as a rule"))));
    });
    function openPicker(e, g) {
      UI().ledgerPicker(e.currentTarget, { onPick: (l) => setPick(g.payee, { ledgerId: l.id, by: "you", provider: null }), suggested: g.rule ? [g.rule.ledgerId] : undefined });
    }
    return sec("imp-cat", 2, secHead("Categorize", `${plural(groups.length, "payee")} in this file. Pick a category, or leave it and review it in your inbox. Your rules apply on their own.`, suggestBtn),
      h("div.table-wrap", h("table.t.imp-cat-t", h("thead", h("tr", h("th", "Payee"), h("th.num", "Rows"), h("th.num", "Total"), h("th", "Category"), h("th", h("span.sr-only", "Rule")))), h("tbody", rows))));
  }

  /* ---- 5. Rows grid ------------------------------------------------------- */
  function rowsGrid(b, acct, view, params) {
    const ro = S().isReadOnly();
    const groups = { all: () => true, new: (r) => !r.excluded && (r.status === "new" || (r.status === "possible" && r.decision === "post") || (r.status === "transfer")),
      decide: (r) => !r.excluded && (r.status === "possible" || r.status === "transfer") && !r.decision, skipped: (r) => r.excluded || r.status === "dup" || (r.status === "possible" && r.decision === "skip"), held: (r) => r.status === "held" || r.status === "invalid" };
    const counts = Object.fromEntries(Object.entries(groups).map(([k, f]) => [k, b.rows.filter(f).length]));
    const filt = UI().seg([{ value: "all", label: `All ${counts.all}` }, { value: "new", label: `Posting ${counts.new}` }, { value: "decide", label: `To decide ${counts.decide}` }, { value: "skipped", label: `Skipped ${counts.skipped}` }, { value: "held", label: `Held ${counts.held}` }],
      rev.filter, (v) => { rev.filter = v; redrawReview(view, params); }, { ariaLabel: "Show rows" });
    const shown = b.rows.filter(groups[rev.filter] || groups.all);
    const edit = (r) => rowDialog(b, acct, r, view, params);
    const tbody = h("tbody", shown.map((r) => h(`tr.imp-row.st-${r.excluded ? "excluded" : r.status}${rev.flash.has(r.id) ? ".is-settled" : ""}`,
      h("td.faint.num", String(r.n)),
      h("td.nowrap", r.date ? U.fmtDate(r.date, { year: r.date.slice(0, 4) !== U.today().slice(0, 4) }) : h("span.neg", "—")),
      h("td.imp-desc", h("b", r.payee), h("div.faint.xs", r.desc, r.edited ? " · edited" : "", r.added ? " · added by you" : "", r.invalid ? h("span.neg", ` · ${r.invalid}`) : "")),
      h(`td.num.${r.amount < 0 ? "neg" : "pos"}`, money(r.amount, { sign: true })),
      h("td", statusChip(r)),
      h("td.imp-acts", ro ? null : [UI().btn("", { sm: true, kind: "ghost", icon: "edit", title: `Edit row ${r.n}`, onClick: () => edit(r) }),
        UI().btn(r.excluded ? "Include" : "Exclude", { sm: true, kind: "ghost", onClick: () => { rev.flash.add(r.id); editBatch(b.id, (x) => { const y = x.rows.find((z) => z.id === r.id); y.excluded = !y.excluded; }); redrawReview(view, params); } })]))));
    const empty = !shown.length ? h("p.imp-quiet", "No rows in this view.") : null;
    return sec("imp-rows", 3, secHead("Rows", `Everything on the statement, in date order. Duplicates and held rows count toward the tie-out but don't post.`,
      ro ? null : UI().btn("Add a row", { sm: true, icon: "plus", onClick: () => rowDialog(b, acct, null, view, params) })),
    h("div.imp-filter", filt), h("div.table-wrap.imp-rows-wrap", h("table.t.imp-rows-t", h("thead", h("tr", h("th.num", "#"), h("th", "Date"), h("th", "Description"), h("th.num", "Amount"), h("th", "Status"), h("th", h("span.sr-only", "Actions")))), tbody)), empty);
  }
  function rowDialog(b, acct, r, view, params) {
    const owed = isOwed(acct);
    const date = UI().input({ type: "date", value: r?.date || "", id: "impRowDate" });
    const desc = UI().input({ value: r?.desc || "", id: "impRowDesc" });
    const amt = UI().input({ value: r ? plainAmt(Math.abs(r.amount)) : "", inputmode: "decimal", class: "num", id: "impRowAmt" });
    let dir = r ? (r.amount < 0 ? "out" : "in") : "out";
    const dirSeg = UI().seg([{ value: "out", label: owed ? "Charge" : "Money out" }, { value: "in", label: owed ? "Payment or credit" : "Money in" }], dir, (v) => { dir = v; }, { ariaLabel: "Direction" });
    const err = h("span.error", { hidden: true, role: "alert" });
    const d = UI().dialog({ title: r ? `Edit row ${r.n}` : "Add a row", body: h("div.stack",
      h("p.muted.small", r ? "Fix what the file got wrong. The change is kept with this import." : "Add a transaction that's on the statement but missing from the file."),
      UI().field("Date", date), UI().field("Description", desc), h("div.field", h("span.label", "Direction"), dirSeg), UI().field("Amount", amt), err),
    foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn(r ? "Save row" : "Add row", { kind: "primary", onClick: save })) });
    [date, desc, amt].forEach((x) => x.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }));
    function save() {
      const c = U.parseMoney(amt.value);
      const msg = !date.value ? "Pick a date." : !desc.value.trim() ? "Add a description." : !Number.isFinite(c) || c === 0 ? "Enter an amount like 42.50." : null;
      err.hidden = !msg; err.textContent = msg || "";
      if (msg) return;
      const amount = dir === "out" ? -Math.abs(c) : Math.abs(c);
      editBatch(b.id, (x) => {
        if (r) { const y = x.rows.find((z) => z.id === r.id); Object.assign(y, { date: date.value, desc: desc.value.trim(), payee: payeeFrom(desc.value), amount, invalid: null, edited: true, balance: null }); rev.flash.add(y.id); }
        else { const id = `r_add_${Date.now().toString(36)}`; x.rows.push({ id, n: x.rows.length + 1, date: date.value, desc: desc.value.trim(), payee: payeeFrom(desc.value), amount, balance: null, ref: "", invalid: null, added: true }); x.rows.sort((a, c2) => (a.date || "").localeCompare(c2.date || "")); rev.flash.add(id); }
      });
      d.close();
      redrawReview(view, params);
    }
  }
  function changeColumns(b, view, params) {
    const acct = S().account(b.accountId);
    const auto = autoMap(b.grid, b.kind);
    const p = { file: b.file, grid: b.grid, auto: { ...auto, reasons: [] }, mapping: { ...b.mapping, roles: [...b.mapping.roles] }, kind: b.kind, accountId: acct.id, source: b.source, remember: true };
    const sh = UI().sheet({ title: "Change columns", sub: `${esc(b.file)} · first 8 rows`, wide: true, body: mappingStep(p, { applyLabel: "Apply to this import", onCancel: () => sh.close(), onApply: (np) => {
      const built = buildRows(np.grid, np.mapping, np.kind);
      editBatch(b.id, (x) => {
        x.mapping = np.mapping; x.rows = built.rows;
        if (x.balancesFrom === "file" || x.balancesFrom == null) { x.beginning = built.beginning; x.ending = built.ending; x.balancesFrom = built.beginning != null ? "file" : null; }
      });
      if (np.remember) quietSave((data) => { const a = data.accounts.find((y) => y.id === acct.id); if (a) a.csvMapping = { sig: auto.sig, roles: [...np.mapping.roles], dateFmt: np.mapping.dateFmt, sign: np.mapping.sign }; });
      sh.close();
      UI().toast(`Read ${plural(built.rows.length, "row")} with the new columns.`);
      redrawReview(view, params);
    } }) });
  }

  /* ---- 6. Held rows ------------------------------------------------------- */
  function heldPanel(b, acct, held, view, params) {
    const co = S().company();
    const ro = S().isReadOnly();
    const set = (r, patch) => { rev.flash.add(r.id); editBatch(b.id, (x) => Object.assign(x.rows.find((z) => z.id === r.id), patch)); redrawReview(view, params); };
    const list = held.map((r) => {
      const state = r.heldAction === "dismiss" ? h("span.muted.small", "Dismissed. It won't post.")
        : r.heldAction === "correct" ? h("span.small", { html: `${icon("check")} Posts as a correction on ${esc(fmtFull(r.correction.date))} to ${esc(S().ledger(r.correction.ledgerId)?.name || "")}` }) : null;
      return h(`div.imp-held${rev.flash.has(r.id) ? ".is-settled" : ""}`,
        h("span.imp-held-ic", { html: icon("lock") }),
        h("div.grow", h("b", `${r.payee} · ${money(r.amount, { sign: true })}`), h("small.muted", `${fmtFull(r.date)} · ${r.desc}`), state),
        ro ? null : r.heldAction ? h("button.link.small", { type: "button", onclick: () => set(r, { heldAction: null, correction: null }) }, "Change")
          : h("div.row", UI().btn("Dismiss", { sm: true, kind: "ghost", onClick: () => set(r, { heldAction: "dismiss" }) }), UI().btn("Post as correction", { sm: true, onClick: () => correctionDialog(b, acct, r, view, params) })));
    });
    return sec("imp-heldp", 4, secHead("Held: closed period", `${plural(held.length, "row")} dated on or before ${fmtFull(lockDate(co))}, when the books are closed. They count toward the tie-out but never post. Dismiss each one, or post it as a correction in an open month.`), h("div.stack", list));
  }
  function correctionDialog(b, acct, r, view, params) {
    const co = S().company();
    const first = firstOpenDay(co) || U.today();
    let ledgerId = r.correction?.ledgerId || MB.ai.suggest({ ...r, accountId: acct.id, id: null })?.ledgerId || null;
    const catBtn = h("button.btn.imp-cat-pick", { type: "button" });
    const drawCat = () => { const l = S().ledger(ledgerId); catBtn.innerHTML = l ? `<span class="dot" style="--c:${S().ledgerColor(l)}"></span><span>${esc(l.name)}</span>` : `${icon("plus")}<span>Pick a category</span>`; };
    catBtn.addEventListener("click", () => UI().ledgerPicker(catBtn, { onPick: (l) => { ledgerId = l.id; drawCat(); } }));
    drawCat();
    const date = UI().input({ type: "date", value: r.correction?.date || first, min: first, max: U.today() > first ? U.today() : first });
    const note = h("textarea.textarea", { rows: 2, placeholder: "Why it's corrected now, for your accountant" }, r.correction?.note || "");
    const err = h("span.error", { hidden: true, role: "alert" });
    UI().dialog({ title: "Post as a correction", body: h("div.stack",
      h("p.muted", `${r.desc} · ${money(r.amount, { sign: true })} on ${fmtFull(r.date)} is in a closed month. A prior-period correction books it in the first open month instead and is listed for your accountant.`),
      h("div.field", h("span.label", "Category"), catBtn), UI().field("Correction date", date, { hint: `On or after ${fmtFull(first)}, the first open day.` }), UI().field("Note", note), err),
    foot: (api) => frag(UI().btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI().btn("Use this correction", { kind: "primary", onClick: () => {
      const msg = !ledgerId ? "Pick a category." : !date.value || date.value < first ? `Pick a date on or after ${fmtFull(first)}.` : null;
      err.hidden = !msg; err.textContent = msg || "";
      if (msg) return;
      rev.flash.add(r.id);
      editBatch(b.id, (x) => Object.assign(x.rows.find((z) => z.id === r.id), { heldAction: "correct", correction: { ledgerId, date: date.value, note: note.value.trim() } }));
      api.close(); redrawReview(view, params);
    } })) });
  }

  /* ---- 7. Footer ---------------------------------------------------------- */
  function footerBar(b, acct, view, params) {
    const p = plan(b);
    const bl = blockers(b);
    const ro = S().isReadOnly();
    const n = p.post.length;
    const parts = [`${plural(n, "to post", "to post")}`];
    if (p.dup.length) parts.push(`${p.dup.length} duplicate${p.dup.length === 1 ? "" : "s"} skipped`);
    if (p.transfers.length) parts.push(`${plural(p.transfers.length, "transfer")}`);
    if (p.held.length) parts.push(`${p.held.length} held`);
    if (p.excluded.length) parts.push(`${p.excluded.length} excluded`);
    const post = UI().btn(n ? `Post ${plural(n, "transaction")}` : bl.length ? "Post transactions" : "Record this statement", { kind: "primary", icon: "check", disabled: !!bl.length || ro, onClick: () => {
      rev.first = true; rev.justPosted = b.id; // the post re-renders this screen synchronously
      if (!postBatch(b.id)) { rev.first = false; rev.justPosted = null; }
    } });
    if (bl.length) post.setAttribute("aria-describedby", "impBlock");
    return h("div.imp-footer.data", { style: { "--i": 5 } },
      h("div.grow", h("b.num", parts.join(" · ")),
        bl.length ? h("p.imp-blocker", { id: "impBlock", html: `${icon("lock")}<span>${bl.map((x) => esc(x.text)).join(" ")}</span>` }) : h("p.imp-ready", { html: `${icon("check")}<span>Ready. Posting adds these to ${esc(acct.name)} for you to review.</span>` })),
      ro ? null : UI().btn("Discard", { kind: "ghost", onClick: () => discardBatch(b.id, () => MB.app.go("import", { kind: classOf(acct.kind), accountId: acct.id, back: params.back })) }),
      post);
  }

  /* ---- After posting ------------------------------------------------------ */
  function postedSummary(b, acct, params) {
    const c = b.counts || { posted: 0 };
    const ents = S().entries().filter((e) => e.batchId === b.id && e.accountId);
    const sugg = ents.filter((e) => !e.reviewed && (e.suggestion || e.method === "ai")).length, ruled = ents.filter((e) => e.method === "rule").length, unrev = ents.filter((e) => !e.reviewed).length;
    const celebrate = rev.justPosted === b.id && animOK();
    const settingUp = S().company().kind === "working" && !S().company().onboardedAt;
    rev.justPosted = null;
    const row = (label, v) => h("div.imp-sum-row", h("span.muted", label), h("b.num", String(v)));
    return h("section.card.data.imp-posted", { style: { "--i": 0 } },
      h(`div.imp-posted-seal${celebrate ? ".draw" : ""}`, { html: `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="28"/><path d="M20 33l8 8 16-17"/></svg>` }),
      h("h2", `Posted ${plural(c.posted, "transaction")} to ${acct.name}`),
      h("p.imp-sum-line", summaryText(c)),
      h("div.imp-sum-grid", row("Waiting in your inbox", unrev), row("Categorized by rules", ruled), row("With a suggestion to check", sugg), row("Duplicates skipped", c.duplicates || 0), row("Transfers matched", c.transfers || 0), row("Held for a closed period", c.held || 0)),
      // While a business is mid-setup the shell keeps every other screen behind onboarding, so lead back there.
      settingUp ? h("p.muted.small", "You'll review them in your inbox once setup is done.") : null,
      h("div.row.wrap.imp-posted-acts",
        settingUp ? UI().btn("Back to setup", { kind: "primary", icon: "back", onClick: () => MB.app.go("onboarding", { step: 4 }) }) : null,
        settingUp ? null : UI().btn("Review them in your inbox", { kind: "primary", icon: "inbox", onClick: () => MB.app.go("inbox") }),
        settingUp ? null : UI().btn("See them in Transactions", { icon: "list", onClick: () => MB.app.go("transactions", { filter: { batchId: b.id } }) }),
        UI().btn("Import another statement", { kind: "ghost", icon: "upload", onClick: () => MB.app.go("import", { kind: classOf(acct.kind), accountId: acct.id, back: params.back }) }),
        !settingUp && params.back === "onboarding" ? UI().btn("Back to setup", { kind: "ghost", icon: "back", onClick: () => MB.app.go("onboarding", { step: 4 }) }) : null),
      h("p.faint.xs", `Posted ${b.postedAt ? fmtFull(b.postedAt.slice(0, 10)) : ""}. Undo from the toast now, or later from the account's import history while the period is open.`));
  }

  MB.screen("import", { title: "Import a statement", icon: "upload", nav: "accounts", render: (view, params) => { importHost = view; renderImport(view, params); } });
  MB.screen("import-review", { title: "Review an import", icon: "upload", nav: "accounts", hidden: true, render: (view, params) => { reviewHost = view; renderReview(view, params); } });
})();
