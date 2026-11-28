/* Maslow Books prototype — Close the month + Tax center (Plan 4: tax-ready books).
   Routes: close, taxes-summary, taxes-mapping, taxes-1099, taxes-year-end, taxes-dates.
   Owner: Close & tax builder. Reads MB.store / MB.ledger; every write goes through MB.store.mutate/act. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const UI = MB.ui;
  const S = MB.store;
  const L = MB.ledger;
  const { h, esc, icon, money, fmtDate } = U;

  /* ================================================================ Shared helpers */
  const long = (iso) => fmtDate(iso, { year: true });
  const monthName = (key) => U.monthLabel(key, true).split(" ")[0];
  const monthLong = (key) => U.monthLabel(key, true);
  const prefs = () => S.prefs() || {};
  const calm = () => U.reduced() || ["reduced", "off", "none"].includes(prefs().motion);
  const readOnly = () => S.isReadOnly();
  const RO_NOTE = "The Mercury mirror is read-only. Switch to your books to make changes.";
  const maskId = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length >= 4 ? `••-•••${d.slice(-4)}` : ""; };
  const pageHead = (title, sub, actions) => {
    const el = h("div.page-head", h("div", h("h1", title), sub ? h("p", { html: sub }) : null));
    if (actions) el.append(h("div.actions", actions));
    return el;
  };
  const tx = (ids, label) => () => MB.app.go("transactions", { ids, label });
  /* MB.ui.dialog/sheet append a returned array as text, so hand them a fragment instead. */
  const toFrag = (v) => { if (!Array.isArray(v)) return v; const f = document.createDocumentFragment(); v.flat().filter(Boolean).forEach((n) => f.append(n)); return f; };
  const wrap = (c) => (typeof c === "function" ? (api) => toFrag(c(api)) : toFrag(c));
  const dialog = (o) => UI.dialog({ ...o, body: wrap(o.body), foot: wrap(o.foot) });
  const sheet = (o) => UI.sheet({ ...o, body: wrap(o.body), foot: wrap(o.foot) });

  function download(name, text, type = "text/csv") {
    const blob = new Blob([text], { type: `${type};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: name, style: { display: "none" } });
    document.body.append(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 400);
  }
  const csvCell = (v) => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\n");
  const dollars = (c) => (c / 100).toFixed(2);
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {
      try { const t = h("textarea", { style: { position: "fixed", opacity: 0 } }, text); document.body.append(t); t.select(); const ok = document.execCommand("copy"); t.remove(); return ok; } catch { return false; }
    }
  }

  /* ================================================================ CLOSE */
  let celebrate = null; // {key, end, income, out, net, played}
  let closeNote = "";
  let moverOpen = false;
  let rafId = 0;
  U.on("route", (r) => { if (r !== "close") celebrate = null; });

  /** Latest date we have data for, per source account. */
  function importedThrough(a) {
    const m = S.d()?.mercury;
    if (a.source === "mercury" && m?.connected && m.lastSync) return m.lastSync.slice(0, 10);
    let last = "";
    for (const e of S.entries()) if (e.accountId === a.id && e.date > last) last = e.date;
    for (const b of S.batches()) if (b.accountId === a.id && b.coversThrough && b.coversThrough > last) last = b.coversThrough;
    return last;
  }

  function recurringLabel(r, key) {
    return /depreciation/i.test(r.name) ? `Post ${monthName(key)} depreciation` : `Post ${r.name}`;
  }

  /** Live checklist for closing `key` (YYYY-MM). Only activity inside the window blocks; older problems are carry-over. */
  function closeModel() {
    const co = S.company();
    const key = MB.app.nextCloseMonth();
    const end = U.endOfMonth(key);
    const start = co.closedThrough ? U.addDays(co.closedThrough, 1) : co.booksStart;
    const inWin = (d) => !!d && d >= start && d <= end;
    const name = monthName(key);
    const bank = S.entries().filter((e) => e.accountId && !e.pending && !e.voided && inWin(e.date));
    const items = [];

    // 1. Reviewed
    const unrev = bank.filter((e) => !e.reviewed);
    items.push({ id: "review", title: `Transactions reviewed through ${fmtDate(end)}`, ok: !unrev.length, count: unrev.length,
      sub: unrev.length ? `${unrev.length} ${unrev.length === 1 ? "transaction is" : "transactions are"} waiting in your inbox` : `All ${bank.length} transactions in ${name} are reviewed`,
      action: unrev.length ? { label: "Review", icon: "inbox", run: () => MB.app.go("inbox") } : null });

    // 2. Uncategorized
    const unc = bank.filter((e) => S.isUncategorized(e));
    const uncAmt = U.sum(unc, (e) => Math.abs(e.amount));
    items.push({ id: "uncat", title: "Nothing uncategorized", ok: !unc.length, count: unc.length,
      sub: unc.length ? `${unc.length} uncategorized · ${money(uncAmt)}` : "Every transaction has a category",
      action: unc.length ? { label: "Categorize", icon: "list", run: tx(unc.map((e) => e.id), `Uncategorized in ${name}`) } : null });

    // 3. Cleanup tasks (the live clearing check is item 4, not counted twice)
    const open = S.tasks().filter((t) => !t.live);
    const taskDates = (t) => (t.entryIds || []).map((id) => S.entry(id)?.date).filter(Boolean);
    const winTasks = open.filter((t) => !t.entryIds?.length || taskDates(t).some(inWin));
    const carryTasks = open.filter((t) => t.entryIds?.length && !taskDates(t).some(inWin) && taskDates(t).every((d) => d < start));
    items.push({ id: "tasks", title: "Cleanup tasks resolved", ok: !winTasks.length, count: winTasks.length,
      sub: winTasks.length ? winTasks.slice(0, 2).map((t) => S.taskMeta(t.kind).title).join(" · ") + (winTasks.length > 2 ? ` · ${winTasks.length - 2} more` : "") : "No open cleanup tasks in this period",
      carry: carryTasks.length ? `${carryTasks.length} carried over from closed months — fix ${carryTasks.length === 1 ? "it" : "them"} with a correcting entry. ${carryTasks.length === 1 ? "It doesn't" : "They don't"} block closing.` : "",
      action: winTasks.length ? { label: "Resolve", icon: "inbox", run: () => MB.app.go("inbox") } : null });

    // 4. Transfers clear to zero
    // A clearing ledger passes when it nets to zero at month end, or when this month's own activity nets to zero
    // (older leftovers are noted, never blocking). A prior-period correction posted this month that settles an old
    // leg makes the cumulative balance zero, so it must pass even though the month's own activity isn't zero.
    const clearing = ["19000", "19300"].map((c) => S.ledgerByCode(c)).filter(Boolean).map((l) => ({ l, win: L.raw(l.id, { from: start, to: end }), cum: L.raw(l.id, { to: end }), carry: co.closedThrough ? L.raw(l.id, { to: co.closedThrough }) : 0 }));
    const off = clearing.filter((c) => c.win !== 0 && c.cum !== 0);
    const carryOff = clearing.filter((c) => c.carry !== 0 && c.cum !== 0);
    items.push({ id: "transfers", title: "Transfers clear to zero", ok: !off.length, count: off.length,
      sub: off.length ? off.map((c) => `${c.l.name} is off by ${money(Math.abs(c.win))}`).join(" · ") : `Both sides of every ${name} transfer are in the books`,
      carry: carryOff.length ? `${carryOff.map((c) => `${c.l.name}: ${money(Math.abs(c.carry))}`).join(" · ")} carried over from closed months — fix with a correcting entry.` : "",
      action: off.length ? { label: open.some((t) => t.kind === "cardPaymentToCardPayable" && taskDates(t).some(inWin)) ? "Fix in inbox" : "See ledger", icon: "sync",
        run: () => (open.some((t) => t.kind === "cardPaymentToCardPayable" && taskDates(t).some(inWin)) ? MB.app.go("inbox") : MB.app.go("reports-gl", { ledgerId: off[0].l.id })) } : null });

    // 5. Imported through month end
    const accts = S.accounts().filter((a) => !a.archived && (!a.openingDate || a.openingDate <= end));
    const behind = accts.map((a) => ({ a, through: importedThrough(a) })).filter((x) => !x.through || x.through < end);
    items.push({ id: "imported", title: `Every account imported through ${fmtDate(end)}`, ok: !behind.length, count: behind.length,
      sub: !accts.length ? "No accounts yet" : behind.length ? behind.map((x) => `${x.a.name} ${x.through ? `through ${fmtDate(x.through)}` : "has no data"}`).join(" · ") : `${accts.length} ${accts.length === 1 ? "account" : "accounts"} up to date`,
      action: behind.length ? { label: "Import", icon: "upload", run: () => MB.app.go("import", { accountId: behind[0].a.id, kind: behind[0].a.kind === "creditCard" ? "card" : "bank" }) } : null });

    // 6. Reconciled through month end
    const unrecon = accts.filter((a) => !a.reconciledThrough || a.reconciledThrough < end);
    items.push({ id: "reconciled", title: `Accounts reconciled through ${fmtDate(end)}`, ok: !unrecon.length, count: unrecon.length,
      sub: unrecon.length ? unrecon.map((a) => `${a.name} ${a.reconciledThrough ? `through ${fmtDate(a.reconciledThrough)}` : "not reconciled yet"}`).join(" · ") : "Statement balances match the books",
      action: unrecon.length ? { label: "Reconcile", icon: "check", run: () => MB.app.go("reconcile", { accountId: unrecon[0].id }) } : null });

    // 7. Recurring entries posted
    const due = (S.d()?.recurring || []).filter((r) => r.active && r.next && r.next <= end);
    items.push({ id: "recurring", title: "Recurring entries posted", ok: !due.length, count: due.length,
      sub: due.length ? due.map((r) => `${r.name}: ${money(Math.abs(r.lines[0][1]))} due ${fmtDate(r.next)}`).join(" · ") : (S.d()?.recurring || []).length ? `Recurring entries are posted through ${name}` : "No recurring entries",
      action: due.length ? { label: recurringLabel(due[0], key), icon: "journal", write: true, run: () => postRecurring(due, key, start) } : null });

    // 8. Spending checked against previous month
    const prev = U.addMonths(key, -1);
    const movers = L.movers(`${key}-01`, end, `${prev}-01`, U.endOfMonth(prev), 6);
    const big = movers.filter((m) => m.ledger.type === "expense" && Math.abs(m.delta) >= 10000 && (m.prev === 0 || Math.abs(m.delta) / Math.abs(m.prev) > 0.25));
    const rev = S.d()?.closeReviews?.[key];
    const pct = (m) => (m.prev ? `${m.delta > 0 ? "up" : "down"} ${Math.round(Math.abs(m.delta / m.prev) * 100)}%` : "new");
    items.push({ id: "spending", title: `Spending checked against ${monthName(prev)}`, ok: !!rev || !big.length, count: rev ? 0 : big.length, movers, big,
      sub: rev ? (rev.at ? `Reviewed by ${rev.by || "you"} on ${fmtDate(String(rev.at).slice(0, 10))}` : "Reviewed") : big.length ? big.slice(0, 2).map((m) => `${m.ledger.name} ${pct(m)} (${money(m.delta, { sign: true })})`).join(" · ") : `No category moved more than 25% from ${monthName(prev)}`,
      action: !rev && big.length ? { label: "Mark as reviewed", icon: "check", write: true, run: () => S.act(`Marked ${name} spending as reviewed`, (data) => { (data.closeReviews ||= {})[key] = { at: new Date().toISOString(), by: S.user().name }; }, `${name} spending marked as reviewed`) } : null });

    const passing = items.filter((i) => i.ok).length;
    return { co, key, end, start, name, items, passing, ready: passing === items.length, over: end < U.today() };
  }

  /** Post every due occurrence of each recurring entry (one Undo reverts all of it). */
  function postRecurring(due, key, start) {
    S.act(`Posted ${monthName(key)} recurring entries`, (data) => {
      for (const r of due) {
        const rec = data.recurring.find((x) => x.id === r.id);
        const end = U.endOfMonth(key);
        while (rec.next <= end) {
          const date = rec.next < start ? start : rec.next;
          const lines = rec.lines.map(([code, amt]) => ({ ledgerId: S.ledgerByCode(code).id, amount: amt }));
          const e = S.addJournal({ date, memo: rec.memo || rec.name, lines });
          const je = data.entries.find((x) => x.id === e.id);
          if (je) je.recurringId = rec.id;
          const [y, m] = rec.next.split("-").map(Number);
          const nk = U.addMonths(`${y}-${String(m).padStart(2, "0")}`, 1);
          const day = Math.min(rec.day || Number(rec.next.slice(8)), Number(U.endOfMonth(nk).slice(8)));
          rec.next = `${nk}-${String(day).padStart(2, "0")}`;
        }
      }
    }, `Posted ${due.map((r) => r.name.toLowerCase()).join(", ")} for ${monthName(key)}`);
  }

  function checkRow(it, i) {
    const row = h(`div.close-step.data${it.ok ? ".is-done" : ""}`, { style: { "--i": i }, "data-check": it.id });
    const mark = h("span.close-check", { "aria-hidden": "true", html: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>' });
    const text = h("div.close-step-text", h("b", it.title, h("span.sr-only", it.ok ? " — passes" : " — needs attention")), h("small", it.sub));
    if (it.carry) text.append(h("small.close-carry", { html: `${icon("info")}<span>${esc(it.carry)}</span>` }));
    if (it.id === "spending" && it.movers.length) {
      const tog = h("button.link.close-movers-toggle", { type: "button", "aria-expanded": String(moverOpen), onclick: () => { moverOpen = !moverOpen; MB.app.refresh(); } }, moverOpen ? "Hide what moved" : "Show what moved");
      text.append(tog);
      if (moverOpen) {
        const t = h("table.t.close-movers");
        t.innerHTML = `<thead><tr><th>Category</th><th class="num">Before</th><th class="num">This month</th><th class="num">Change</th></tr></thead><tbody>${it.movers.map((m) => `<tr><td>${esc(m.ledger.name)}</td><td class="num">${money(m.prev)}</td><td class="num">${money(m.cur)}</td><td class="num ${m.delta > 0 === (m.ledger.type === "expense") ? "neg" : "pos"}">${money(m.delta, { sign: true })}</td></tr>`).join("")}</tbody>`;
        text.append(h("div.table-wrap", t));
      }
    }
    row.append(mark, text);
    const side = h("div.close-step-side");
    if (it.ok) side.append(h("span.close-done-label", "Done"));
    else {
      side.append(h("span.chip.warn.num", String(it.count)));
      if (it.action) {
        const disabled = it.action.write && readOnly();
        side.append(UI.btn(it.action.label, { sm: true, kind: it.action.write ? "primary" : "", icon: it.action.icon, disabled, title: disabled ? RO_NOTE : undefined, onClick: it.action.run }));
      }
    }
    row.append(side);
    return row;
  }

  function renderClose(view) {
    const co = S.company();
    if (celebrate && (!co.closedThrough || co.closedThrough < celebrate.end)) celebrate = null;
    if (celebrate) { renderCelebration(view); return () => cancelAnimationFrame(rafId); }
    const m = closeModel();
    const ro = readOnly();
    const lead = ro ? "This is the read-only Mercury mirror. You can see the checklist, but closing happens in your books."
      : !m.over ? `${m.name} ends on ${long(m.end)}. You can get ahead on the checklist now and close once the month is over.`
      : m.ready ? `Everything checks out. Hold the button to lock ${m.name}.`
      : `${m.passing} of ${m.items.length} checks pass. Finish the rest and ${m.name} can be locked.`;
    view.append(pageHead(`Close ${monthLong(m.key).replace(` ${U.today().slice(0, 4)}`, "")}`, esc(lead)));

    const page = h("div.page.enter.close-page");
    const main = h("div.close-main", { style: { "--i": 0 } });
    const meter = h("div.close-progress", { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": m.items.length, "aria-valuenow": m.passing, "aria-label": "Checks passing" });
    meter.innerHTML = `<span class="num">${m.passing}<small>/${m.items.length}</small></span><span class="close-progress-bar"><i style="--w:${(m.passing / m.items.length) * 100}%"></i></span><small class="faint">${fmtDate(m.start)} – ${fmtDate(m.end, { year: true })}</small>`;
    main.append(meter);
    const steps = h("div.close-steps");
    m.items.forEach((it, i) => steps.append(checkRow(it, i)));
    main.append(steps);

    // Hold to close
    const canHold = m.ready && m.over && !ro;
    const label = ro ? "Closing is off in the read-only mirror" : !m.over ? `${m.name} ends ${fmtDate(m.end)}` : m.ready ? `Hold to close ${m.name}` : `Finish ${m.items.length - m.passing} more ${m.items.length - m.passing === 1 ? "check" : "checks"} to close`;
    const hold = UI.holdButton(label, { ms: 1400, disabled: !canHold, onDone: () => doClose(m) });
    hold.classList.add("close-hold");
    hold.setAttribute("aria-describedby", "closeHoldHint");
    const note = UI.input({ placeholder: "Optional note for your accountant", value: closeNote, "aria-label": "Close note", disabled: !canHold });
    note.addEventListener("input", () => { closeNote = note.value; });
    const holdBox = h("div.close-hold-box", canHold ? note : null, hold,
      h("p.faint.close-hint", { id: "closeHoldHint", html: `Press and hold, or hold <kbd>Space</kbd>. Closing locks every entry through ${esc(long(m.end))} so nothing changes by accident. You can reopen it below.` }));
    main.append(holdBox);
    page.append(main, historyCard(co, { "--i": 1 }));
    view.append(page);
    return () => cancelAnimationFrame(rafId);
  }

  function doClose(m) {
    const p = L.pnl(`${m.key}-01`, m.end);
    celebrate = { key: m.key, end: m.end, income: p.totalIncome, out: p.totalCogs + p.totalExpenses, net: p.net, played: false };
    try { S.closeThrough(m.end, closeNote.trim()); }
    catch (e) { celebrate = null; S.report(e); return; }
    closeNote = "";
    UI.toast(`Books closed through ${long(m.end)}`, { undo: () => S.undo() });
  }

  function renderCelebration(view) {
    const c = celebrate;
    const mode = calm() ? "off" : prefs().celebrate || "full";
    const animate = !c.played && mode !== "off";
    const name = monthName(c.key);
    const page = h("div.page.close-page");
    const done = h(`section.close-done.is-${mode}${animate ? "" : ".is-static"}`, { "aria-live": "polite" });
    const canvas = h("canvas.close-motes", { "aria-hidden": "true" });
    if (mode === "full" && animate) done.append(canvas);
    done.append(h("div.close-seal", { html: `<svg viewBox="0 0 150 150" aria-hidden="true"><defs><linearGradient id="close-seal-grad" x1="0" x2="1" y1="0" y2="1"><stop offset="0" style="stop-color:var(--m-teal)"/><stop offset=".55" style="stop-color:var(--m-purple)"/><stop offset="1" style="stop-color:var(--m-hot-pink)"/></linearGradient></defs><circle class="halo" cx="75" cy="75" r="70"/><circle class="r" cx="75" cy="75" r="70" transform="rotate(-90 75 75)"/><path class="tick" d="M48 77l18 18 37-40"/></svg>` }));
    done.append(h("h2", `${name} is closed`), h("p.close-done-sub", `Your books are locked through ${long(c.end)}. ${name}'s reports are final.`));
    const stats = h("div.close-stats.data");
    const stat = (label, cents, cls = "") => { const b = h(`b.num${cls}`, animate && mode === "full" ? money(0, { dp: 0 }) : money(cents, { dp: 0 })); stats.append(h("div", b, h("small", label))); return [b, cents]; };
    const nums = [stat("Money in", c.income), stat("Money out", c.out), stat("Profit", c.net, c.net < 0 ? ".neg" : "")];
    done.append(stats);
    const next = MB.app.nextCloseMonth();
    const nextOver = U.endOfMonth(next) < U.today();
    const acts = h("div.row.wrap.close-done-actions",
      UI.btn(`See ${name}'s report`, { kind: "primary", icon: "reports", onClick: () => { Object.assign(MB.app.period, { from: `${c.key}-01`, to: c.end, preset: "custom" }); MB.app.go("reports-pnl"); } }),
      nextOver ? UI.btn(`Close ${monthName(next)}`, { icon: "lock", onClick: () => { celebrate = null; MB.app.refresh(); } })
        : h("span.faint.small", `${monthName(next)} can close after ${fmtDate(U.endOfMonth(next))}.`));
    done.append(acts);
    page.append(done, historyCard(S.company(), {}));
    view.append(page);
    if (animate) {
      c.played = true;
      if (mode === "full") {
        nums.forEach(([el, cents], i) => UI.countUp(el, cents, { dp: 0, delay: 1250 + i * 120, dur: 1100 }));
        requestAnimationFrame(() => motes(canvas));
      }
    }
  }

  /** Light motes drifting up from the seal: a calm celebration, not confetti. */
  function motes(canvas) {
    if (!canvas.isConnected) return;
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(2, devicePixelRatio || 1);
    const W = (canvas.width = canvas.offsetWidth * dpr), H = (canvas.height = canvas.offsetHeight * dpr);
    const cs = getComputedStyle(document.documentElement);
    const colors = ["--m-teal", "--m-purple", "--m-hot-pink", "--m-orange"].map((v) => cs.getPropertyValue(v).trim() || "#73c1ae");
    const cy = 115 * dpr;
    const list = Array.from({ length: 80 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * 150 * dpr, y: cy + (Math.random() - 0.5) * 40 * dpr,
      vx: (Math.random() - 0.5) * 1.8 * dpr, vy: -(0.9 + Math.random() * 2.6) * dpr,
      r: (0.9 + Math.random() * 2.2) * dpr, life: 0, max: 80 + Math.random() * 100, c: colors[(Math.random() * colors.length) | 0],
    }));
    let frame = 0;
    const draw = () => {
      if (!canvas.isConnected) return;
      ctx.clearRect(0, 0, W, H);
      if (frame > 55) list.forEach((p) => {
        p.life++; p.x += p.vx; p.y += p.vy; p.vy *= 0.985; p.vx *= 0.99;
        const a = Math.max(0, 1 - p.life / p.max);
        ctx.globalAlpha = a; ctx.fillStyle = p.c; ctx.shadowColor = p.c; ctx.shadowBlur = 10 * dpr;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      });
      frame++;
      if (frame < 260) rafId = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, W, H);
    };
    rafId = requestAnimationFrame(draw);
  }

  function historyCard(co, style) {
    const card = h("section.card.data.close-history", { style });
    const ro = readOnly();
    const floor = co.taxesFiledThrough;
    card.append(h("div.card-head", h("h3", "Close history"), h("span.spacer"),
      co.closedThrough ? UI.btn("Reopen…", { sm: true, icon: "unlock", disabled: ro, title: ro ? RO_NOTE : undefined, onClick: () => reopenDialog() }) : null));
    const facts = h("dl.kv.close-facts");
    facts.innerHTML = `<dt>Books closed through</dt><dd>${co.closedThrough ? `<span class="chip locked">${icon("lock")}${esc(long(co.closedThrough))}</span>` : "Not closed yet"}</dd>
      <dt>Taxes filed through</dt><dd>${floor ? esc(long(floor)) : "Not set"} <button type="button" class="link close-settings-link">Change in Settings</button></dd>`;
    facts.querySelector(".close-settings-link").addEventListener("click", () => MB.app.go("settings-books"));
    card.append(facts);
    if (floor) card.append(h("p.faint.small", `Years up to ${long(floor)} stay locked because your taxes for them are filed.`));
    const list = [...(S.d()?.closes || [])].sort((a, b) => String(b.at).localeCompare(String(a.at)));
    if (!list.length) { card.append(UI.empty(co.closedThrough ? { title: "No close history recorded", text: "This business was closed before its history was kept here. New closes and reopens will show up with who did them and when.", orb: false } : { title: "No closes yet", text: "When you close your first month it shows up here, with who closed it and when.", orb: false })); return card; }
    const ol = h("ol.close-log");
    list.forEach((c, i) => {
      const re = c.kind === "reopen";
      const li = h(`li${re ? ".is-reopen" : ""}${i === 0 ? ".is-latest" : ""}`);
      li.innerHTML = `<span class="close-log-ic">${icon(re ? "unlock" : "lock")}</span><div><b>${re ? "Reopened to" : "Closed through"} ${esc(long(c.through))}</b><small>${esc(c.by)} · ${esc(fmtDate(String(c.at).slice(0, 10), { year: true }))}${String(c.at).length > 10 ? ` at ${esc(new Date(c.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }))}` : ""}</small>${c.note ? `<p>${re ? "Reason: " : "Note: "}${esc(c.note)}</p>` : ""}</div>`;
      ol.append(li);
    });
    card.append(ol);
    return card;
  }

  function reopenDialog() {
    const co = S.company();
    const floor = co.taxesFiledThrough;
    const opts = [];
    let k = U.addMonths(U.monthKey(co.closedThrough), -1);
    const minKey = U.addMonths(U.monthKey(co.booksStart), -1);
    while (k >= minKey) { const e = U.endOfMonth(k); if (floor && e < floor) break; opts.push(e); k = U.addMonths(k, -1); }
    const blocked = !opts.length;
    const sel = UI.select(opts.map((d) => ({ value: d, label: long(d) })), opts[0]);
    const reason = h("textarea.textarea", { placeholder: "For example: reclassify a contractor payment my accountant flagged", "aria-label": "Reason for reopening", rows: 3 });
    const typed = UI.input({ placeholder: opts[0] || "", "aria-label": "Type the date to confirm", autocomplete: "off" });
    const err = h("span.error", { role: "alert" });
    const typedLabel = h("label");
    const setTypedLabel = () => { typedLabel.textContent = `Type ${sel.value} to confirm`; typed.placeholder = sel.value; };
    const ok = UI.btn("Reopen books", { kind: "danger", icon: "unlock", disabled: true });
    const valid = () => { ok.disabled = blocked || !reason.value.trim() || typed.value.trim() !== sel.value; };
    [reason, typed].forEach((x) => x.addEventListener("input", () => { err.textContent = ""; valid(); }));
    sel.addEventListener("change", () => { setTypedLabel(); valid(); });
    const body = h("div.stack");
    body.append(h("p.muted", `Books are closed through ${long(co.closedThrough)}. Entries after the date you keep become editable again.`));
    if (floor) body.append(UI.callout(blocked ? "warn" : "info", `Taxes are filed through ${long(floor)}`, blocked ? `The books can't reopen before that, so nothing can be reopened right now. To reopen, change “Taxes filed through” in Settings first.` : "The books can't reopen before that. Earlier years stay locked.", "lock"));
    if (!blocked) {
      setTypedLabel();
      typed.id = "close-reopen-typed"; typedLabel.setAttribute("for", typed.id);
      body.append(UI.field("Keep books closed through", sel, { hint: `Everything after this date reopens. The earliest you can choose is ${long(opts.at(-1))}.` }),
        UI.field("Reason (kept in the close history for your accountant)", reason),
        h("div.field", typedLabel, typed), err);
    } else body.append(h("button.link", { type: "button", onclick: () => { d.close(); MB.app.go("settings-books"); } }, "Go to Settings → Books"));
    const d = dialog({ title: "Reopen the books", body, foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), ok] });
    ok.addEventListener("click", () => {
      try {
        celebrate = null;
        S.reopenTo(sel.value, reason.value.trim());
        d.close();
        UI.toast(`Books reopened: now closed through ${long(sel.value)}`, { undo: () => S.undo() });
      } catch (e) { if (e instanceof S.BooksError) err.textContent = e.message; else S.report(e); }
    });
  }

  MB.screen("close", {
    title: () => `Close ${monthName(MB.app.nextCloseMonth())}`,
    icon: "lock",
    render: renderClose,
  });

  /* ================================================================ TAX — shared */
  const TODAY = U.today();
  const CUR_YEAR = Number(TODAY.slice(0, 4));
  const defaultYear = () => (TODAY < `${CUR_YEAR}-04-15` ? CUR_YEAR - 1 : CUR_YEAR);
  let taxYear = defaultYear();
  const FORMS = { s_corp_1120s: "Form 1120-S", schedule_c: "Schedule C (Form 1040)", partnership_1065: "Form 1065", c_corp_1120: "Form 1120" };
  const IRS = {
    meals: "https://www.irs.gov/publications/p463",
    nec: "https://www.irs.gov/forms-pubs/about-form-1099-nec",
    est: "https://www.irs.gov/businesses/small-businesses-self-employed/estimated-taxes",
    f1120s: "https://www.irs.gov/forms-pubs/about-form-1120-s",
    reasonable: "https://www.irs.gov/businesses/small-businesses-self-employed/s-corporation-compensation-and-medical-insurance-issues",
  };
  const extLink = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
  const yearRange = (year) => ({ from: `${year}-01-01`, to: `${year}-12-31` });
  const inYear = (d, year) => d && d.slice(0, 4) === String(year);

  function taxYears() {
    const co = S.company();
    const start = Math.min(Number((co?.booksStart || TODAY).slice(0, 4)), CUR_YEAR - 1);
    const out = [];
    for (let y = CUR_YEAR; y >= start; y--) out.push(y);
    return out;
  }
  function yearPicker() {
    const wrap = h("div.tax-year", h("span.faint.small", "Tax year"));
    wrap.append(UI.seg(taxYears().map(String), String(taxYear), (v) => { taxYear = Number(v); MB.app.refresh(); }, { ariaLabel: "Tax year" }));
    return wrap;
  }
  const TAX_TABS = [["taxes-summary", "Summary"], ["taxes-mapping", "Mapping"], ["taxes-1099", "1099s"], ["taxes-year-end", "Year end"], ["taxes-dates", "Dates"]];
  function taxTabs(active) {
    const t = UI.tabs(TAX_TABS.map(([id, label]) => ({ id, label })), active, (id) => MB.app.go(id));
    t.classList.add("tax-tabs");
    return t;
  }
  const disclaimer = () => h("div.tax-disclaimer", { role: "note", html: `${icon("info")}<span>${esc(MB.chart.DISCLAIMER)}</span>` });
  const formName = () => FORMS[S.company()?.taxClass] || "";
  const formBasis = (year) => (year >= CUR_YEAR ? `Based on the ${year - 1} form` : `${year} form`);
  const lineLabel = (k) => MB.chart.F1120S[k] || k;
  const sectionOf = (k) => MB.chart.TAX_SECTIONS.find(([, ks]) => ks.includes(k))?.[0] || "";

  /** Tax summary with display fixes: distributions show as positive, Schedule L uses year-end balances. */
  function summary(year) {
    const raw = L.taxSummary(year);
    const isDist = (l) => l.subtype === "distributions";
    const lines = {};
    for (const [k, ln] of Object.entries(raw.lines)) {
      if (k.startsWith("L-")) continue;
      const items = ln.items.map((it) => (isDist(it.ledger) ? { ...it, amount: Math.abs(it.amount), deductible: 0 } : it));
      lines[k] = { line: k, items, amount: U.sum(items, (i) => i.amount), deductible: U.sum(items, (i) => i.deductible) };
    }
    const asOf = `${year}-12-31`;
    for (const l of S.ledgers()) {
      if (!["asset", "liability", "equity"].includes(l.type) || isDist(l)) continue;
      const { line } = L.taxLine(l, year);
      if (!line || !line.startsWith("L-")) continue;
      const amt = L.balance(l.id, { to: asOf });
      if (!amt) continue;
      (lines[line] ||= { line, items: [], amount: 0, deductible: 0 });
      lines[line].items.push({ ledger: l, amount: amt, deductible: 0, rule: null, balance: true });
      lines[line].amount += amt;
    }
    const unmapped = raw.unmapped.map((u) => (isDist(u.ledger) ? { ...u, amount: Math.abs(u.amount) } : u));
    return { lines, unmapped: unmapped.filter((u) => u.ledger.subtype !== "uncategorized"), uncategorized: unmapped.filter((u) => u.ledger.subtype === "uncategorized") };
  }
  function entriesFor(ledgerIds, year, { balance = false } = {}) {
    const set = new Set(ledgerIds);
    const rng = balance ? { to: `${year}-12-31` } : yearRange(year);
    const out = [];
    for (const e of S.entries()) {
      if (e.pending || e.voided || (rng.from && e.date < rng.from) || e.date > rng.to) continue;
      const lns = e.lines.filter((ln) => set.has(ln.ledgerId));
      if (lns.length) out.push({ e, amount: U.sum(lns, (ln) => ln.amount) });
    }
    return out.sort((a, b) => b.e.date.localeCompare(a.e.date));
  }

  /* ---------------------------------------------------------------- 1099 engine */
  const threshold = (year) => (year >= 2026 ? 200000 : 60000);
  const ENTITY = [["individual", "Individual / sole proprietor"], ["llc_single_member", "LLC, single member"], ["llc_multi_member", "LLC, multi-member"], ["partnership", "Partnership"], ["corporation", "Corporation"], ["unknown", "Not sure yet"]];
  const entityLabel = (v) => ENTITY.find(([k]) => k === v)?.[1] || "Not sure yet";
  const APP_RE = /^(SQ \*|SQ\*|PAYPAL|PYPL|VENMO|STRIPE \*)/i;
  const payeeTerms = (p) => [p.name, ...(p.aliases || [])].map(S.norm).filter((t) => t.length >= 3);
  const matchesPayee = (e, terms) => { const s = S.norm(`${e.payee} ${e.desc}`); return terms.some((t) => s.includes(t)); };
  function excludeReason(e) {
    const a = S.account(e.accountId);
    if (APP_RE.test(e.desc || "")) return "Paid through a payment app (reported on their 1099-K)";
    if (a?.kind === "creditCard") return "Paid by card (the card company reports it)";
    return "";
  }
  function contractorRows(year) {
    const thr = threshold(year);
    return S.payees().filter((p) => p.contractor !== false).map((p) => {
      const terms = payeeTerms(p);
      const pays = S.entries().filter((e) => e.accountId && !e.pending && !e.voided && e.amount < 0 && inYear(e.date, year) && matchesPayee(e, terms))
        .map((e) => ({ e, amount: -e.amount, reason: excludeReason(e) }));
      const reportable = U.sum(pays.filter((x) => !x.reason), (x) => x.amount);
      const excluded = U.sum(pays.filter((x) => x.reason), (x) => x.amount);
      const reasons = [...new Set(pays.filter((x) => x.reason).map((x) => x.reason))];
      const legal = !!p.legalServices || pays.some((x) => S.categoryOf(x.e).ledger?.code === "60700");
      const missing = [!p.tinLast4 && "TIN", !p.w9 && "W-9"].filter(Boolean);
      let status, tone;
      if (p.entity === "corporation" && !legal) { status = "Exempt: corporation"; tone = ""; }
      else if (reportable < thr) { status = "Below threshold"; tone = ""; }
      else if (missing.length) { status = `Missing: ${missing.join(", ")}`; tone = "err"; }
      else { status = "Needs a 1099"; tone = "ok"; }
      return { payee: p, pays, reportable, excluded, reasons, legal, missing, status, tone, needs: status === "Needs a 1099" || status.startsWith("Missing") };
    }).sort((a, b) => b.reportable - a.reportable);
  }
  const CONTRACTOR_CODES = ["60200", "50100", "60700"];
  function contractorCandidates(year) {
    const known = S.payees().map(payeeTerms);
    const by = new Map();
    for (const e of S.entries()) {
      if (!e.accountId || e.amount >= 0 || !inYear(e.date, year) || !e.payee) continue;
      const cat = S.categoryOf(e).ledger;
      const sug = e.suggestion ? S.ledger(e.suggestion.ledgerId) : null;
      const l = CONTRACTOR_CODES.includes(cat?.code) ? cat : CONTRACTOR_CODES.includes(sug?.code) ? sug : null;
      if (!l) continue;
      if (known.some((terms) => matchesPayee(e, terms))) continue;
      const r = by.get(e.payee) || { name: e.payee, total: 0, n: 0, ledger: l, ids: [], desc: e.desc };
      r.total -= e.amount; r.n++; r.ids.push(e.id);
      by.set(e.payee, r);
    }
    return [...by.values()].sort((a, b) => b.total - a.total);
  }

  /* ---------------------------------------------------------------- Year-end checks */
  function yearEndChecks(year) {
    const co = S.company();
    const { from, to } = yearRange(year);
    const bank = S.entries().filter((e) => e.accountId && !e.pending && !e.voided && e.date >= from && e.date <= to);
    const unrev = bank.filter((e) => !e.reviewed);
    const unc = bank.filter((e) => S.isUncategorized(e));
    const clearing = ["19000", "19300"].map((c) => S.ledgerByCode(c)).filter(Boolean).map((l) => ({ l, bal: L.raw(l.id, { to }) })).filter((x) => x.bal !== 0);
    const cons = contractorRows(year).filter((r) => r.status.startsWith("Missing"));
    const missingBiz = [!co.legalName && "legal name", (!co.taxClass || co.taxClass === "unknown") && "tax classification", !co.structure && "legal structure",
      co.taxClass !== "schedule_c" && !String(co.ein || "").replace(/\D/g, "") && "EIN", !co.address && "address", !co.formationState && "formation state"].filter(Boolean);
    const sum = summary(year);
    const closedOk = !!co.closedThrough && co.closedThrough >= to;
    return [
      { id: "reviewed", title: "All transactions reviewed", ok: !unrev.length, count: unrev.length, detail: unrev.length ? `${unrev.length} to review in ${year}` : `${bank.length} transactions, all reviewed`, link: { label: "Review", run: () => MB.app.go("inbox") } },
      { id: "uncat", title: "No uncategorized balance", ok: !unc.length, count: unc.length, detail: unc.length ? `${unc.length} uncategorized · ${money(U.sum(unc, (e) => Math.abs(e.amount)))}` : "Nothing left in Uncategorized", link: { label: "Categorize", run: tx(unc.map((e) => e.id), `Uncategorized in ${year}`) } },
      { id: "transfers", title: "Transfers clear to zero", ok: !clearing.length, count: clearing.length, detail: clearing.length ? clearing.map((x) => `${x.l.name} off by ${money(Math.abs(x.bal))}`).join(" · ") : "Both clearing ledgers net to zero", link: { label: "Fix", run: () => (S.tasks().length ? MB.app.go("inbox") : MB.app.go("reports-gl", { ledgerId: clearing[0]?.l.id })) } },
      { id: "1099", title: "1099 contractors complete", ok: !cons.length, count: cons.length, detail: cons.length ? cons.map((r) => `${r.payee.name} is missing ${r.missing.join(" and ")}`).join(" · ") : "Every contractor who needs a 1099 has a TIN and W-9", link: { label: "Open 1099s", run: () => MB.app.go("taxes-1099") } },
      { id: "business", title: "Business details complete", ok: !missingBiz.length, count: missingBiz.length, detail: missingBiz.length ? `Missing ${missingBiz.join(", ")}` : `${co.legalName}${co.ein ? ` · EIN ${maskId(co.ein)}` : ""}`, link: { label: "Business details", run: () => MB.app.go("settings-business") } },
      { id: "closed", title: `Books closed through Dec 31`, ok: closedOk, count: closedOk ? 0 : 1, detail: co.closedThrough ? `Closed through ${long(co.closedThrough)}` : "No month is closed yet", link: { label: "Close the books", run: () => MB.app.go("close") } },
      { id: "mapped", title: "Every account with activity has a tax line", ok: !sum.unmapped.length, count: sum.unmapped.length, detail: sum.unmapped.length ? `${sum.unmapped.map((u) => u.ledger.name).slice(0, 3).join(", ")}${sum.unmapped.length > 3 ? ` and ${sum.unmapped.length - 3} more` : ""} not mapped` : "Every category is mapped", link: { label: "Tax mapping", run: () => MB.app.go("taxes-mapping") } },
    ];
  }

  function noClassEmpty(view) {
    view.append(h("div.card.data", UI.empty({ title: "No tax classification", text: "Tell us which return your business files (for example Form 1120-S) and the tax screens will map your books to its lines.",
      action: UI.btn("Set it in Business details", { kind: "primary", icon: "building", onClick: () => MB.app.go("settings-business") }) })));
  }

  /* ================================================================ TAX SUMMARY */
  let aiReview = {}; // `${companyId}|${year}` -> {at, provider, flags} | "running"

  function renderSummary(view) {
    const co = S.company();
    const form = formName();
    view.append(pageHead("Tax summary", form ? `${esc(form)}, ${taxYear} · <span class="faint">${esc(formBasis(taxYear))}</span>` : "Totals for each line of your business return.",
      [yearPicker(), form ? UI.btn("Export CSV", { icon: "download", onClick: () => download(`tax-summary-${taxYear}.csv`, summaryCsv(taxYear)) }) : null]));
    const page = h("div.page.enter.tax-page");
    page.append(h("div.tax-bar", { style: { "--i": 0 } }, taxTabs("taxes-summary")));
    view.append(page);
    if (!co.taxClass || co.taxClass === "unknown") { noClassEmpty(page); return; }
    page.append(h("div", { style: { "--i": 1 } }, disclaimer()));
    if (co.taxClass !== "s_corp_1120s") page.append(UI.callout("info", `Line mapping for ${form} comes after Form 1120-S`, "These lines follow Form 1120-S as a guide. Your tax professional will move them to your form."));

    const top = h("div.tax-top", { style: { "--i": 2 } }, readinessCard(taxYear), aiCard(taxYear));
    page.append(top);
    const sum = summary(taxYear);
    const any = Object.keys(sum.lines).length;
    if (!any) {
      page.append(h("div.card.data", { style: { "--i": 3 } }, UI.empty({ title: `No activity in ${taxYear}`, text: `Your books start ${long(co.booksStart)}. Pick a year with activity, or import statements for ${taxYear}.`, action: taxYears().includes(CUR_YEAR) && taxYear !== CUR_YEAR ? UI.btn(`Show ${CUR_YEAR}`, { onClick: () => { taxYear = CUR_YEAR; MB.app.refresh(); } }) : UI.btn("Import a statement", { icon: "upload", onClick: () => MB.app.go("import") }) })));
      return;
    }
    MB.chart.TAX_SECTIONS.forEach(([title, keys], si) => {
      const rows = keys.filter((k) => sum.lines[k]);
      if (!rows.length) return;
      page.append(sectionTable(title, rows.map((k) => sum.lines[k]), taxYear, si + 3));
    });
    if (sum.unmapped.length || sum.uncategorized.length) page.append(unmappedCard(sum, taxYear));
    page.append(h("p.faint.small.tax-foot", { html: `Cash basis. Amounts come straight from your categorized transactions and journal entries for ${taxYear}. ${extLink(IRS.f1120s, "About Form 1120-S on irs.gov")}` }));
  }

  function sectionTable(title, lines, year, i) {
    const isL = title.startsWith("Balance");
    const isK = title.startsWith("Schedule K");
    const card = h("section.card.data.tax-section", { style: { "--i": i } });
    const total = U.sum(lines, (l) => l.amount);
    card.append(h("div.card-head", h("h3", title), h("span.spacer"), isL ? h("span.faint.small", `Balances at ${long(`${year}-12-31`)}`) : isK ? null : h("span.num.tax-sec-total", money(total), title === "Deductions" ? h("small.faint", ` · ${money(U.sum(lines, (l) => l.deductible))} deductible`) : null)));
    const t = h("table.t.tax-table");
    t.innerHTML = `<thead><tr><th class="tax-line-col">Line</th><th>Label</th><th class="num">Amount</th><th class="num">${isL || isK ? "" : "Deductible"}</th><th>Rule</th></tr></thead>`;
    const tb = h("tbody");
    for (const ln of lines) {
      const multi = ln.items.length > 1;
      const tr = h("tr.tax-line-row");
      const amt = h("button.link.num.tax-amt", { type: "button", title: "Show the entries behind this", onclick: () => drill(ln, year, isL) }, money(ln.amount));
      const ded = title === "Deductions" ? money(ln.deductible) : ln.line === "K-16c" ? "Not deductible" : "";
      const rules = [...new Set(ln.items.map((it) => it.rule).filter(Boolean))];
      tr.append(h("td.tax-line-col", h("span.tax-line", ln.line)), h("td", h("b", lineLabel(ln.line).replace(/^Schedule [KL] (line \w+ )?· /, "")), multi ? null : h("small.faint.tax-cat", `${ln.items[0].ledger.code} ${ln.items[0].ledger.name}`)),
        h("td.num", amt), h("td.num.muted", ded), h("td.tax-rule", rules.length && !multi ? ruleCell(ln.items[0]) : ""));
      tb.append(tr);
      if (multi) for (const it of ln.items) {
        const sub = h("tr.sub.tax-item");
        sub.append(h("td"), h("td", `${it.ledger.code} ${it.ledger.name}`), h("td.num", h("button.link.num.tax-amt", { type: "button", onclick: () => drill({ line: ln.line, items: [it], amount: it.amount }, year, isL) }, money(it.amount))),
          h("td.num.muted", title === "Deductions" ? money(it.deductible) : ""), h("td.tax-rule", it.rule ? ruleCell(it) : ""));
        tb.append(sub);
      }
    }
    t.append(tb);
    card.append(h("div.table-wrap", t));
    return card;
  }
  function ruleCell(it) {
    const el = h("div");
    if (it.ledger.taxCategory === "meals-50" && it.deductible) {
      el.innerHTML = `<span class="num">${dollars(it.amount)} · deductible ${dollars(it.deductible)} (50%)</span><small>${esc(it.rule)} ${extLink(IRS.meals, "IRS Pub. 463")}</small>`;
    } else if (it.ledger.taxCategory === "meals-50") {
      el.innerHTML = `<small>${esc(it.rule)} ${extLink(IRS.meals, "IRS Pub. 463")}</small>`;
    } else el.innerHTML = `<small>${esc(it.rule)}</small>`;
    return el;
  }

  function drill(ln, year, balance) {
    const ids = ln.items.map((it) => it.ledger.id);
    const rows = entriesFor(ids, year, { balance });
    const body = h("div.stack");
    body.append(h("p.muted", `${ln.items.map((it) => `${it.ledger.code} ${it.ledger.name}`).join(", ")} · ${balance ? `balance at ${long(`${year}-12-31`)}` : `${year}`}`));
    if (!rows.length) body.append(UI.empty({ title: "No entries", text: "Nothing posted to this line.", orb: false }));
    else {
      const t = h("table.t.tax-drill");
      t.innerHTML = `<thead><tr><th>Date</th><th>Description</th><th class="num">Amount</th></tr></thead>`;
      const tbd = h("tbody");
      rows.slice(0, 300).forEach(({ e, amount }) => {
        const l0 = ln.items[0].ledger;
        const shown = l0.type === "income" || l0.type === "liability" || (l0.type === "equity" && l0.subtype !== "distributions") ? -amount : amount;
        const tr = h("tr.clickable", { tabindex: 0, onclick: () => { sh.close(); MB.app.go(e.accountId ? "transactions" : "journal", e.accountId ? { open: e.id } : {}); } });
        tr.innerHTML = `<td>${esc(fmtDate(e.date, { year: true }))}</td><td class="ellipsis">${esc(e.payee || e.memo || e.desc)}${e.kind !== "bank" ? ` <span class="chip">${esc(e.kind === "correction" || e.correctsId ? "Correction" : "Journal")}</span>` : ""}</td><td class="num ${shown < 0 ? "neg" : ""}">${money(shown)}</td>`;
        tr.addEventListener("keydown", (ev) => { if (ev.key === "Enter") tr.click(); });
        tbd.append(tr);
      });
      t.append(tbd);
      body.append(h("div.table-wrap", t));
      if (rows.length > 300) body.append(h("p.faint.small", `Showing 300 of ${rows.length}.`));
    }
    const bankIds = rows.filter((r) => r.e.accountId).map((r) => r.e.id);
    const sh = sheet({ title: `Line ${ln.line} · ${lineLabel(ln.line)}`, sub: `<span class="num">${esc(money(ln.amount))}</span> · ${rows.length} ${rows.length === 1 ? "entry" : "entries"}`, body, wide: true,
      foot: (api) => [bankIds.length ? UI.btn("Open in Transactions", { icon: "list", onClick: () => { api.close(); MB.app.go("transactions", { ids: bankIds, label: `Line ${ln.line}, ${year}` }); } }) : null, UI.btn("Done", { kind: "primary", onClick: () => api.close() })].filter(Boolean) });
  }

  function unmappedCard(sum, year) {
    const card = h("section.card.data.tax-unmapped");
    card.append(h("div.card-head", h("h3", "Unmapped"), h("span.spacer"), UI.btn("Open Tax mapping", { sm: true, icon: "arrow", onClick: () => MB.app.go("taxes-mapping") })));
    card.append(h("p.muted.small", "These categories have activity but no tax line, so they're not in the totals above."));
    const t = h("table.t");
    t.innerHTML = `<thead><tr><th>Code</th><th>Category</th><th class="num">Amount</th><th></th></tr></thead>`;
    const tb = h("tbody");
    for (const u of sum.unmapped) {
      const tr = h("tr");
      tr.innerHTML = `<td class="num">${esc(u.ledger.code)}</td><td>${esc(u.ledger.name)}</td><td class="num">${money(u.amount)}</td>`;
      tr.append(h("td.right", UI.btn("Map", { sm: true, onClick: () => MB.app.go("taxes-mapping", { focus: u.ledger.id }) })));
      tb.append(tr);
    }
    for (const u of sum.uncategorized) {
      const ids = entriesFor([u.ledger.id], year).filter((r) => r.e.accountId).map((r) => r.e.id);
      const tr = h("tr");
      tr.innerHTML = `<td class="num">${esc(u.ledger.code)}</td><td>${esc(u.ledger.name)} <small class="faint">categorize these instead of mapping</small></td><td class="num">${money(u.amount)}</td>`;
      tr.append(h("td.right", UI.btn("Categorize", { sm: true, onClick: tx(ids, `Uncategorized in ${year}`) })));
      tb.append(tr);
    }
    t.append(tb);
    card.append(h("div.table-wrap", t));
    return card;
  }

  function summaryCsv(year) {
    const sum = summary(year);
    const rows = [["Tax year", year], ["Form", formName()], ["Basis", formBasis(year)], ["Note", MB.chart.DISCLAIMER], [], ["Section", "Line", "Label", "Category code", "Category", "Amount", "Deductible", "Rule"]];
    for (const [title, keys] of MB.chart.TAX_SECTIONS) for (const k of keys) {
      const ln = sum.lines[k];
      if (!ln) continue;
      for (const it of ln.items) rows.push([title, k, lineLabel(k), it.ledger.code, it.ledger.name, dollars(it.amount), title === "Deductions" ? dollars(it.deductible) : "", it.rule || ""]);
    }
    for (const u of [...sum.unmapped, ...sum.uncategorized]) rows.push(["Unmapped", "", "", u.ledger.code, u.ledger.name, dollars(u.amount), "", ""]);
    return toCsv(rows);
  }

  function readinessCard(year) {
    const checks = yearEndChecks(year);
    const ok = checks.filter((c) => c.ok).length;
    const card = h("section.card.data.tax-ready");
    const pct = Math.round((ok / checks.length) * 100);
    card.append(h("div.card-head", h("h3", "Tax readiness"), h("span.spacer"), h("button.link.small", { type: "button", onclick: () => MB.app.go("taxes-year-end") }, "Year-end checklist")));
    const meter = h("div.tax-meter", { role: "meter", "aria-valuemin": 0, "aria-valuemax": checks.length, "aria-valuenow": ok, "aria-label": `${ok} of ${checks.length} year-end checks pass` });
    meter.innerHTML = `<div class="tax-meter-num num">${pct}<small>%</small></div><div class="tax-meter-segs">${checks.map((c, i) => `<i class="${c.ok ? "ok" : ""}" style="--i:${i}" title="${esc(c.title)}"></i>`).join("")}</div>`;
    card.append(meter, h("p.small.muted", `${ok} of ${checks.length} year-end checks pass for ${year}.`));
    const todo = checks.filter((c) => !c.ok);
    if (todo.length) {
      const ul = h("ul.tax-todo");
      todo.slice(0, 4).forEach((c) => ul.append(h("li", h("button.link", { type: "button", onclick: c.link.run }, c.title), h("small.faint", c.detail))));
      card.append(ul);
    } else card.append(UI.callout("ok", "Ready for your tax professional", "Download the CPA package from Year end."));
    return card;
  }

  /* ---------------------------------------------------------------- AI tax review (Level 2 preview) */
  function aiFlags(year) {
    const flags = [];
    const yr = S.entries().filter((e) => !e.pending && !e.voided && inYear(e.date, year));
    const catIs = (e, pred) => { const c = S.categoryOf(e); return c.split ? c.lines.some((ln) => pred(S.ledger(ln.ledgerId))) : !!c.ledger && pred(c.ledger); };
    const w9 = contractorRows(year).filter((r) => !r.payee.w9 && r.reportable > 0 && !r.status.startsWith("Exempt"));
    if (w9.length) flags.push({ tone: "warn", title: `${w9.length} ${w9.length === 1 ? "contractor has" : "contractors have"} no W-9 on file`, text: `${w9.map((r) => `${r.payee.name} (${money(r.reportable)})`).join(", ")}. Request a W-9 before January so the 1099 can go out on time.`, go: () => MB.app.go("taxes-1099"), goLabel: "Open 1099s" });
    const meals = yr.filter((e) => e.accountId && catIs(e, (l) => l?.taxCategory === "meals-50") && !e.memo);
    if (meals.length) flags.push({ tone: "info", title: `${meals.length} meals have no memo`, text: `${money(U.sum(meals, (e) => Math.abs(e.amount)))} in meals. Note who you met and the business purpose; the 50% deduction usually needs it.`, ids: meals.map((e) => e.id) });
    const travel = yr.filter((e) => e.accountId && catIs(e, (l) => l?.taxCategory === "travel") && Math.abs(e.amount) >= 7500 && !(e.receiptIds || []).length);
    if (travel.length) flags.push({ tone: "warn", title: `${travel.length} travel ${travel.length === 1 ? "expense" : "expenses"} over $75 without a receipt`, text: `${money(U.sum(travel, (e) => Math.abs(e.amount)))} in total. Attach receipts or note the trip purpose.`, ids: travel.map((e) => e.id) });
    const unc = yr.filter((e) => e.accountId && S.isUncategorized(e) && Math.abs(e.amount) >= 25000);
    if (unc.length) flags.push({ tone: "err", title: `${unc.length} large ${unc.length === 1 ? "transaction is" : "transactions are"} uncategorized`, text: `${money(U.sum(unc, (e) => Math.abs(e.amount)))} won't land on any line until categorized.`, ids: unc.map((e) => e.id) });
    const dist = S.ledgers().filter((l) => l.subtype === "distributions").reduce((a, l) => a + L.raw(l.id, yearRange(year)), 0);
    const officer = S.ledgers().filter((l) => l.taxCategory === "officer-comp").reduce((a, l) => a + L.raw(l.id, yearRange(year)), 0);
    if (dist > 0 && S.company().taxClass === "s_corp_1120s") {
      const ratio = officer > 0 ? dist / officer : Infinity;
      flags.push({ tone: ratio > 1 ? "warn" : "info", title: "Distributions compared with officer salary", text: officer > 0 ? `Distributions ${money(dist)} vs officer salary ${money(officer)} (${ratio.toFixed(2)}×). S-corp owners who work in the business need reasonable compensation; ask your tax professional whether this mix holds up.` : `${money(dist)} in distributions and no officer salary. The IRS expects reasonable compensation before distributions.`, href: IRS.reasonable });
    }
    return flags;
  }
  function aiCard(year) {
    const card = h("section.card.data.tax-ai");
    const p = MB.ai.providerFor("default");
    const key = `${S.company().id}|${year}`;
    const res = aiReview[key];
    card.append(h("div.card-head", h("span.ai-spark", { html: icon("ai") }), h("h3", "AI tax review"), h("span.chip.ai", "Preview"), h("span.spacer")));
    card.append(h("p.small.muted", "Drafts for your tax professional, not advice. It reads your categorized books and flags what a CPA would likely ask about."));
    if (!p) {
      card.append(UI.callout("ai", "No AI provider is on", "Turn one on in Settings → AI providers. Nothing is sent anywhere until you do."), UI.btn("Open AI settings", { sm: true, icon: "settings", onClick: () => MB.app.go("settings-ai") }));
      return card;
    }
    if (!res) {
      card.append(h("p.faint.small", `Sends a summary of your ${year} categories, payees and totals to ${p.name}${p.sendsTo ? ` (${p.sendsTo})` : ""}. No tax IDs are sent.`),
        UI.btn(`Draft a review with ${p.name}`, { kind: "ai", icon: "sparkle", onClick: () => runReview(key, year, p) }));
      return card;
    }
    if (res === "running") {
      card.append(h("p.small", { html: `<span class="typing-caret"></span> Reading your ${year} books with ${esc(p.name)}…` }), h("div.skeleton", { style: { height: "14px", width: "80%" } }), h("div.skeleton", { style: { height: "14px", width: "60%" } }));
      return card;
    }
    if (!res.flags.length) card.append(UI.callout("ok", "Nothing stood out", "No missing W-9s, memos, receipts or large uncategorized items."));
    const ul = h("ul.tax-flags");
    res.flags.forEach((f) => {
      const li = h(`li.tone-${f.tone}`);
      li.append(h("b", f.title), h("small", f.text));
      const acts = h("div.row");
      if (f.ids?.length) acts.append(h("button.link.small", { type: "button", onclick: tx(f.ids, f.title) }, `Show ${f.ids.length}`));
      if (f.go) acts.append(h("button.link.small", { type: "button", onclick: f.go }, f.goLabel));
      if (f.href) acts.append(h("span.small", { html: extLink(f.href, "IRS guidance") }));
      if (acts.childNodes.length) li.append(acts);
      ul.append(li);
    });
    card.append(ul, h("div.row.tax-ai-foot", h("small.faint", `Drafted by ${res.provider} · ${new Date(res.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`), h("span.spacer"), UI.btn("Draft again", { sm: true, kind: "ghost", icon: "sync", onClick: () => runReview(key, year, p) })));
    return card;
  }
  function runReview(key, year, p) {
    aiReview[key] = "running";
    MB.app.refresh();
    setTimeout(() => {
      try { MB.ai.logRun?.("Tax review", p, true, 2); } catch {}
      aiReview[key] = { at: new Date().toISOString(), provider: p.name, flags: aiFlags(year) };
      if (MB.app.current === "taxes-summary") MB.app.refresh();
    }, U.reduced() ? 0 : 1300);
  }

  MB.screen("taxes-summary", { title: "Tax summary", icon: "tax", render: renderSummary });

  /* ================================================================ TAX MAPPING */
  let mapFilter = "active";
  function lineSelect(l, year, current, disabled) {
    const s = h("select.select.tax-line-select", { "aria-label": `Tax line for ${l.code} ${l.name}`, disabled });
    s.append(h("option", { value: "" }, "Not mapped"));
    for (const [title, keys] of MB.chart.TAX_SECTIONS) {
      const g = h("optgroup", { label: title });
      keys.forEach((k) => g.append(h("option", { value: k, selected: k === current }, `${k} · ${lineLabel(k)}`)));
      s.append(g);
    }
    if (!current) s.value = "";
    return s;
  }
  function askScope(l, year, line, onCancel) {
    const label = line ? `line ${line} (${lineLabel(line)})` : "no tax line";
    const d = dialog({
      title: `Map ${l.name} to ${line ? `line ${line}` : "nothing"}?`,
      body: h("p.muted", `Choose whether ${l.code} ${l.name} goes to ${label} for ${year} only, or for every year. Changes are recorded in the audit log and are allowed even in closed years.`),
      foot: (api) => [
        UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }),
        UI.btn(`${year} only`, { onClick: () => { api.close("y"); apply(false); } }),
        UI.btn("Every year", { kind: "primary", onClick: () => { api.close("all"); apply(true); } }),
      ],
      onClose: (r) => { if (!r) onCancel(); },
    });
    function apply(every) {
      S.act(`Mapped ${l.code} ${l.name} to ${line ? `line ${line}` : "no tax line"} (${every ? "every year" : year})`, (data) => {
        data.taxMap ||= {};
        if (every) { data.taxMap[`${l.id}|*`] = line || null; delete data.taxMap[`${l.id}|${year}`]; }
        else data.taxMap[`${l.id}|${year}`] = line || null;
      }, `${l.name} → ${line ? `line ${line}` : "not mapped"}${every ? " for every year" : ` for ${year}`}`, { allowMirror: false });
    }
    return d;
  }
  function renderMapping(view, params) {
    const co = S.company();
    const ro = readOnly();
    const year = taxYear;
    const ledgers = S.ledgers().filter((l) => !l.archived && l.subtype !== "uncategorized" && l.subtype !== "clearing");
    const act = L.sumsByLedger(yearRange(year));
    const activity = (l) => { const s = act.get(l.id) || 0; return l.type === "income" ? -s : l.type === "expense" ? s : l.subtype === "distributions" ? s : s * S.normal(l); };
    const custom = ledgers.filter((l) => L.taxLine(l, year).source === "You chose");
    view.append(pageHead("Tax mapping", `Which line of ${esc(formName() || "your return")} each category lands on for ${year}. Suggestions come from each category's tax category.`,
      [yearPicker(), UI.btn("Reset all to suggested", { icon: "undo", disabled: ro || !custom.length, title: ro ? RO_NOTE : undefined, onClick: () => dialog({ title: "Reset every mapping to the suggestion?",
        body: h("p.muted", `${custom.length} ${custom.length === 1 ? "category uses" : "categories use"} a line you chose. They go back to the suggested line for every year. You can undo this.`),
        foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI.btn("Reset to suggested", { kind: "primary", icon: "undo", onClick: () => {
          api.close();
          S.act("Reset tax mapping to suggested", (data) => { for (const k of Object.keys(data.taxMap || {})) if (custom.some((l) => k.startsWith(`${l.id}|`))) delete data.taxMap[k]; }, "Tax mapping reset to suggested");
        } })] }) })]));
    const page = h("div.page.enter.tax-page");
    page.append(h("div.tax-bar", { style: { "--i": 0 } }, taxTabs("taxes-mapping")));
    view.append(page);
    if (!co.taxClass || co.taxClass === "unknown") { noClassEmpty(page); return; }
    page.append(h("div", { style: { "--i": 1 } }, disclaimer()));
    if (ro) page.append(UI.callout("info", "Read-only", RO_NOTE));
    const withAct = ledgers.filter((l) => activity(l) !== 0);
    const shown = mapFilter === "active" ? withAct : mapFilter === "custom" ? custom : ledgers;
    const bar = h("div.row.wrap.tax-map-bar", { style: { "--i": 2 } }, UI.seg([{ value: "active", label: `With activity · ${withAct.length}` }, { value: "custom", label: `You chose · ${custom.length}` }, { value: "all", label: `All · ${ledgers.length}` }], mapFilter, (v) => { mapFilter = v; MB.app.refresh(); }, { ariaLabel: "Show" }),
      h("span.spacer"), (() => { const n = summary(year).unmapped.length; return h(`small.${n ? "faint" : "faint"}`, n ? `${n} ${n === 1 ? "category" : "categories"} with income or expenses ${n === 1 ? "is" : "are"} unmapped` : "Every income and expense category with activity is mapped"); })());
    page.append(bar);
    const card = h("section.card.data.tax-map", { style: { "--i": 3 } });
    if (!shown.length) card.append(UI.empty({ title: mapFilter === "custom" ? "Every category uses the suggestion" : `No category activity in ${year}`, text: mapFilter === "custom" ? "When you choose a different line, it shows up here." : "Switch to All to map categories ahead of time.", orb: false, action: UI.btn("Show all", { onClick: () => { mapFilter = "all"; MB.app.refresh(); } }) }));
    else {
      const t = h("table.t");
      t.innerHTML = `<thead><tr><th>Code</th><th>Name</th><th class="num">Activity ${year}</th><th>Tax line</th><th>Source</th><th></th></tr></thead>`;
      const tb = h("tbody");
      for (const l of shown) {
        const tl = L.taxLine(l, year);
        const tr = h(`tr${params?.focus === l.id ? ".is-selected" : ""}`, { "data-ledger": l.id });
        const s = lineSelect(l, year, tl.line, ro);
        s.addEventListener("change", () => askScope(l, year, s.value, () => { s.value = tl.line || ""; }));
        const reset = tl.source === "You chose" && !ro ? UI.btn("", { sm: true, kind: "ghost", icon: "undo", title: `Reset ${l.name} to the suggested line`, onClick: () => S.act(`Reset ${l.code} ${l.name} to the suggested tax line`, (data) => { delete data.taxMap[`${l.id}|${year}`]; delete data.taxMap[`${l.id}|*`]; }, `${l.name} uses the suggested line again`) }) : null;
        const a = activity(l);
        tr.append(h("td.num", l.code), h("td", l.name, h("small.faint.tax-cat", sectionOf(tl.line) || (tl.line ? "" : "Not on the return"))), h("td.num", a ? money(a) : h("span.faint", "—")), h("td.tax-line-cell", s),
          h("td", h(`span.chip${tl.source === "You chose" ? ".ai" : ""}`, tl.source)), h("td.right", reset));
        tb.append(tr);
      }
      t.append(tb);
      card.append(h("div.table-wrap", t));
    }
    page.append(card);
    if (params?.focus) requestAnimationFrame(() => view.querySelector(`[data-ledger="${params.focus}"]`)?.scrollIntoView({ block: "center" }));
  }
  MB.screen("taxes-mapping", { title: "Tax mapping", icon: "tax", render: renderMapping });

  /* ================================================================ 1099 CONTRACTORS */
  function render1099(view) {
    const year = taxYear;
    const ro = readOnly();
    const thr = threshold(year);
    const rows = contractorRows(year);
    view.append(pageHead("1099 contractors", `File Form 1099-NEC and send copies by Jan 31, ${year + 1} for payments of ${money(thr, { dp: 0 })} or more in ${year}. ${extLink(IRS.nec, "IRS source")}`,
      [yearPicker(), UI.btn("Find contractors", { icon: "search", onClick: () => findContractors(year) }), UI.btn("Export CSV", { icon: "download", onClick: () => download(`1099-contractors-${year}.csv`, contractorsCsv(year)) })]));
    const page = h("div.page.enter.tax-page");
    page.append(h("div.tax-bar", { style: { "--i": 0 } }, taxTabs("taxes-1099")));
    const needs = rows.filter((r) => r.needs);
    const missing = rows.filter((r) => r.status.startsWith("Missing"));
    const tiles = h("div.tax-tiles", { style: { "--i": 1 } },
      tile("Need a 1099", String(needs.length), `${money(U.sum(needs, (r) => r.reportable))} reportable`),
      tile("Missing details", String(missing.length), missing.length ? "TIN or W-9 to collect" : "All collected", missing.length ? "warn" : "ok"),
      tile("Excluded payments", money(U.sum(rows, (r) => r.excluded)), "Card and payment-app payments"));
    page.append(tiles);
    const card = h("section.card.data", { style: { "--i": 2 } });
    if (!rows.length) card.append(UI.empty({ title: "No contractors yet", text: "Find people and businesses you paid for services, then mark them as contractors to track 1099s.", action: UI.btn("Find contractors", { kind: "primary", icon: "search", onClick: () => findContractors(year) }) }));
    else {
      const t = h("table.t.tax-1099");
      t.innerHTML = `<thead><tr><th>Name</th><th>Entity type</th><th>TIN</th><th>W-9</th><th class="num">Reportable</th><th>Excluded</th><th>Status</th></tr></thead>`;
      const tb = h("tbody");
      for (const r of rows) {
        const tr = h("tr.clickable", { tabindex: 0, onclick: () => payeePanel(r.payee.id), onkeydown: (e) => { if (e.key === "Enter") payeePanel(r.payee.id); } });
        tr.append(h("td", h("div.row.tax-payee", UI.monoAvatar(r.payee.name, r.payee.id), h("b", r.payee.name))), h("td.muted", entityLabel(r.payee.entity)),
          h("td.num", r.payee.tinLast4 ? `••-•••${r.payee.tinLast4}` : h("span.faint", "—")),
          h("td", r.payee.w9 ? UI.chip("On file", { kind: "ok" }) : UI.chip("Missing", { kind: "warn" })),
          h("td.num", h("b", money(r.reportable))),
          h("td", r.excluded ? h("div", h("span.num", money(r.excluded)), h("small.faint.tax-reason", r.reasons.join("; "))) : h("span.faint", "—")),
          h("td", UI.chip(r.status, { kind: r.tone })));
        tb.append(tr);
      }
      t.append(tb);
      card.append(h("div.table-wrap", t));
    }
    page.append(card);
    page.append(h("p.faint.small.tax-foot", { style: { "--i": 3 }, html: `Payments are matched by payee name and aliases. Corporations are exempt unless they provide legal services. Card and payment-app payments are excluded because the card company or app reports them. Maslow Books tracks 1099s; it doesn't file them.${ro ? ` ${RO_NOTE}` : ""}` }));
    view.append(page);
  }
  const tile = (label, value, sub, tone = "") => h(`div.card.data.tax-tile${tone ? `.is-${tone}` : ""}`, h("small", label), h("b.num", value), h("span.faint.small", sub));

  function findContractors(year) {
    const ro = readOnly();
    const list = contractorCandidates(year);
    const body = h("div.stack");
    body.append(h("p.muted", `People and businesses you paid in ${year} from Contractors, Subcontractors or Legal and Professional Fees who aren't tracked yet, largest first.`));
    if (!list.length) body.append(UI.empty({ title: "No new candidates", text: "Everyone paid from those categories is already tracked.", orb: false }));
    else {
      const wrap = h("div.tax-cands");
      list.forEach((c) => {
        const row = h("div.list-row");
        const b = UI.btn("Mark as contractor", { sm: true, kind: "primary", disabled: ro, title: ro ? RO_NOTE : undefined, onClick: () => {
          const id = U.uid("p");
          S.act(`Marked ${c.name} as a contractor`, (data) => { data.payees.push({ id, name: c.name, aliases: [S.norm(c.name)], entity: "unknown", tinLast4: "", w9: false, contractor: true, email: "" }); }, `${c.name} added to 1099 contractors`);
          row.remove();
          if (!wrap.children.length) wrap.append(h("p.faint.small", "That's everyone."));
        } });
        row.append(UI.monoAvatar(c.name), h("div.grow", h("b", c.name), h("small", `${c.n} ${c.n === 1 ? "payment" : "payments"} · ${c.ledger.name}`)), h("b.num", money(c.total)), b);
        wrap.append(row);
      });
      body.append(wrap);
    }
    sheet({ title: "Find contractors", sub: `${year} payment history`, body, foot: (api) => [UI.btn("Done", { kind: "primary", onClick: () => api.close() })] });
  }

  function fakeTin(p) {
    let n = 0; for (const ch of p.id) n = (n * 31 + ch.charCodeAt(0)) % 1000;
    const pre = String(10 + (n % 89)).padStart(2, "0");
    return `${pre}-${String(n).padStart(3, "0")}${p.tinLast4}`;
  }
  function payeePanel(id) {
    const p0 = S.payees().find((x) => x.id === id);
    if (!p0) return;
    const ro = readOnly();
    const row = contractorRows(taxYear).find((r) => r.payee.id === id);
    const draft = { name: p0.name, entity: p0.entity || "unknown", w9: !!p0.w9, aliases: [...(p0.aliases || [])], email: p0.email || "", legalServices: !!p0.legalServices };
    let revealed = false;
    const name = UI.input({ value: draft.name, disabled: ro });
    const entity = UI.select(ENTITY.map(([v, l]) => ({ value: v, label: l })), draft.entity, { disabled: ro });
    const tin = UI.input({ type: "password", placeholder: p0.tinLast4 ? `Leave blank to keep ••-•••${p0.tinLast4}` : "9 digits, as NN-NNNNNNN", autocomplete: "off", inputmode: "numeric", disabled: ro });
    const tinErr = h("span.error");
    const tinShow = h("span.num.tax-tin-shown", { "aria-live": "polite" });
    const showBtn = UI.btn("Show TIN", { sm: true, kind: "ghost", icon: "eye", disabled: !p0.tinLast4 || ro, title: ro ? RO_NOTE : "Reveals the full number. The reveal is recorded in the audit log.", onClick: () => {
      if (revealed) { revealed = false; tinShow.textContent = ""; showBtn.querySelector("span").textContent = "Show TIN"; return; }
      try { S.mutate(`Revealed the TIN for ${p0.name}`, () => {}, { undoable: false, silent: true }); } catch (e) { S.report(e); return; }
      revealed = true; tinShow.textContent = fakeTin(p0); showBtn.querySelector("span").textContent = "Hide";
    } });
    const w9 = UI.toggle(draft.w9, (v) => { draft.w9 = v; }, "W-9 on file");
    w9.disabled = ro;
    const email = UI.input({ type: "email", value: draft.email, placeholder: "name@example.com", disabled: ro });
    const legal = h("input", { type: "checkbox", disabled: ro });
    legal.checked = draft.legalServices;
    const legalRow = h("label.check.tax-legal", legal, h("span", "Provides legal services (corporations that do still need a 1099)"));
    const syncLegal = () => { legalRow.hidden = entity.value !== "corporation"; };
    entity.addEventListener("change", syncLegal); syncLegal();
    const aliasList = h("div.tax-aliases");
    const drawAliases = () => {
      aliasList.innerHTML = "";
      draft.aliases.forEach((a, i) => aliasList.append(h("span.chip", a, ro ? null : h("button.tax-alias-x", { type: "button", "aria-label": `Remove alias ${a}`, onclick: () => { draft.aliases.splice(i, 1); drawAliases(); }, html: icon("x") }))));
      if (!draft.aliases.length) aliasList.append(h("small.faint", "No aliases. Add the text that appears on bank lines."));
    };
    drawAliases();
    const aliasIn = UI.input({ placeholder: "Add text from the bank line, e.g. IVY OKAFOR", disabled: ro });
    const addAlias = () => { const v = aliasIn.value.trim(); if (!v) return; if (!draft.aliases.includes(v.toUpperCase())) draft.aliases.push(v.toUpperCase()); aliasIn.value = ""; drawAliases(); };
    aliasIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addAlias(); } });
    const link = `https://books.maslow.example/w9/${p0.id}`;
    const body = h("div.stack.tax-payee-panel");
    if (row) body.append(h("div.tax-payee-sum", h("div", h("small.faint", `Reportable in ${taxYear}`), h("b.num", money(row.reportable))), h("div", h("small.faint", "Excluded"), h("b.num", money(row.excluded))), h("div", h("small.faint", "Status"), UI.chip(row.status, { kind: row.tone }))));
    body.append(UI.field("Name", name), UI.field("Entity type", entity), legalRow,
      h("div.field", h("label", { for: tin.id || (tin.id = U.uid("tin")) }, "TIN (SSN or EIN)"), tin, h("div.row", showBtn, tinShow), tinErr, h("span.hint", "Stored masked. Only the last 4 digits ever show in reports and exports.")),
      UI.settingRow("W-9 on file", "Keep the signed form with your records.", w9),
      h("div.row.wrap", UI.btn("Copy W-9 request link", { sm: true, icon: "copy", onClick: async () => { const ok = await copyText(link); UI.toast(ok ? "W-9 request link copied" : `Copy this link: ${link}`); } }), h("small.faint", "Send it to the contractor; their signed W-9 comes back to you.")),
      h("div.field", h("label", "Aliases (text on bank lines that means this payee)"), aliasList, ro ? null : h("div.row", aliasIn, UI.btn("Add", { sm: true, onClick: addAlias }))),
      UI.field("Email", email));
    if (row?.pays.length) {
      const t = h("table.t");
      t.innerHTML = `<thead><tr><th>Date</th><th>Paid from</th><th class="num">Amount</th><th>Counts?</th></tr></thead><tbody>${row.pays.map((x) => `<tr><td>${esc(fmtDate(x.e.date))}</td><td>${esc(S.account(x.e.accountId)?.name || "")}</td><td class="num">${money(x.amount)}</td><td>${x.reason ? `<small class="faint">${esc(x.reason)}</small>` : "Yes"}</td></tr>`).join("")}</tbody>`;
      body.append(h("div.field", h("label", `Payments in ${taxYear}`), h("div.table-wrap", t)));
    }
    const sh = sheet({ title: p0.name, sub: "1099 contractor", body, onClose: () => { revealed = false; tinShow.textContent = ""; },
      foot: (api) => ro ? [UI.btn("Close", { onClick: () => api.close() })] : [
        UI.btn("Not a contractor", { kind: "ghost", onClick: () => { api.close(); S.act(`Removed ${p0.name} from 1099 contractors`, (data) => { const x = data.payees.find((q) => q.id === id); if (x) x.contractor = false; }, `${p0.name} removed from 1099 contractors`); } }),
        h("span.spacer"),
        UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }),
        UI.btn("Save", { kind: "primary", onClick: () => {
          const digits = tin.value.replace(/\D/g, "");
          tinErr.textContent = "";
          name.classList.toggle("invalid", !name.value.trim());
          if (!name.value.trim()) { name.focus(); return; }
          if (tin.value && digits.length !== 9) { tinErr.textContent = "A TIN has 9 digits, like 12-3456789."; tin.classList.add("invalid"); tin.focus(); return; }
          if (aliasIn.value.trim()) addAlias();
          api.close();
          S.act(`Updated contractor ${name.value.trim()}${digits ? " (TIN changed)" : ""}`, (data) => {
            const x = data.payees.find((q) => q.id === id);
            Object.assign(x, { name: name.value.trim(), entity: entity.value, w9: draft.w9, aliases: draft.aliases, email: email.value.trim(), legalServices: entity.value === "corporation" && legal.checked });
            if (digits) x.tinLast4 = digits.slice(-4);
          }, `Saved ${name.value.trim()}`);
        } }),
      ] });
    return sh;
  }
  function contractorsCsv(year) {
    const rows = [["Tax year", year], ["Threshold", dollars(threshold(year))], ["Note", "TINs are masked (last 4 digits). Your tax professional will ask you for the full numbers directly."], [], ["Name", "Entity type", "TIN (masked)", "W-9 on file", "Email", "Reportable", "Excluded", "Excluded because", "Status"]];
    for (const r of contractorRows(year)) rows.push([r.payee.name, entityLabel(r.payee.entity), r.payee.tinLast4 ? `••-•••${r.payee.tinLast4}` : "", r.payee.w9 ? "Yes" : "No", r.payee.email || "", dollars(r.reportable), dollars(r.excluded), r.reasons.join("; "), r.status]);
    return toCsv(rows);
  }
  MB.screen("taxes-1099", { title: "1099 contractors", icon: "tax", render: render1099 });

  /* ================================================================ YEAR END + CPA PACKAGE */
  function renderYearEnd(view) {
    const year = taxYear;
    const checks = yearEndChecks(year);
    const ok = checks.filter((c) => c.ok).length;
    const ready = ok === checks.length;
    view.append(pageHead(`Year end ${year}`, ready ? `Everything your tax professional needs for ${year} is in order.` : `${ok} of ${checks.length} checks pass. Finish the rest, then send your CPA one tidy package.`,
      [yearPicker(), UI.btn(ready ? "Download CPA package" : "Download anyway (not ready)", { kind: ready ? "primary" : "", icon: "download", onClick: () => packageDialog(year, checks) })]));
    const page = h("div.page.enter.tax-page");
    page.append(h("div.tax-bar", { style: { "--i": 0 } }, taxTabs("taxes-year-end")));
    page.append(h("div", { style: { "--i": 1 } }, disclaimer()));
    const list = h("ol.tax-checks", { style: { "--i": 2 } });
    checks.forEach((c, i) => {
      const li = h(`li.data${c.ok ? ".is-ok" : ""}`, { style: { "--i": i } });
      li.append(h("span.tax-check-mark", { "aria-hidden": "true" }, c.ok ? "✓" : "✗"), h("div.grow", h("b", c.title, h("span.sr-only", c.ok ? " — done" : " — not done")), h("small", c.detail)),
        c.ok ? h("span.faint.small", "Done") : h("span.chip.warn.num", String(c.count)), ...(c.ok ? [] : [UI.btn(c.link.label, { sm: true, icon: "arrow", onClick: c.link.run })]));
      list.append(li);
    });
    page.append(list);
    const pkg = h("section.card.data.tax-pkg", { style: { "--i": 3 } });
    pkg.append(h("div.card-head", h("h3", "CPA package"), h("span.spacer"), h("span.faint.small", `${year} · ${formName() || "Business return"}`)));
    pkg.append(h("p.muted.small", "A folder of plain CSV files your tax professional can open anywhere: the checklist, business details, P&L, balance sheet, trial balance, tax summary, general ledger, 1099 list, prior-period corrections and a receipts list."));
    pkg.append(h("p.small", { html: `${icon("shield")} Tax ID numbers are shown masked (last 4 digits). Your tax professional will ask you for the full numbers directly.` }));
    page.append(pkg);
    view.append(page);
  }

  function packageDialog(year, checks) {
    const ready = checks.every((c) => c.ok);
    const inc = UI.toggle(true, null, "Include receipts");
    const body = h("div.stack",
      !ready ? UI.callout("warn", "Not ready yet", `${checks.filter((c) => !c.ok).length} year-end ${checks.filter((c) => !c.ok).length === 1 ? "check doesn't" : "checks don't"} pass. The README lists them so your tax professional knows.`) : null,
      UI.settingRow("Include receipts", `A list of ${S.receipts().filter((r) => inYear(r.date, year)).length} receipts from ${year} with what each one matches.`, inc),
      h("p.small.tax-mask-note", { html: `${icon("shield")}<span>Tax ID numbers are shown masked (last 4 digits). Your tax professional will ask you for the full numbers directly.</span>` }));
    dialog({ title: `CPA package for ${year}`, body, foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), UI.btn(ready ? "Create package" : "Create anyway", { kind: "primary", icon: "archive", onClick: () => { api.close(); packageSheet(year, checks, inc.checked); } })] });
  }

  function buildPackage(year, checks, receipts) {
    const co = S.company();
    const asOf = `${year}-12-31`;
    const { from, to } = yearRange(year);
    const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const files = [];
    const p = L.pnl(from, to);
    const pnlRows = [["Profit and loss", `${co.name}`, `${from} to ${to}`, "Cash basis"], [], ["Section", "Code", "Category", "Amount"]];
    [["Income", p.income], ["Cost of goods sold", p.cogs], ["Expenses", p.expenses]].forEach(([sec, rows]) => rows.forEach((r) => pnlRows.push([sec, r.ledger.code, r.ledger.name, dollars(r.amount)])));
    pnlRows.push([], ["Total income", "", "", dollars(p.totalIncome)], ["Gross profit", "", "", dollars(p.grossProfit)], ["Total expenses", "", "", dollars(p.totalExpenses)], ["Net income", "", "", dollars(p.net)]);
    const bs = L.balanceSheet(asOf);
    const bsRows = [["Balance sheet", co.name, `as of ${asOf}`], [], ["Section", "Code", "Account", "Amount"]];
    [["Assets", bs.assets], ["Liabilities", bs.liabilities], ["Equity", bs.equity]].forEach(([sec, rows]) => rows.forEach((r) => bsRows.push([sec, r.ledger.code, r.ledger.name, dollars(r.amount)])));
    bsRows.push([], ["Total assets", "", "", dollars(bs.totalAssets)], ["Total liabilities", "", "", dollars(bs.totalLiabilities)], ["Total equity", "", "", dollars(bs.totalEquity)], ["Balanced", "", "", bs.balanced ? "Yes" : "No"]);
    const tb = L.trialBalance(asOf);
    const tbRows = [["Trial balance", co.name, `as of ${asOf}`], [], ["Code", "Account", "Debit", "Credit"], ...tb.rows.map((r) => [r.ledger.code, r.ledger.name, r.debit ? dollars(r.debit) : "", r.credit ? dollars(r.credit) : ""]), ["", "Total", dollars(tb.totalDebit), dollars(tb.totalCredit)]];
    const glRows = [["Date", "Entry", "Kind", "Payee / memo", "Description", "Code", "Account", "Debit", "Credit", "Line memo"]];
    for (const e of [...S.entries()].filter((x) => !x.pending && !x.voided && x.date >= from && x.date <= to).sort((a, b) => a.date.localeCompare(b.date)))
      for (const ln of e.lines) { const l = S.ledger(ln.ledgerId); glRows.push([e.date, e.number || e.id, e.kind, e.payee || e.memo || "", e.desc || "", l?.code || "", l?.name || "", ln.amount > 0 ? dollars(ln.amount) : "", ln.amount < 0 ? dollars(-ln.amount) : "", ln.memo || ""]); }
    const corr = S.entries().filter((e) => (e.kind === "correction" || e.correctsId) && e.date >= from && e.date <= to);
    const corrRows = [["Date", "Entry", "Memo", "Corrects", "Lines"], ...corr.map((e) => { const o = e.correctsId ? S.entry(e.correctsId) : null; return [e.date, e.number || e.id, e.memo || "", o ? `${o.date} ${o.payee || o.memo || o.desc} ${dollars(o.amount || 0)}` : "", e.lines.map((ln) => `${S.ledger(ln.ledgerId)?.code} ${dollars(ln.amount)}`).join("; ")]; })];
    const bizRows = [["Field", "Value"], ["Business name", co.name], ["Legal name", co.legalName], ["Trade name (DBA)", co.dba], ["Legal structure", (MB.chart.LEGAL_STRUCTURES.find(([k]) => k === co.structure) || [, co.structure])[1]], ["Tax classification", (MB.chart.TAX_CLASSES.find(([k]) => k === co.taxClass) || [, co.taxClass])[1]],
      ["EIN (masked)", maskId(co.ein)], ["Formation state", co.formationState], ["Date formed", co.formedOn], ["Registered states", (co.states || []).join("; ")], ["NAICS", co.naics], ["Address", co.address], ["Books start", co.booksStart], ["Accounting basis", "Cash"], ["Books closed through", co.closedThrough || "Not closed"], ["Taxes filed through", co.taxesFiledThrough || "Not set"]];
    const readme = [`CPA package — ${co.legalName || co.name} — tax year ${year}`, `Prepared ${long(TODAY)} with Maslow Books. Cash basis. ${formName() ? `${formName()} (${formBasis(year).toLowerCase()}).` : ""}`, "",
      MB.chart.DISCLAIMER, "Tax ID numbers are shown masked (last 4 digits). Your tax professional will ask you for the full numbers directly.", "",
      `Year-end checklist (${checks.filter((c) => c.ok).length} of ${checks.length} pass):`, ...checks.map((c) => `  [${c.ok ? "x" : " "}] ${c.title} — ${c.detail}`), "",
      "Files:", ...["business-details.csv", `profit-and-loss-${year}.csv`, `balance-sheet-${asOf}.csv`, `trial-balance-${asOf}.csv`, `tax-summary-${year}.csv`, `general-ledger-${year}.csv`, `1099-contractors-${year}.csv`, `prior-period-corrections-${year}.csv`, receipts ? `receipts-${year}.csv` : null].filter(Boolean).map((f) => `  - ${f}`)].join("\n");
    files.push({ name: "README.txt", desc: "The checklist, what's inside, and the disclaimer", text: readme, type: "text/plain" });
    files.push({ name: "business-details.csv", desc: "Legal name, structure, classification, masked EIN, address", text: toCsv(bizRows) });
    files.push({ name: `profit-and-loss-${year}.csv`, desc: `Income and expenses, Jan 1 – Dec 31, ${year}`, text: toCsv(pnlRows) });
    files.push({ name: `balance-sheet-${asOf}.csv`, desc: `Assets, liabilities and equity at ${long(asOf)}`, text: toCsv(bsRows) });
    files.push({ name: `trial-balance-${asOf}.csv`, desc: `Debits and credits by account${tb.balanced ? " · balanced" : ""}`, text: toCsv(tbRows) });
    files.push({ name: `tax-summary-${year}.csv`, desc: "Totals by form line, with deductible amounts and rules", text: summaryCsv(year) });
    files.push({ name: `general-ledger-${year}.csv`, desc: `Every line of every entry (${glRows.length - 1} lines)`, text: toCsv(glRows) });
    files.push({ name: `1099-contractors-${year}.csv`, desc: "Contractors, reportable totals, masked TINs, status", text: contractorsCsv(year) });
    files.push({ name: `prior-period-corrections-${year}.csv`, desc: corr.length ? `${corr.length} correcting ${corr.length === 1 ? "entry" : "entries"}` : "None this year", text: toCsv(corrRows) });
    if (receipts) {
      const rc = S.receipts().filter((r) => inYear(r.date, year));
      const rcRows = [["Date", "Merchant", "Total", "Status", "File", "Matched transaction"], ...rc.map((r) => { const e = r.entryId ? S.entry(r.entryId) : null; return [r.date, r.merchant, dollars(r.total), r.status, r.file || "", e ? `${e.date} ${e.payee} ${dollars(e.amount)}` : ""]; })];
      files.push({ name: `receipts-${year}.csv`, desc: `${rc.length} receipts and their matches`, text: toCsv(rcRows) });
    }
    return { files, folder: `${slug(co.name)}-cpa-package-${year}` };
  }

  function packageSheet(year, checks, receipts) {
    const ro = readOnly();
    const pkg = buildPackage(year, checks, receipts);
    if (!ro) try { S.mutate(`Created the ${year} CPA package (${pkg.files.length} files)`, () => {}, { undoable: false, silent: true }); } catch {}
    const cpa = (S.d()?.team || []).find((m) => m.role === "accountant" && m.status === "active");
    const body = h("div.stack");
    body.append(UI.callout("ok", "Package ready", `${pkg.files.length} files in ${pkg.folder}. Download each one, or share the package with your accountant.`));
    const ul = h("ul.tax-files");
    pkg.files.forEach((f) => {
      const li = h("li");
      li.append(h("span.tax-file-ic", { html: icon("file") }), h("div.grow", h("b", f.name), h("small", f.desc)), UI.btn("Download", { sm: true, icon: "download", onClick: () => download(f.name, f.text, f.type || "text/csv") }));
      ul.append(li);
    });
    body.append(ul, h("p.small.tax-mask-note", { html: `${icon("shield")}<span>Tax ID numbers are shown masked (last 4 digits). Your tax professional will ask you for the full numbers directly.</span>` }));
    const share = cpa
      ? UI.btn(`Share with ${cpa.name}`, { kind: "primary", icon: "send", disabled: ro, title: ro ? RO_NOTE : undefined, onClick: (e) => {
        try { S.mutate(`Shared the ${year} CPA package with ${cpa.name}`, (data) => { (data.shares ||= []).unshift({ id: U.uid("sh"), what: "cpa-package", year, with: cpa.name, at: new Date().toISOString(), files: pkg.files.map((f) => f.name) }); }, { undoable: false, silent: true }); }
        catch (err) { S.report(err); return; }
        e.currentTarget.disabled = true;
        e.currentTarget.querySelector("span").textContent = `Shared with ${cpa.name}`;
        UI.toast(`Shared with ${cpa.name}. They'll see it with their accountant access.`, { action: { label: "Accountant access", run: () => { sh.close(); MB.app.go("settings-team"); } } });
      } })
      : UI.btn("Invite your accountant", { icon: "users", onClick: () => { sh.close(); MB.app.go("settings-team"); } });
    const sh = sheet({ title: "CPA package", sub: `${S.company().name} · ${year}`, body, foot: (api) => [h("button.link.small", { type: "button", onclick: () => { api.close(); MB.app.go("settings-team"); } }, "Accountant access lives in Settings → Team"), h("span.spacer"), share] });
    return sh;
  }
  MB.screen("taxes-year-end", { title: "Year end", icon: "tax", render: renderYearEnd });

  /* ================================================================ ESTIMATED TAX DATES */
  function estDates(year, cls) {
    if (cls === "c_corp_1120") return [[`${year}-04-15`, "1st quarter"], [`${year}-06-15`, "2nd quarter"], [`${year}-09-15`, "3rd quarter"], [`${year}-12-15`, "4th quarter"]];
    return [[`${year}-04-15`, "Jan 1 – Mar 31"], [`${year}-06-15`, "Apr 1 – May 31"], [`${year}-09-15`, "Jun 1 – Aug 31"], [`${year + 1}-01-15`, `Sep 1 – Dec 31`]];
  }
  /** IRS moves a date that falls on a weekend to the next business day. */
  function businessDay(iso) { let d = iso; for (let i = 0; i < 3; i++) { const w = U.parse(d).getDay(); if (w !== 0 && w !== 6) break; d = U.addDays(d, 1); } return d; }
  function renderDates(view) {
    const co = S.company();
    const year = taxYear;
    const cls = co.taxClass || "unknown";
    const dates = estDates(year, cls).map(([d, period]) => ({ date: businessDay(d), period }));
    const next = dates.find((x) => x.date >= TODAY);
    const who = cls === "c_corp_1120" ? "The corporation pays its own estimated income tax on these dates." : cls === "s_corp_1120s" || cls === "partnership_1065" ? "The business itself usually doesn't pay estimated income tax; its owners do." : cls === "schedule_c" ? "As a sole proprietor, you pay estimated tax on your business income on these dates." : "Set your tax classification so these dates match how your business files.";
    view.append(pageHead("Estimated tax dates", `The four IRS due dates for ${year}.${next ? ` Next: ${esc(long(next.date))}.` : ""}`,
      [yearPicker(), UI.btn("Add to calendar (.ics)", { icon: "calendar", onClick: () => download(`estimated-tax-dates-${year}.ics`, ics(dates, year, co), "text/calendar") })]));
    const page = h("div.page.enter.tax-page");
    page.append(h("div.tax-bar", { style: { "--i": 0 } }, taxTabs("taxes-dates")));
    page.append(h("div", { style: { "--i": 1 } }, UI.callout("info", who, `These are IRS due dates only. Maslow Books doesn't calculate tax. ${extLink(IRS.est, "IRS: estimated taxes")}`)));
    if (cls === "unknown") page.append(h("div", UI.btn("Set tax classification", { sm: true, icon: "building", onClick: () => MB.app.go("settings-business") })));
    const grid = h("div.tax-dates", { style: { "--i": 2 } });
    dates.forEach((x, i) => {
      const past = x.date < TODAY;
      const isNext = next && x.date === next.date;
      const d = U.parse(x.date);
      const card = h(`div.card.data.tax-date${isNext ? ".is-next" : ""}${past ? ".is-past" : ""}`, { style: { "--i": i } },
        h("small.tax-date-q", `Payment ${i + 1}`),
        h("div.tax-date-day", h("span.tax-date-m", U.MONTHS[d.getMonth()]), h("b.num", String(d.getDate())), h("span.num.faint", String(d.getFullYear()))),
        h("small.muted", cls === "c_corp_1120" ? x.period : `Income earned ${x.period}`),
        isNext ? h("span.chip.ok", `Next: ${fmtDate(x.date, { year: true })} · in ${U.daysBetween(TODAY, x.date)} days`) : past ? h("span.chip", "Passed") : h("span.chip", `In ${U.daysBetween(TODAY, x.date)} days`));
      grid.append(card);
    });
    page.append(grid);
    page.append(h("p.faint.small", { style: { "--i": 3 } }, "These are IRS due dates only. Maslow Books doesn't calculate tax. State due dates can differ."));
    const later = h("section.card.tax-later", { style: { "--i": 4 } });
    later.append(h("div.card-head", h("span.chip", "Coming later"), h("h3", "Extensions and e-file"), h("span.spacer"), h("small.faint", "Not available yet")),
      h("p.small.muted", "A future version may file an extension (Form 7004) for the business and e-file through an authorized partner. Today, Maslow Books keeps your books tax-ready; your tax professional files."));
    page.append(later);
    view.append(page);
  }
  function ics(dates, year, co) {
    const stamp = `${TODAY.replace(/-/g, "")}T000000Z`;
    const ev = dates.map((x, i) => ["BEGIN:VEVENT", `UID:mb-est-${year}-${i + 1}-${co.id}@maslow-books`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${x.date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${U.addDays(x.date, 1).replace(/-/g, "")}`,
      `SUMMARY:Estimated tax due (${year} payment ${i + 1})`, `DESCRIPTION:IRS estimated tax due date for ${co.name}. These are IRS due dates only. Maslow Books doesn't calculate tax.`, "BEGIN:VALARM", "TRIGGER:-P7D", "ACTION:DISPLAY", "DESCRIPTION:Estimated tax due in a week", "END:VALARM", "END:VEVENT"].join("\r\n"));
    return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Maslow Books//Estimated tax dates//EN", "CALSCALE:GREGORIAN", ...ev, "END:VCALENDAR"].join("\r\n");
  }
  MB.screen("taxes-dates", { title: "Estimated tax dates", icon: "calendar", render: renderDates });
})();
