/* Settings and Ask Maslow. Owner: Settings & AI builder.
   Routes: settings-business, settings-mercury, settings-ai, settings-books, settings-team, settings-tags,
   settings-notifications, settings-appearance, settings-data, ask.
   Screen-local UI state lives in `st` so the shell's re-render on every store change keeps it. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { h, esc, icon, money } = U;
  const S = MB.store;
  const UI = MB.ui;

  /* ------------------------------------------------------------ Verbatim copy (from the specs) */
  const COPY = {
    aiIntro: "Maslow Books can use an AI model to read PDF statements and receipts. Pick one you already pay for. Nothing is sent until you turn a provider on.",
    groupLocal: "On this Mac (your subscription)",
    groupLocalNote: "For your personal use on this Mac.",
    groupApi: "API keys",
    tokenSteps: [
      "In Mercury, open Settings → API Tokens.",
      "Create an API Token.",
      "Pick <b>Read Only</b> (no IP allowlist). Maslow Books never moves money or changes anything in Mercury.",
      "Copy the token (it starts with <code>secret-token:</code>).",
      "Paste it here.",
    ],
    neverMoves: "Maslow Books never moves money or changes anything in Mercury",
    note45: "Mercury deletes a token that goes unused for 45 days. The daily sync keeps it in use.",
    paused: (name) => `Card sync paused: we couldn't confirm how Mercury signs this card's amounts. Nothing was posted for ${name}.`,
    taxNudge: "Set this to get tax-ready reports.",
    fyNote: "Dec 31 (calendar year)",
  };

  /* ------------------------------------------------------------ Reference lists */
  const STATES = [["AL", "Alabama"], ["AK", "Alaska"], ["AZ", "Arizona"], ["AR", "Arkansas"], ["CA", "California"], ["CO", "Colorado"], ["CT", "Connecticut"], ["DE", "Delaware"], ["DC", "District of Columbia"], ["FL", "Florida"], ["GA", "Georgia"], ["HI", "Hawaii"], ["ID", "Idaho"], ["IL", "Illinois"], ["IN", "Indiana"], ["IA", "Iowa"], ["KS", "Kansas"], ["KY", "Kentucky"], ["LA", "Louisiana"], ["ME", "Maine"], ["MD", "Maryland"], ["MA", "Massachusetts"], ["MI", "Michigan"], ["MN", "Minnesota"], ["MS", "Mississippi"], ["MO", "Missouri"], ["MT", "Montana"], ["NE", "Nebraska"], ["NV", "Nevada"], ["NH", "New Hampshire"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["NY", "New York"], ["NC", "North Carolina"], ["ND", "North Dakota"], ["OH", "Ohio"], ["OK", "Oklahoma"], ["OR", "Oregon"], ["PA", "Pennsylvania"], ["RI", "Rhode Island"], ["SC", "South Carolina"], ["SD", "South Dakota"], ["TN", "Tennessee"], ["TX", "Texas"], ["UT", "Utah"], ["VT", "Vermont"], ["VA", "Virginia"], ["WA", "Washington"], ["WV", "West Virginia"], ["WI", "Wisconsin"], ["WY", "Wyoming"]];
  const stateName = (abbr) => STATES.find(([a]) => a === abbr)?.[1] || abbr;
  const stateAbbr = (name) => STATES.find(([a, n]) => n === name || a === name)?.[0] || "";
  const NAICS = [
    ["541430", "Graphic design services"], ["541410", "Interior design services"], ["541490", "Other specialized design services"],
    ["541511", "Custom computer programming services"], ["541512", "Computer systems design services"], ["513210", "Software publishers"],
    ["518210", "Computing infrastructure, data processing and web hosting"], ["541611", "Administrative and general management consulting"],
    ["541613", "Marketing consulting services"], ["541810", "Advertising agencies"], ["541820", "Public relations agencies"],
    ["541921", "Photography studios, portrait"], ["541922", "Commercial photography"], ["541310", "Architectural services"],
    ["541330", "Engineering services"], ["541110", "Offices of lawyers"], ["541211", "Offices of certified public accountants"],
    ["541214", "Payroll services"], ["541990", "All other professional, scientific and technical services"],
    ["611430", "Professional and management development training"], ["711510", "Independent artists, writers and performers"],
    ["531210", "Offices of real estate agents and brokers"], ["236118", "Residential remodelers"], ["621111", "Offices of physicians"],
    ["722515", "Snack and nonalcoholic beverage bars"], ["812990", "All other personal services"], ["448190", "Other clothing retailers"],
  ];
  const naicsLabel = (code) => NAICS.find(([c]) => c === code)?.[1] || "";
  const PALETTE = [["var(--m-teal)", "Teal"], ["var(--m-purple)", "Purple"], ["var(--m-orange)", "Orange"], ["var(--m-hot-pink)", "Pink"], ["var(--m-cool-blue)", "Blue"], ["var(--m-tan)", "Tan"], ["var(--m-alt-teal)", "Sea"], ["var(--m-purpleish)", "Plum"]];

  const SECTIONS = [
    ["settings-business", "Business", "building"],
    ["settings-mercury", "Mercury connection", "sync"],
    ["settings-ai", "AI providers", "ai"],
    ["settings-books", "Books", "lock"],
    ["settings-team", "Team and accountant", "users"],
    ["settings-tags", "Tags", "flag"],
    ["settings-notifications", "Notifications", "bell"],
    ["settings-appearance", "Appearance", "sun"],
    ["settings-data", "Data and audit log", "archive"],
  ];

  /* ------------------------------------------------------------ Screen-local state */
  const st = {
    lastKey: null,
    biz: { editing: false, draft: null, touched: {}, einShown: false, einTimer: null },
    mercury: { syncing: false, checks: {} },
    ai: { checks: {}, busy: {} },
    team: { replyFor: null },
    tags: { editing: null },
    audit: { q: "", who: "all", limit: 40 },
    ask: { threads: {}, busy: false },
  };

  /* ------------------------------------------------------------ Small helpers */
  const ro = () => S.isReadOnly();
  const co = () => S.company();
  const D = () => S.d();
  const fmtDT = (iso) => { if (!iso) return ""; const [d, t] = iso.split("T"); const [hh, mm] = (t || "00:00").split(":").map(Number); const ap = hh >= 12 ? "PM" : "AM"; return `${U.fmtDate(d, { year: true })} at ${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${ap}`; };
  const nowIso = () => { const n = new Date(); return `${U.today()}T${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}:00`; };
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  /** Audit-only or app-wide write (AI settings, EIN reveal). Never undoable; allowed on the mirror. */
  const saveApp = (label) => { try { S.mutate(label, () => {}, { undoable: false, allowMirror: true }); } catch (e) { S.report(e); } };
  const maskEin = (ein) => { if (!ein) return ""; const last4 = ein.replace(/[^0-9]/g, "").slice(-4); return `••-•••${last4}`; };
  const revealEin = (ein) => { const digits = ein.replace(/[^0-9]/g, ""); if (digits.length === 9) return `${digits.slice(0, 2)}-${digits.slice(2)}`; return `84-139${digits.slice(-4)}`; };
  function download(name, text, type = "text/plain") {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = h("a", { href: url, download: name, style: { display: "none" } });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const csvCell = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(",")).join("\n");
  const fileSlug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  const dialog = (o) => UI.dialog(o);
  /** Promise confirm: {title, message(html), confirmLabel, danger, requireText, requireLabel}. Resolves true/false. */
  function ask({ title, message, confirmLabel = "Confirm", danger = false, requireText, requireLabel, wide } = {}) {
    return new Promise((resolve) => {
      let input, ok, done = false;
      const body = h("div.stack");
      if (message) body.append(h("p.muted", { html: message }));
      if (requireText) {
        input = UI.input({ placeholder: requireText, autocomplete: "off", "aria-label": requireLabel || `Type ${requireText} to confirm` });
        body.append(UI.field(requireLabel || `Type “${requireText}” to confirm`, input));
        input.addEventListener("input", () => { ok.disabled = input.value.trim() !== requireText; });
        input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !ok.disabled) ok.click(); });
      }
      const d = dialog({ title, body, wide, onClose: () => { if (!done) resolve(false); }, foot: (api) => [
        UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }),
        ok = UI.btn(confirmLabel, { kind: danger ? "danger" : "primary", disabled: !!requireText, onClick: () => { done = true; resolve(true); api.close(); } }),
      ] });
      return d;
    });
  }

  /** A switch that asks first. On cancel the checkbox is flipped back (nothing re-renders then). */
  function guardedToggle(checked, { label, disabled, ask, onChange }) {
    const t = UI.toggle(checked, async (val) => {
      if (val && ask) { const ok = await ask(); if (!ok) { t.checked = false; return; } }
      onChange(val, t);
    }, label);
    t.disabled = !!disabled;
    return t;
  }
  function card(title, sub, ...kids) {
    const head = h("div.set-card-head", h("div.set-card-title", h("h2", title), sub ? h("p", { html: sub }) : null));
    return h("section.card.glass.set-card", head, ...kids);
  }
  /** Adds trailing actions to a card head. */
  function headActions(cardEl, ...btns) { cardEl.querySelector(".set-card-head").append(h("div.set-card-actions", ...btns)); return cardEl; }
  function roNote(text) { return UI.callout("info", "Read-only", esc(text || "This is the Mercury mirror. It's a frozen copy used to check our numbers, so nothing here can change."), "lock"); }

  /* ------------------------------------------------------------ Layout */
  /** Screen state belongs to one business: drop it when the business changes or the data is reset. */
  function resetState() {
    clearTimeout(st.biz.einTimer);
    st.biz = { editing: false, draft: null, touched: {}, einShown: false, einTimer: null };
    st.audit = { q: "", who: "all", limit: 40 };
    st.team.replyFor = null; st.tags.newGroup = null; st.mercury.checking = null; st.lastKey = null;
  }
  function layout(view, route, { title, sub, actions } = {}) {
    if (st.companyId !== co()?.id) { resetState(); st.companyId = co()?.id; }
    const key = `${route}|${co()?.id}`;
    const enter = st.lastKey !== key;
    st.lastKey = key;
    const head = h("div.page-head", h("div", h("span.set-crumb", route === "ask" ? "Ask Maslow" : "Settings"), h("h1", title), sub ? h("p", sub) : null));
    if (actions?.length) head.append(h("div.actions", ...actions));
    view.append(head);
    if (route === "ask") { const page = h(`div.page.set-ask${enter ? ".enter" : ""}`); view.append(page); return page; }
    const nav = h("nav.set-nav.glass", { "aria-label": "Settings sections", style: "--i:0" });
    for (const [id, label, ic] of SECTIONS) {
      const a = h("a", { href: `#${id}`, "aria-current": id === route ? "page" : null });
      a.innerHTML = `${icon(ic)}<span>${esc(label)}</span>`;
      nav.append(a);
    }
    const main = h("div.set-main", { style: "--i:1" });
    view.append(h(`div.page.set-layout${enter ? ".enter" : ""}`, nav, main));
    return main;
  }

  function register(id, def) {
    MB.screen(id, { nav: "settings-business", icon: SECTIONS.find(([s]) => s === id)?.[2] || "settings", ...def });
  }

  /* ================================================================== Business */
  function addrParts(address) {
    const m = String(address || "").match(/^(.*),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/);
    return m ? { street: m[1], city: m[2], state: m[3], zip: m[4] } : { street: address || "", city: "", state: "", zip: "" };
  }
  const joinAddr = ({ street, city, state, zip }) => [street, city, [state, zip].filter(Boolean).join(" ")].filter((x) => String(x || "").trim()).join(", ");
  function draftFrom(c) {
    const a = addrParts(c.address);
    return { legalName: c.legalName || "", dba: c.dba || "", structure: c.structure || "", taxClass: c.taxClass || "unknown", ein: "", formationState: c.formationState || "", formedOn: c.formedOn || "",
      states: [...(c.states || [])], naics: c.naics || "", street: a.street, city: a.city, state: a.state, zip: a.zip };
  }
  function validateBiz(d) {
    const e = {};
    for (const k of ["legalName", "dba", "street", "city"]) if (d[k].length > 200) e[k] = "Keep this under 200 characters.";
    if (d.ein && !/^\d{2}-?\d{7}$/.test(d.ein.trim())) e.ein = "Use 9 digits, as NN-NNNNNNN.";
    if (d.naics && !/^\d{6}$/.test(d.naics.trim())) e.naics = "NAICS codes are 6 digits.";
    if (d.zip && !/^\d{5}(-\d{4})?$/.test(d.zip.trim())) e.zip = "Use NNNNN or NNNNN-NNNN.";
    if (d.formedOn && (Number.isNaN(Date.parse(d.formedOn)) || d.formedOn > U.today())) e.formedOn = "Pick a real date that isn't in the future.";
    return e;
  }
  function bizPatch(d, c) {
    const p = { legalName: d.legalName.trim(), dba: d.dba.trim(), structure: d.structure, taxClass: d.taxClass, formationState: d.formationState, formedOn: d.formedOn,
      states: [...d.states], naics: d.naics.trim(), address: joinAddr({ street: d.street.trim(), city: d.city.trim(), state: d.state, zip: d.zip.trim() }) };
    if (d.ein.trim()) p.ein = maskEin(d.ein.trim());
    const out = {};
    for (const [k, v] of Object.entries(p)) if (JSON.stringify(v) !== JSON.stringify(c[k] ?? (Array.isArray(v) ? [] : ""))) out[k] = v;
    return out;
  }

  function renderBusiness(view) {
    const c = co();
    const main = layout(view, "settings-business", { title: "Business details", sub: "Who the business is. These details feed your tax reports and the package for your accountant." });
    if (c.kind === "demo") main.append(demoCard());
    if (ro()) main.append(roNote());
    main.append(st.biz.editing && !ro() ? bizForm(c) : bizFacts(c));
    main.append(booksStartCard(c));
    if (c.kind === "working") main.append(deleteCard(c));
  }

  function demoCard() {
    return headActions(card("Demo business", "Riverbend Studio is sample data, not real books. Your own books are hidden until you exit demo mode."),
      UI.btn("Reset demo", { kind: "ghost", icon: "undo", onClick: async () => {
        const ok = await ask({ title: "Reset the demo?", message: "Riverbend Studio goes back to its starting data. Your own books aren't touched.", confirmLabel: "Reset demo" });
        if (ok) { try { S.resetDemo(); UI.toast("Demo reset to its starting data."); } catch (e) { S.report(e); } }
      } }),
      UI.btn("Exit demo mode", { kind: "primary", icon: "logout", onClick: () => { S.exitDemo(); MB.app.go("today"); } }));
  }

  function bizFacts(c) {
    const m = D()?.mercury;
    const structure = MB.chart.LEGAL_STRUCTURES.find(([k]) => k === c.structure)?.[1];
    const tax = MB.chart.TAX_CLASSES.find(([k]) => k === c.taxClass)?.[1];
    const notSet = () => h("span.faint", "Not set");
    const val = (v) => (v ? v : notSet());
    const einCell = h("span.row.set-ein");
    if (c.ein) {
      einCell.append(h("span.num", st.biz.einShown ? revealEin(c.ein) : maskEin(c.ein)));
      einCell.append(UI.btn(st.biz.einShown ? "Hide" : "Show", { kind: "ghost", sm: true, icon: "eye", onClick: () => {
        if (st.biz.einShown) { st.biz.einShown = false; clearTimeout(st.biz.einTimer); MB.app.refresh(); return; }
        st.biz.einShown = true;
        saveApp("Revealed the EIN");
        clearTimeout(st.biz.einTimer);
        st.biz.einTimer = setTimeout(() => { st.biz.einShown = false; if (MB.app.current === "settings-business") MB.app.refresh(); }, 30000);
      } }));
      if (st.biz.einShown) einCell.append(h("small.faint", "Hides in 30 seconds. This reveal was added to the audit log."));
    } else einCell.append(notSet());
    const a = addrParts(c.address);
    const rows = [
      ["Legal business name", val(c.legalName)], ["Trade name (DBA)", val(c.dba)], ["Legal structure", val(structure)],
      ["Tax classification", c.taxClass && c.taxClass !== "unknown" ? tax : h("span", notSet(), " ", h("small.set-nudge", COPY.taxNudge))],
      ["EIN", einCell], ["State of formation", val(c.formationState)], ["Date formed", val(c.formedOn ? U.fmtDate(c.formedOn, { year: true }) : "")],
      ["Registered to do business in", c.states?.length ? h("span.row.wrap", c.states.map((s) => UI.chip(s))) : notSet()],
      ["Business activity code (NAICS)", c.naics ? h("span", h("span.num", c.naics), naicsLabel(c.naics) ? h("small.faint", ` · ${naicsLabel(c.naics)}`) : null) : notSet()],
      ["Business address", c.address ? h("span", a.street, a.city ? h("br") : null, a.city ? `${a.city}, ${a.state} ${a.zip}` : null) : notSet()],
      ["Fiscal year end", COPY.fyNote],
    ];
    const dl = h("dl.kv.set-kv");
    for (const [k, v] of rows) dl.append(h("dt", k), h("dd", v));
    const el = card("Business details", ro() ? "Shown as Mercury Books had them." : "Used on tax reports and your accountant's package. Every change is kept in the audit log.", dl);
    if (!ro()) {
      const acts = [UI.btn("Edit details", { kind: "primary", icon: "edit", onClick: () => { st.biz.editing = true; st.biz.draft = draftFrom(c); st.biz.touched = {}; MB.app.refresh(); } }),
        UI.btn("Rename business", { icon: "building", onClick: () => renameDialog(c) })];
      if (m?.connected && c.kind === "working") acts.push(UI.btn("Fill from Mercury", { icon: "download", onClick: () => fillFromMercury(c) }));
      el.append(h("div.row.wrap.set-foot", ...acts));
    }
    return el;
  }

  function bizForm(c) {
    const d = st.biz.draft || (st.biz.draft = draftFrom(c));
    const errEls = {};
    let saveBtn;
    const refresh = () => {
      const errs = validateBiz(d);
      for (const [k, el] of Object.entries(errEls)) {
        const msg = st.biz.touched[k] ? errs[k] : "";
        el.textContent = msg || "";
        el.hidden = !msg;
        el.previousElementSibling?.classList?.toggle("invalid", !!msg);
      }
      const dirty = Object.keys(bizPatch(d, c)).length > 0;
      saveBtn.disabled = !dirty || Object.keys(errs).length > 0;
      saveBtn.title = !dirty ? "Nothing has changed yet" : Object.keys(errs).length ? "Fix the highlighted fields first" : "";
    };
    const fld = (label, key, control, { hint, span2 } = {}) => {
      const errEl = h("span.error", { hidden: true, role: "alert" });
      errEls[key] = errEl;
      control.addEventListener("input", () => { d[key] = control.value; refresh(); });
      control.addEventListener("change", () => { d[key] = control.value; st.biz.touched[key] = true; refresh(); });
      control.addEventListener("blur", () => { st.biz.touched[key] = true; refresh(); });
      const f = UI.field(label, control, { hint, span2 });
      f.append(errEl);
      return f;
    };
    const opt = (list, value, blank) => UI.select([{ value: "", label: blank }, ...list.map(([v, l]) => ({ value: v, label: l }))], value);
    const naicsIn = UI.input({ value: d.naics, inputmode: "numeric", maxlength: 6, placeholder: "e.g. 541430", class: "num" });
    const naicsHint = h("span.hint", naicsLabel(d.naics) || "6 digits. Search the common codes or type your own.");
    naicsIn.addEventListener("input", () => { naicsHint.textContent = naicsLabel(naicsIn.value) || "6 digits. Search the common codes or type your own."; });
    const naicsFind = UI.btn("Search codes", { sm: true, kind: "ghost", icon: "search", onClick: (e) => UI.picker(e.currentTarget, NAICS.map(([code, l]) => ({ id: code, label: l, hint: code })), { placeholder: "Search by activity or code", width: 380, onPick: (it) => { naicsIn.value = it.id; d.naics = it.id; st.biz.touched.naics = true; naicsHint.textContent = it.label; refresh(); } }) });
    const naicsField = fld("Business activity code (NAICS)", "naics", naicsIn);
    naicsField.querySelector(".hint")?.remove();
    naicsField.insertBefore(h("div.row.set-naics", naicsField.querySelector("input"), naicsFind), naicsField.querySelector(".error"));
    naicsField.insertBefore(naicsHint, naicsField.querySelector(".error"));

    // Registered states: chips + searchable add.
    const statesBox = h("div.row.wrap.set-states");
    const drawStates = () => {
      statesBox.innerHTML = "";
      d.states.forEach((s) => {
        const chip = h("span.chip.set-chip-x", s, h("button", { type: "button", "aria-label": `Remove ${s}`, onclick: () => { d.states = d.states.filter((x) => x !== s); drawStates(); refresh(); } }, "×"));
        statesBox.append(chip);
      });
      statesBox.append(UI.btn("Add a state", { sm: true, kind: "ghost", icon: "plus", onClick: (e) => UI.picker(e.currentTarget, STATES.filter(([, n]) => !d.states.includes(n)).map(([a, n]) => ({ id: n, label: n, hint: a })), { placeholder: "Find a state", onPick: (it) => { d.states.push(it.id); drawStates(); refresh(); } }) }));
    };
    drawStates();

    const einIn = UI.input({ value: d.ein, placeholder: c.ein ? `${maskEin(c.ein)} (leave blank to keep)` : "NN-NNNNNNN", autocomplete: "off", class: "num" });
    const g = (title, ...fields) => h("fieldset.set-group", h("legend", title), h("div.form-grid", ...fields));
    const form = h("div.stack",
      g("Identity",
        fld("Legal business name", "legalName", UI.input({ value: d.legalName, maxlength: 210 })),
        fld("Trade name (DBA)", "dba", UI.input({ value: d.dba, placeholder: "Optional", maxlength: 210 })),
        fld("Legal structure", "structure", opt(MB.chart.LEGAL_STRUCTURES, d.structure, "Choose…")),
        fld("State of formation", "formationState", opt(STATES.map(([, n]) => [n, n]), d.formationState, "Choose…")),
        fld("Date formed", "formedOn", UI.input({ type: "date", value: d.formedOn, max: U.today() }))),
      g("Tax",
        fld("Tax classification", "taxClass", opt(MB.chart.TAX_CLASSES, d.taxClass, "Choose…"), { hint: "Which return the business files. It decides the form lines on your tax reports." }),
        fld("EIN", "ein", einIn, { hint: "9 digits, as NN-NNNNNNN. Stored masked; only the last 4 show." }),
        naicsField),
      g("Address",
        fld("Street", "street", UI.input({ value: d.street, autocomplete: "street-address" }), { span2: true }),
        fld("City", "city", UI.input({ value: d.city })),
        h("div.grid-2.set-statezip", fld("State", "state", opt(STATES, d.state, "—")), fld("ZIP", "zip", UI.input({ value: d.zip, inputmode: "numeric", placeholder: "NNNNN", class: "num" })))),
      h("fieldset.set-group", h("legend", "Registered to do business in"), h("p.small.muted", "Every state where the business is registered, including the state of formation."), statesBox),
    );
    saveBtn = UI.btn("Save details", { kind: "primary", onClick: () => {
      Object.keys(validateBiz(d)).forEach((k) => { st.biz.touched[k] = true; });
      const errs = validateBiz(d);
      if (Object.keys(errs).length) { refresh(); return; }
      const patch = bizPatch(d, c);
      if (!Object.keys(patch).length) return;
      st.biz.editing = false; st.biz.draft = null;
      S.act(`Updated business details (${Object.keys(patch).join(", ")})`, (data, company) => Object.assign(company, patch), "Business details saved");
    } });
    const cancel = UI.btn("Cancel", { kind: "ghost", onClick: () => { st.biz.editing = false; st.biz.draft = null; MB.app.refresh(); } });
    const el = card("Edit business details", "Blank fields are fine. They show as “Not set”.", form, h("div.row.set-foot", h("span.spacer"), cancel, saveBtn));
    requestAnimationFrame(refresh);
    return el;
  }

  function renameDialog(c) {
    const inp = UI.input({ value: c.legalName || c.name, maxlength: 130, autofocus: true });
    const err = h("span.error", { hidden: true });
    const f = UI.field("Business name", inp, { hint: "Shown in the switcher and on every report. 1–120 characters." });
    f.append(err);
    let save;
    const check = () => { const v = inp.value.trim(); const msg = !v ? "Enter a name." : v.length > 120 ? "Keep it to 120 characters." : ""; err.textContent = msg; err.hidden = !msg; inp.classList.toggle("invalid", !!msg); save.disabled = !!msg || v === c.name; return !msg; };
    const dlg = dialog({
      title: "Rename business",
      body: h("div.stack", h("p.muted", `Currently “${c.name}”. The rename is kept in the audit log.`), f),
      foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), save = UI.btn("Save name", { kind: "primary", onClick: () => {
        if (!check()) return;
        const name = inp.value.trim();
        api.close();
        S.act(`Renamed business from ${c.name} to ${name}`, (data, company) => { company.name = name; }, `Renamed to ${name}`);
      } })],
    });
    inp.addEventListener("input", check);
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !save.disabled) save.click(); });
    check();
    return dlg;
  }

  function mercuryProfile(c) {
    if (c.id === "co_fern") return { legalName: "Fernhill Labs, Inc.", dba: "Fernhill", ein: "••-•••4417", street: "210 Alder St, Ste 4", city: "Oakland", state: "CA", zip: "94607-3112" };
    const org = D().mercury.org || c.name;
    let n = 0; for (const ch of c.id) n = (n * 31 + ch.charCodeAt(0)) % 10000;
    return { legalName: /llc|inc/i.test(org) ? org : `${org} LLC`, dba: "", ein: `••-•••${String(n).padStart(4, "0")}`, street: "100 Example Street", city: "Portland", state: "OR", zip: "97201" };
  }

  function fillFromMercury(c) {
    const body = h("div.stack", h("p.muted.row", h("span.ai-spark", { html: icon("sync") }), "Asking Mercury…"));
    let saveBtn;
    const dlg = dialog({ title: "Fill from Mercury", wide: true, body, foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), saveBtn = UI.btn("Fill selected", { kind: "primary", disabled: true })] });
    setTimeout(() => {
      if (!dlg.el.isConnected) return;
      const mp = mercuryProfile(c);
      const a = addrParts(c.address);
      const cur = { legalName: c.legalName, dba: c.dba, ein: c.ein ? maskEin(c.ein) : "", street: a.street, city: a.city, state: a.state, zip: a.zip };
      const LABELS = { legalName: "Legal name", dba: "Trade name (DBA)", ein: "EIN", street: "Street", city: "City", state: "State", zip: "ZIP" };
      const picks = {};
      const rows = Object.keys(LABELS).map((k) => {
        const same = (cur[k] || "") === (mp[k] || "");
        picks[k] = !same && !cur[k] && !!mp[k];
        const cb = h("input", { type: "checkbox", "aria-label": `Use Mercury's ${LABELS[k]}`, disabled: same || !mp[k] });
        cb.checked = picks[k];
        cb.addEventListener("change", () => { picks[k] = cb.checked; update(); });
        return h("tr", h("td", cb), h("td", LABELS[k]), h("td", cur[k] ? h("span", { class: k === "ein" ? "num" : "" }, cur[k]) : h("span.faint", "Not set")), h("td", mp[k] ? h("span", { class: k === "ein" ? "num" : "" }, mp[k]) : h("span.faint", "—"), same ? h("small.faint", " · same") : null));
      });
      const differs = Object.keys(LABELS).some((k) => (cur[k] || "") !== (mp[k] || "") && mp[k]);
      const renameCb = h("input", { type: "checkbox" });
      const showRename = mp.legalName && mp.legalName !== c.name;
      renameCb.addEventListener("change", update);
      body.innerHTML = "";
      if (!differs) body.append(UI.callout("ok", "Your business details already match Mercury.", ""));
      body.append(h("p.muted", "Mercury shares these details. Pick the ones to copy. Fields you leave unticked stay as they are."),
        h("div.table-wrap", h("table.t.set-fill", h("thead", h("tr", h("th", "Use"), h("th", "Field"), h("th", "Current"), h("th", "From Mercury"))), h("tbody", ...rows))));
      if (showRename) body.append(h("label.check", renameCb, h("span", `Also rename this business to “${mp.legalName}”`)));
      body.append(h("div.set-fillyourself", h("b", "Fill these yourself"), h("p.small.muted", "Mercury doesn't share these: legal structure, tax classification, state of formation, date formed, NAICS code and registered states.")));
      function update() { saveBtn.disabled = !Object.values(picks).some(Boolean) && !renameCb.checked; }
      update();
      saveBtn.onclick = () => {
        const chosen = Object.keys(picks).filter((k) => picks[k]);
        const rename = renameCb.checked;
        dlg.close();
        S.act(`Filled business details from Mercury (${[...chosen, rename ? "name" : null].filter(Boolean).join(", ")})`, (data, company) => {
          const addr = addrParts(company.address);
          for (const k of chosen) { if (["street", "city", "state", "zip"].includes(k)) addr[k] = mp[k]; else company[k] = mp[k]; }
          if (chosen.some((k) => ["street", "city", "state", "zip"].includes(k))) company.address = joinAddr(addr);
          if (rename) company.name = mp.legalName;
        }, `Filled ${plural(chosen.length, "field")} from Mercury${rename ? " and renamed the business" : ""}`);
        st.biz.editing = false; st.biz.draft = null;
      };
    }, U.reduced() ? 0 : 700);
  }

  function booksStartCard(c) {
    const hasEntries = S.entries().length > 0;
    const el = card("Books start date", "The first day these books cover. Reports and imports start here.");
    if (hasEntries || ro()) {
      el.append(h("div.setting-row", h("div", h("b.num", U.fmtDate(c.booksStart, { year: true })), h("small", ro() ? "Read-only on the mirror." : "Locked once the books have entries. To cover earlier dates, add an opening journal entry or ask your accountant.")), UI.chip("Locked", { kind: "", title: "The books have entries" })));
      return el;
    }
    const inp = UI.input({ type: "date", value: c.booksStart, max: U.today(), "aria-label": "Books start date" });
    el.append(h("div.setting-row", h("div", h("b", "No entries yet"), h("small", "You can still change it. It locks after the first import or journal entry.")), inp,
      UI.btn("Save", { sm: true, kind: "primary", onClick: () => { if (!inp.value) { inp.classList.add("invalid"); return; } if (inp.value === c.booksStart) return; S.act(`Changed books start to ${inp.value}`, (data, company) => { company.booksStart = inp.value; }, `Books now start ${U.fmtDate(inp.value, { year: true })}`); } })));
    return el;
  }

  function deleteCard(c) {
    const el = card("Delete this business", "Removes these books, their accounts and every entry from this Mac. This can't be undone.");
    el.classList.add("set-danger");
    headActions(el, UI.btn("Delete business…", { kind: "danger", icon: "trash", onClick: async () => {
      const r = await ask({ title: `Delete ${c.name}?`, message: `Every entry, account, rule and receipt in <b>${esc(c.name)}</b> is removed from this Mac. Export your data first if you might need it. This can't be undone.`, confirmLabel: "Delete business", danger: true, requireText: c.name });
      if (!r) return;
      const id = c.id, name = c.name;
      try {
        S.deleteCompany(id);
        const next = S.allCompanies().find((x) => x.kind === "working");
        if (next) { S.switchTo(next.id); MB.app.go("today"); } else { S.switchTo(null); MB.app.go("welcome"); }
        UI.toast(`Deleted ${name}.`);
      } catch (e) { S.report(e); }
    } }));
    return el;
  }

  /* ================================================================== Mercury connection */
  const isCredit = (m) => m.type === "credit" || /credit|card/i.test(m.name);
  const SYNC_POOL = [
    [[14500, "Juniper Studio", "JUNIPER STUDIO ACH PMT"], [-480, "Ridgeway Legal", "RIDGEWAY LEGAL LLP"], [-38.4, "Parcelpoint", "PARCELPOINT SHIPPING LABELS"]],
    [[-450, "Harbor Coworking", "HARBOR COWORKING MEMBERSHIP"], [-15, "Mercury", "OUTGOING WIRE FEE"], [-212, "Kitewing Software", "KITEWING SOFTWARE SUBSCR"]],
    [[11000, "Paloma Health", "PALOMA HEALTH ACH PMT"], [-1250, "Tandem Travel", "TANDEM TRAVEL HOTEL"], [-45, "Orbit Payroll Fee", "ORBIT PAYROLL SERVICE FEE"]],
  ];
  function syncHistory(m) {
    if (m.history) return m.history;
    if (!m.lastSync) return [];
    return [{ at: m.lastSync, added: m.newSinceLast || 0, ok: true }, { at: "2026-11-22T09:01:00", added: 5, ok: true }, { at: "2026-11-21T09:03:00", added: 2, ok: true },
      { at: "2026-11-20T09:00:00", added: 0, ok: false, msg: "Mercury didn't answer. The next try an hour later worked." }];
  }
  function syncHeadline(m) {
    if (st.mercury.syncing) return "Syncing…";
    if (!m.lastSync) return "Not synced yet";
    const [d] = m.lastSync.split("T");
    const day = d === U.today() ? "today" : d === U.addDays(U.today(), -1) ? "yesterday" : U.fmtDate(d);
    return `Last synced ${day} at ${fmtDT(m.lastSync).split(" at ")[1]} · ${plural(m.newSinceLast || 0, "new transaction")}`;
  }

  function syncNow() {
    const c = co(), m = D()?.mercury;
    if (st.mercury.syncing) return;
    if (!c || c.kind !== "working") { UI.toast(c?.kind === "demo" ? "Demo businesses never sync. Exit demo mode to sync your own books." : "The mirror is a frozen copy and never syncs.", { kind: "err" }); return; }
    if (!m.connected) { UI.toast("Connect Mercury first: add a Read Only token below.", { kind: "err" }); return; }
    const target = m.accounts.find((a) => !isCredit(a) && a.mapsTo && a.mapsTo !== "skip" && S.account(a.mapsTo)?.kind === "checking") || m.accounts.find((a) => !isCredit(a) && a.mapsTo && a.mapsTo !== "skip" && S.account(a.mapsTo));
    if (!target) { UI.toast("Map a Mercury checking account first, under Account mapping.", { kind: "err" }); return; }
    st.mercury.syncing = true;
    MB.app.refresh();
    setTimeout(() => {
      st.mercury.syncing = false;
      if (S.company()?.id !== c.id) return;
      let res;
      try {
        res = S.mutate("Synced with Mercury: 3 new transactions", (data) => {
          const md = data.mercury;
          const batch = SYNC_POOL[(md.syncCount || 0) % SYNC_POOL.length];
          const acct = data.accounts.find((a) => a.id === target.mapsTo);
          const at = `${U.today()}T09:59:00`, batchId = U.uid("bm"); // the prototype clock: app.timeAgo treats 10:00 on the fixed date as now
          const list = batch.map(([dollars, payee, desc]) => {
            const amount = U.cents(dollars);
            return { id: U.uid("e"), kind: "bank", date: U.today(), accountId: acct.id, amount, payee, desc,
              lines: [{ ledgerId: acct.ledgerId, amount }, { ledgerId: amount > 0 ? "l_43600" : "l_59900", amount: -amount }],
              method: "uncategorized", confidence: null, why: null, reviewed: false, memo: "", tags: [], receiptIds: [], source: "mercury", batchId,
              transferId: null, suggestion: null, comments: [], mercury: { ledgerCode: null, method: "Auto" }, createdAt: at };
          });
          data.entries.push(...list);
          const ac = MB.ai.autoCategorize(data, list);
          const prior = syncHistory(md);
          md.syncCount = (md.syncCount || 0) + 1;
          md.lastSync = at; md.newSinceLast = list.length;
          md.accounts.forEach((a) => { if (a.status === "Ready to sync") a.status = "Synced"; });
          md.history = [{ at, added: list.length, ok: true, auto: ac.auto, suggested: ac.suggested }, ...prior].slice(0, 8);
          return { ac, n: list.length };
        });
      } catch (e) { S.report(e); MB.app.refresh(); return; }
      UI.toast(`${res.n} new transactions`, { action: { label: "Review", run: () => MB.app.go("inbox") } });
    }, U.reduced() ? 250 : 1600);
  }

  function tokenDialog(replace) {
    const c = co();
    const inp = h("input.input.num", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: "secret-token:…", "aria-label": "Mercury API token" });
    const err = h("span.error", { hidden: true, role: "alert" });
    const f = UI.field("Read Only API token", inp, { hint: "Kept in the macOS Keychain, never in the database. Only the last 4 characters are shown afterwards." });
    f.append(err);
    const steps = h("ol.set-steps");
    COPY.tokenSteps.forEach((s) => steps.append(h("li", { html: s })));
    let save;
    const dlg = dialog({
      title: replace ? "Replace Mercury token" : "Connect Mercury",
      body: h("div.stack", steps, f, h("p.small.muted", COPY.note45)),
      foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => { inp.value = ""; api.close(); } }), save = UI.btn(replace ? "Replace token" : "Save token", { kind: "primary", onClick: () => {
        const v = inp.value.trim();
        const msg = !v ? "Paste the token from Mercury." : !v.startsWith("secret-token:") ? "That isn't a Mercury API token. It should start with secret-token:" : v.length < 24 ? "That token looks cut short. Copy the whole token from Mercury." : "";
        err.textContent = msg; err.hidden = !msg; inp.classList.toggle("invalid", !!msg);
        if (msg) return;
        const last4 = v.slice(-4);
        inp.value = "";
        save.disabled = true; save.querySelector("span").textContent = "Checking with Mercury…";
        setTimeout(() => {
          api.close();
          S.act(replace ? "Replaced the Mercury token" : "Connected Mercury with a Read Only token", (data, company) => {
            const md = data.mercury;
            md.connected = true; md.tokenLast4 = last4; md.org = md.org || company.legalName || company.name;
            if (!md.accounts?.length) md.accounts = [{ id: "m1", name: "Mercury Checking", mask: "2210", mapsTo: null, status: "Needs mapping" }, { id: "m2", name: "Mercury Savings", mask: "8841", mapsTo: null, status: "Needs mapping" }];
          }, `Token saved · ••••${last4}`);
        }, U.reduced() ? 0 : 700);
      } })],
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save.click(); });
    return dlg;
  }

  function mapOptions(m, md) {
    const credit = isCredit(m);
    const taken = new Set(md.accounts.filter((x) => x.id !== m.id && x.mapsTo).map((x) => x.mapsTo));
    const opts = [];
    if (!m.mapsTo) opts.push({ value: "", label: "Choose…" });
    S.accounts().filter((a) => (credit ? a.kind === "creditCard" : ["checking", "savings"].includes(a.kind)) && !a.archived && !taken.has(a.id))
      .forEach((a) => opts.push({ value: a.id, label: `${a.name} ••${a.mask || ""}` }));
    if (credit) opts.push({ value: "new:creditCard", label: "Create new card account" });
    else opts.push({ value: "new:checking", label: "Create new checking account" }, { value: "new:savings", label: "Create new savings account" });
    opts.push({ value: "skip", label: "Don't sync" });
    return opts;
  }
  function setMapping(m, value) {
    const credit = isCredit(m);
    S.act(`Mapped ${m.name} ••${m.mask}`, (data) => {
      const mm = data.mercury.accounts.find((x) => x.id === m.id);
      if (value === "skip") { mm.mapsTo = "skip"; mm.status = "Not synced"; mm.signNote = ""; return; }
      let id = value;
      if (value.startsWith("new:")) {
        const kind = value.slice(4);
        const acct = { id: U.uid("a"), name: mm.name, kind, institution: "Mercury", mask: mm.mask, source: "mercury", openingDate: U.today(), reconciledThrough: null };
        data.accounts.push(acct);
        MB.seed.addAccountLedger(data, acct);
        id = acct.id;
      }
      mm.mapsTo = id;
      mm.status = credit ? "Paused: card sign" : "Ready to sync";
      mm.signNote = credit ? "" : "Mapped; amounts not checked yet";
    }, value === "skip" ? `${m.name} won't sync` : `${m.name} mapped`);
  }
  function checkSign(m) {
    st.mercury.checks[m.id] = (st.mercury.checks[m.id] || 0) + 1;
    const n = st.mercury.checks[m.id];
    st.mercury.checking = m.id;
    MB.app.refresh();
    setTimeout(() => {
      st.mercury.checking = null;
      if (n < 2) { UI.toast("Still not confirmed: no card transactions overlap yet. Import one closed statement for this card, then check again."); MB.app.refresh(); return; }
      try {
        S.mutate(`Confirmed card sign for ${m.name}`, (data) => { const mm = data.mercury.accounts.find((x) => x.id === m.id); mm.status = "Ready to sync"; mm.signNote = "Amounts confirmed against 12 transactions already in your books"; });
        UI.toast(`${m.name}: amounts confirmed. It syncs on the next run.`);
      } catch (e) { S.report(e); }
    }, U.reduced() ? 200 : 900);
  }

  function renderMercury(view, params) {
    const c = co();
    const main = layout(view, "settings-mercury", { title: "Mercury connection", sub: "Read-only access to your Mercury accounts. New transactions land in your inbox to review." });
    if (c.kind !== "working") {
      main.append(card(c.kind === "demo" ? "Demo businesses don't sync" : "The mirror never syncs",
        c.kind === "demo" ? "Riverbend Studio is sample data. Exit demo mode to connect your own Mercury account." : "The Mercury mirror is a frozen copy of Mercury Books, kept to prove our numbers match. Switch to your books to manage the connection."));
      if (c.kind === "demo") main.lastChild.append(h("div.row", UI.btn("Exit demo mode", { kind: "primary", icon: "logout", onClick: () => { S.exitDemo(); MB.app.go("settings-mercury"); } })));
      if (params.syncNow) { delete params.syncNow; syncNow(); }
      return;
    }
    const m = D().mercury;
    if (params.syncNow) { delete params.syncNow; setTimeout(syncNow, 50); }

    // Connection
    const status = m.connected ? h("div.set-status", h("span.status", { style: "--c:var(--pos)" }, `Connected to ${m.org}`), h("span.faint", " · token "), h("span.num", `••••${m.tokenLast4}`)) : h("div.set-status", h("span.status", "Not connected"));
    const conn = card("Connection", "A Read Only API token lets Maslow Books read your Mercury accounts and transactions.", status);
    const acts = h("div.row.wrap");
    if (m.connected) {
      acts.append(UI.btn("Replace token", { icon: "key", onClick: () => tokenDialog(true) }),
        UI.btn("Test connection", { kind: "ghost", icon: "check", onClick: () => UI.toast(`Mercury answered. Connected to ${m.org}.`) }),
        UI.btn("Remove token", { kind: "ghost", icon: "trash", onClick: () => S.act("Removed the Mercury token", (data) => { Object.assign(data.mercury, { connected: false, tokenLast4: "", schedulerOn: false }); }, "Token removed from the Keychain") }));
    } else {
      acts.append(UI.btn("Add token", { kind: "primary", icon: "key", onClick: () => tokenDialog(false) }));
      if (!m.envImported) acts.append(UI.btn("Import token from .env.local", { icon: "upload", onClick: () => S.act("Imported the Mercury token from .env.local", (data, company) => {
        Object.assign(data.mercury, { connected: true, tokenLast4: "7c3e", envImported: true, org: data.mercury.org || company.legalName || company.name });
        if (!data.mercury.accounts?.length) data.mercury.accounts = [{ id: "m1", name: "Mercury Checking", mask: "2210", mapsTo: null, status: "Needs mapping" }];
      }, "Token imported · ••••7c3e. Delete .env.local now; the token lives in the Keychain.") }));
    }
    conn.append(acts);
    if (!m.connected) { const ol = h("ol.set-steps"); COPY.tokenSteps.forEach((s) => ol.append(h("li", { html: s }))); conn.append(h("div.set-sub", h("b", "Get a token"), ol)); }
    conn.append(h("ul.set-notes",
      h("li", COPY.note45),
      h("li", "The token is kept in the macOS Keychain, never in the database."),
      h("li", h("b", `${COPY.neverMoves}.`), " The token is Read Only.")));
    main.append(conn);
    if (!m.connected) return;

    // Daily sync
    const sync = card("Daily sync", "New Mercury transactions post to your inbox, unreviewed, with suggested categories. Pending transactions wait; cancelled ones never post.");
    const syncBtn = UI.btn(st.mercury.syncing ? "Syncing…" : "Sync now", { kind: "primary", icon: "sync", disabled: st.mercury.syncing, onClick: syncNow });
    if (st.mercury.syncing) syncBtn.classList.add("set-spin");
    headActions(sync, syncBtn);
    sync.append(h("div.set-headline", h("b", syncHeadline(m))));
    const schedRow = UI.settingRow("Sync every day", m.schedulerOn ? "On. Maslow Books checks Mercury once a day while it's open." : "Off. Turn it on when you're ready; until then use Sync now.",
      guardedToggle(m.schedulerOn, { label: "Daily sync", ask: () => ask({ title: "Turn on daily sync?", message: `Maslow Books will check Mercury once a day while the app is open and post new transactions to your inbox, unreviewed. Nothing is accepted without you. ${esc(COPY.neverMoves)}.`, confirmLabel: "Turn on daily sync" }),
        onChange: (on) => S.act(on ? "Turned on daily Mercury sync" : "Turned off daily Mercury sync", (data) => { data.mercury.schedulerOn = on; }, on ? "Daily sync is on" : "Daily sync is off") }));
    sync.append(schedRow);
    const per = h("div.set-acctstatus");
    m.accounts.forEach((a) => {
      const tone = a.status === "Synced" ? "ok" : a.status === "Paused: card sign" ? "warn" : a.status === "Needs mapping" ? "warn" : "";
      per.append(h("div.row", h("span.grow", `${a.name} ••${a.mask}`), UI.chip(a.status, { kind: tone })));
    });
    sync.append(h("div.set-sub", h("b", "Accounts"), per));
    const hist = syncHistory(m);
    if (hist.length) {
      const t = h("table.t");
      t.innerHTML = `<thead><tr><th>When</th><th>Result</th><th class="num">New</th></tr></thead><tbody>${hist.slice(0, 6).map((r) => `<tr><td>${esc(fmtDT(r.at))}</td><td>${r.ok ? `<span class="status" style="--c:var(--pos)">Synced</span>${r.auto != null ? ` <small class="faint">${r.suggested} suggested${r.auto ? `, ${r.auto} by rule` : ""}</small>` : ""}` : `<span class="status" style="--c:var(--err)">Stopped</span> <small class="faint">${esc(r.msg || "")}</small>`}</td><td class="num">${r.added}</td></tr>`).join("")}</tbody>`;
      sync.append(h("div.set-sub", h("b", "Recent syncs"), h("div.table-wrap", t)));
    }
    sync.append(h("div.row.wrap.set-foot", h("span.small.muted.grow", "Compare our categories with Mercury Books until Dec 31."), UI.btn("Open Mercury comparison", { sm: true, icon: "compare", onClick: () => MB.app.go("mercury-comparison") })));
    main.append(sync);

    // Account mapping
    const map = card("Account mapping", "Which account in your books each Mercury account posts to. Card accounts sync only after their amounts are confirmed.");
    const t = h("table.t.set-map");
    t.append(h("thead", h("tr", h("th", "Mercury account"), h("th", "Last 4"), h("th", "Maps to"), h("th", "Status"))));
    const tb = h("tbody");
    m.accounts.forEach((a) => {
      const sel = UI.select(mapOptions(a, m), a.mapsTo || "", { "aria-label": `Maps to for ${a.name}` });
      sel.addEventListener("change", () => { if (sel.value) setMapping(a, sel.value); });
      const cell = h("div.set-mapstatus");
      const tone = a.status === "Synced" || a.status === "Ready to sync" ? "ok" : a.status === "Not synced" ? "" : "warn";
      cell.append(UI.chip(a.status, { kind: tone }));
      if (a.signNote) cell.append(h("small.muted", a.signNote));
      if (a.status === "Paused: card sign") {
        const acctName = S.account(a.mapsTo)?.name || a.name;
        cell.append(h("small.set-paused", COPY.paused(acctName)));
        cell.append(UI.btn(st.mercury.checking === a.id ? "Checking…" : "Check again", { sm: true, icon: "sync", disabled: st.mercury.checking === a.id, onClick: () => checkSign(a) }));
      }
      tb.append(h("tr", h("td", h("b", a.name)), h("td.num", `••${a.mask}`), h("td", sel), h("td", cell)));
    });
    t.append(tb);
    map.append(h("div.table-wrap", t));
    main.append(map);
  }

  /* ================================================================== AI providers */
  const CAP = { pdf: "Reads PDFs", image: "Reads images", usage: "Reports usage" };
  const TASKS = [["statements", "Reading statements", "pdf", "can't read PDFs"], ["receipts", "Reading receipts", "image", "can't read images"], ["categories", "Suggesting categories"], ["ask", "Answering questions"]];
  const cfg = () => S.providers();
  const prov = (id) => cfg().providers.find((p) => p.id === id);

  function providerRow(p) {
    const connected = p.status === "Connected";
    const tone = connected ? (p.on ? "ok" : "") : /rejected/i.test(p.status) ? "err" : "warn";
    const row = h(`div.set-prov${p.on ? ".is-on" : ""}`);
    const capLine = p.caps.length ? p.caps.map((k) => CAP[k]).join(" · ") : "No supported capabilities";
    const lack = p.caps.length && !p.caps.includes("pdf") ? " · Can't read PDFs" : "";
    const meta = h("div.set-prov-meta",
      h("div.row.wrap.set-prov-name", UI.monoAvatar(p.name, p.id), h("b", p.name), UI.chip(st.ai.busy[p.id] ? "Checking…" : p.status, { kind: tone }), p.on ? UI.chip("On", { kind: "ok" }) : null),
      h("small", [p.group === "local" ? (p.plan ? `Uses ${p.plan}` : "Subscription CLI") : p.keyLast4 ? `Key ••••${p.keyLast4}` : "No key yet", p.version ? `Version ${p.version}` : null].filter(Boolean).join(" · ")),
      h("small", capLine + lack),
      h("small", `Files are sent to ${p.sendsTo}`),
      !connected && p.hint ? h("small.set-hint", { html: esc(p.hint).replace(/`([^`]+)`/g, "<code>$1</code>") }) : null);
    const ctrls = h("div.set-prov-ctrls");
    if (p.models?.length && connected) {
      const sel = UI.select(p.models, p.model, { "aria-label": `${p.name} model` });
      sel.addEventListener("change", () => { p.model = sel.value; saveApp(`Set ${p.name} model to ${sel.value}`); UI.toast(`${p.name} will use ${sel.value}`); });
      ctrls.append(sel);
    }
    ctrls.append(UI.btn(st.ai.busy[p.id] ? "Checking…" : "Check again", { sm: true, kind: "ghost", icon: "sync", disabled: !!st.ai.busy[p.id], onClick: () => checkProvider(p) }));
    if (p.group === "api") {
      ctrls.append(UI.btn(p.keyLast4 ? "Replace key" : "Add key", { sm: true, icon: "key", kind: p.keyLast4 ? "" : "primary", onClick: () => keyDialog(p) }));
      if (p.keyLast4) ctrls.append(UI.btn("Remove key", { sm: true, kind: "ghost", icon: "trash", onClick: () => { Object.assign(p, { keyLast4: "", status: "Key needed", on: false }); saveApp(`Removed the ${p.name} key`); UI.toast(`Key removed from the Keychain. ${p.name} is off.`); } }));
    }
    const sw = guardedToggle(p.on, { label: `Use ${p.name}`, disabled: !connected,
      ask: () => ask({ title: `Turn on ${p.name}?`, confirmLabel: `Turn on ${p.name}`,
        message: `When you use an AI feature, the file or transaction details it needs are sent to <b>${esc(p.sendsTo)}</b>${p.group === "local" ? ` through ${esc(p.plan || "your subscription")}` : " using your API key"}. Nothing is sent until you start a task. Every run is logged here without its content.` }),
      onChange: (on) => { p.on = on; saveApp(on ? `Turned on ${p.name}` : `Turned off ${p.name}`); UI.toast(on ? `${p.name} is on` : `${p.name} is off. Nothing more is sent to ${p.sendsTo}.`); } });
    sw.title = connected ? "" : "Connect it first";
    ctrls.append(h("label.set-switch", sw, h("span", p.on ? "On" : "Off")));
    row.append(meta, ctrls);
    return row;
  }

  function checkProvider(p) {
    st.ai.checks[p.id] = (st.ai.checks[p.id] || 0) + 1;
    const n = st.ai.checks[p.id];
    st.ai.busy[p.id] = true;
    MB.app.refresh();
    setTimeout(() => {
      st.ai.busy[p.id] = false;
      let msg;
      if (p.id === "codex" && p.status !== "Connected") {
        if (n >= 2) { p.status = "Connected"; msg = "Codex is signed in. Turn it on to use it."; } else msg = "Codex is installed but not signed in. Run codex login in Terminal, then check again.";
      } else if (p.id === "gemini-cli") msg = "Gemini CLI is here, but Maslow Books can't use it yet. Google replaced it with Antigravity CLI.";
      else if (p.group === "api") { if (p.keyLast4 && p.status !== "Key rejected") { p.status = "Connected"; msg = `${p.name} accepted the key.`; } else msg = p.keyLast4 ? "The saved key was rejected. Replace it with a new key." : "Add a key first."; }
      else msg = `${p.name}${p.version ? ` ${p.version}` : ""} is installed and signed in.`;
      saveApp(`Checked ${p.name}: ${p.status}`);
      UI.toast(msg);
    }, U.reduced() ? 200 : 900);
  }

  function keyDialog(p) {
    const inp = h("input.input.num", { type: "password", autocomplete: "off", spellcheck: "false", placeholder: p.id === "anthropic" ? "sk-ant-…" : "sk-…", "aria-label": `${p.name} key` });
    const err = h("span.error", { hidden: true, role: "alert" });
    const f = UI.field("API key", inp, { hint: "Kept in the macOS Keychain. Only the last 4 characters are shown here." });
    f.append(err);
    let save;
    const dlg = dialog({ title: `${p.keyLast4 ? "Replace" : "Add"} ${p.name} key`,
      body: h("div.stack", h("p.muted", `Create a key in your ${p.sendsTo} console and paste it here. Usage is billed by ${p.sendsTo} to that key.`), f),
      foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => { inp.value = ""; api.close(); } }), save = UI.btn("Save key", { kind: "primary", onClick: () => {
        const v = inp.value.trim();
        if (!v) { err.textContent = "Paste a key first."; err.hidden = false; inp.classList.add("invalid"); return; }
        inp.value = "";
        save.disabled = true; save.querySelector("span").textContent = `Checking with ${p.sendsTo}…`;
        setTimeout(() => {
          save.disabled = false; save.querySelector("span").textContent = "Save key";
          if (v.length < 20) {
            Object.assign(p, { status: "Key rejected", on: false });
            saveApp(`${p.name} rejected a key`);
            err.textContent = `Key rejected. ${p.sendsTo} didn't accept it. Check that you copied the whole key.`; err.hidden = false; inp.classList.add("invalid"); inp.focus();
            return;
          }
          Object.assign(p, { keyLast4: v.slice(-4), status: "Connected" });
          saveApp(`Saved a key for ${p.name}`);
          api.close();
          UI.toast(`Key saved · ••••${v.slice(-4)}. Turn ${p.name} on to use it.`);
        }, U.reduced() ? 0 : 600);
      } })] });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save.click(); });
    return dlg;
  }

  function taskSelect(key, label, cap, reason) {
    const c = cfg();
    const sel = h("select.select", { "aria-label": label });
    const def = prov(c.tasks.default);
    if (key !== "default") sel.append(h("option", { value: "" }, `Use default (${def?.name || "none"})`));
    for (const p of c.providers) {
      const why = p.status !== "Connected" ? "not connected" : !p.on ? "turned off" : cap && !p.caps.includes(cap) ? reason : "";
      const o = h("option", { value: p.id }, why ? `${p.name} — ${why}` : p.name);
      o.disabled = !!why;
      sel.append(o);
    }
    sel.value = (key === "default" ? c.tasks.default : c.tasks[key]) || "";
    if (sel.selectedOptions[0]?.disabled && key !== "default") sel.value = "";
    sel.addEventListener("change", () => {
      if (key === "default") c.tasks.default = sel.value; else c.tasks[key] = sel.value || null;
      saveApp(`Set ${label.toLowerCase()} to ${prov(sel.value)?.name || "the default"}`);
      UI.toast(`${label}: ${prov(sel.value)?.name || `default (${def?.name || "none"})`}`);
    });
    return sel;
  }

  function usageCard() {
    const c = cfg();
    const cutoff = U.addDays(U.today(), -30);
    const recent = c.runs.filter((r) => r.at.slice(0, 10) >= cutoff);
    const t = h("table.t");
    t.innerHTML = `<thead><tr><th>Provider</th><th class="num">Runs</th><th class="num">Failures</th><th class="num">Tokens in</th><th class="num">Tokens out</th><th class="num">Cost</th></tr></thead>`;
    const tb = h("tbody");
    for (const p of c.providers) {
      const rs = recent.filter((r) => r.provider === p.id);
      if (!rs.length && !p.on) continue;
      const fails = rs.filter((r) => !r.ok).length;
      let cost;
      if (!rs.length) cost = "—";
      else if (p.group === "local") cost = "included in your subscription";
      else if (rs.some((r) => r.cost == null)) cost = "not reported";
      else cost = `${money(U.sum(rs, (r) => r.cost))}${p.caps.includes("usage") ? "" : " est."}`;
      tb.append(h("tr", h("td", p.name), h("td.num", rs.length), h("td.num", { class: fails ? "neg" : "" }, fails), h("td.num", U.sum(rs, (r) => r.tokensIn).toLocaleString()), h("td.num", U.sum(rs, (r) => r.tokensOut).toLocaleString()), h("td.num", h("span", { class: cost.startsWith("$") ? "" : "faint" }, cost))));
    }
    if (!tb.children.length) tb.append(h("tr", h("td", { colspan: 6 }, h("span.faint", "No runs in the last 30 days. Runs show up here after you read a statement or receipt with AI."))));
    t.append(tb);
    const el = card("Usage", "Last 30 days. Each run logs the provider, task, model, tokens, cost and time. Never the prompt, the output, file names or keys.", h("div.table-wrap", t));
    if (recent.length) {
      const list = h("div.set-runs");
      recent.slice(0, 6).forEach((r) => list.append(h("div.row", h("span.status", { style: `--c:${r.ok ? "var(--pos)" : "var(--err)"}` }, r.ok ? "OK" : "Failed"), h("span.grow", r.task), h("small.faint", `${prov(r.provider)?.name || r.provider} · ${fmtDT(r.at.slice(0, 16))} · ${(r.ms / 1000).toFixed(1)} s`))));
      el.append(h("div.set-sub", h("b", "Recent runs"), list));
    }
    return el;
  }

  function automationCard() {
    const a = cfg().automation, acc = cfg().accuracy;
    const pct = acc.reviewed ? Math.round((acc.accepted / acc.reviewed) * 100) : 0;
    const el = card("Automation", "Today the AI only suggests. These settings shape automatic categorization: rules, then vendor memory, then AI. Auto-accepted transactions are categorized for you and still wait in your inbox until you mark them reviewed.");
    el.querySelector(".set-card-title h2").append(" ", h("span.set-plan", "Next step beyond the current plan"));
    const LEVELS = [["suggest", "Suggest only", "Nothing changes until you accept."], ["auto-high", "Auto-accept high confidence", "Rules and vendor memory above the threshold."], ["auto-all", "Auto-accept everything above the threshold", "Includes AI-only suggestions. Each one keeps its Why."]];
    const radios = h("div.radio-cards.set-levels", { role: "radiogroup", "aria-label": "Autonomy level" });
    LEVELS.forEach(([v, t, s]) => {
      const r = h("input", { type: "radio", name: "set-level", value: v });
      r.checked = a.level === v;
      r.addEventListener("change", () => { a.level = v; saveApp(`Set automation to ${t.toLowerCase()}`); UI.toast(`Automation: ${t}`); });
      radios.append(h("label.radio-card", r, h("span", h("b", t), h("small", s))));
    });
    el.append(radios);
    // Threshold dial with measured accuracy.
    const waiting = S.entries().filter((e) => !e.reviewed && e.suggestion);
    const above = (th) => waiting.filter((e) => (e.suggestion.confidence || 0) * 100 >= th).length;
    const val = h("b.num.set-th-val", `${a.threshold}%`);
    const slider = h("input.set-range", { type: "range", min: 80, max: 99, step: 1, value: a.threshold, "aria-label": "Confidence threshold" });
    const track = h("div.set-dial", h("i.set-dial-th", { style: `--p:${(a.threshold - 80) / 19}` }), h("i.set-dial-acc", { style: `--p:${Math.max(0, Math.min(1, (pct - 80) / 19))}`, title: `Measured accuracy ${pct}%` }));
    const live = h("small.muted", `Of the ${waiting.length} suggestions waiting now, ${above(a.threshold)} are at or above ${a.threshold}%.`);
    const warn = h("small.set-th-warn", { hidden: a.threshold <= pct }, `Your threshold is above your measured accuracy, so only the most certain suggestions would qualify.`);
    slider.addEventListener("input", () => {
      const v = Number(slider.value);
      val.textContent = `${v}%`; track.firstChild.style.setProperty("--p", (v - 80) / 19);
      live.textContent = `Of the ${waiting.length} suggestions waiting now, ${above(v)} are at or above ${v}%.`;
      warn.hidden = v <= pct;
    });
    slider.addEventListener("change", () => { a.threshold = Number(slider.value); saveApp(`Set the confidence threshold to ${a.threshold}%`); UI.toast(`Threshold set to ${a.threshold}%`); });
    el.append(h("div.set-threshold",
      h("div.row.wrap", h("span.grow", h("b", "Confidence threshold"), h("small.muted", " Used when auto-accept is on.")), val),
      slider, track,
      h("div.row.wrap.set-dial-legend", h("span", h("i.set-key-th"), "Threshold"), h("span", h("i.set-key-acc"), `Measured accuracy ${pct}%`)),
      h("p.set-accuracy", `You accepted ${acc.accepted} of ${acc.reviewed} suggestions as-is: ${pct}%`), live, warn));
    const T = [
      ["vendorMemory", "Vendor memory", "Remember how you categorize each vendor and suggest the same next time."],
      ["neverAutoBalanceSheet", "Never auto-accept balance-sheet categories", "Assets, liabilities and equity always need your OK. This can't be turned off.", true],
      ["anomalyAlerts", "Anomaly alerts", "Flag price changes and large first payments on Today."],
      ["ask", "Ask your books", "Answer questions in Ask Maslow and ⌘K. Answers always link to their entries."],
      ["explain", "Explain every categorization", "Show the method, confidence and evidence on every result."],
      ["learnFromEdits", "Learn from my edits", "Use your category changes to improve later suggestions. Your edits stay on this Mac."],
    ];
    const toggles = h("div.set-toggles");
    T.forEach(([k, t, s, locked]) => {
      const tg = UI.toggle(locked ? true : a[k], (on) => { a[k] = on; saveApp(`${on ? "Turned on" : "Turned off"} ${t.toLowerCase()}`); UI.toast(`${t}: ${on ? "on" : "off"}`); }, t);
      if (locked) { tg.disabled = true; tg.title = "Always on"; }
      toggles.append(UI.settingRow(t, esc(s) + (locked ? ' <span class="chip locked set-lock">Locked on</span>' : ""), tg));
    });
    el.append(toggles);
    return el;
  }

  function howCard() {
    const step = (n, t, s) => h("li.set-pipe-step", h("span.set-pipe-n", n), h("div", h("b", t), h("small", s)));
    return card("How the AI works", "",
      h("ol.set-pipe", step("1", "Rules", "Your rules run first. A matching rule always wins."), step("2", "Vendor memory", "Then your own history: how you categorized this vendor before."), step("3", "AI", "Only what's left goes to the provider you picked.")),
      h("ul.set-notes",
        h("li", h("b", "What's sent: "), "the bank description, amount, date and the names of your categories. For statements and receipts, the file you chose. Never your keys, and never another business's data."),
        h("li", h("b", "Nothing posts without review. "), "AI results stay unreviewed until you accept them. Balance-sheet categories are never auto-accepted."),
        h("li", h("b", "Every result is explained. "), "Each categorization keeps its method, confidence and evidence in the Why panel.")));
  }

  function renderAI(view) {
    const main = layout(view, "settings-ai", { title: "AI providers", sub: COPY.aiIntro });
    const c = cfg();
    if (!MB.ai.anyOn()) main.append(UI.callout("info", "No provider is on", "AI features stay off until you turn one on. Nothing has been sent."));
    const local = card(COPY.groupLocal, esc(COPY.groupLocalNote));
    c.providers.filter((p) => p.group === "local").forEach((p) => local.append(providerRow(p)));
    const api = card(COPY.groupApi, "Billed by the provider to your own key. Keys are kept in the macOS Keychain; only the last 4 characters show here.");
    c.providers.filter((p) => p.group === "api").forEach((p) => api.append(providerRow(p)));
    const tasks = card("Which provider does what", "A default, plus overrides per task. Providers that can't do a task are listed but can't be picked.");
    const grid = h("div.set-tasks");
    grid.append(h("div.set-task", h("div", h("b", "Default"), h("small.muted", `Now: ${MB.ai.providerFor("default")?.name || "no provider on"}`)), taskSelect("default", "Default provider")));
    TASKS.forEach(([k, label, cap, reason]) => grid.append(h("div.set-task", h("div", h("b", label), h("small.muted", `Now: ${MB.ai.providerFor(k)?.name || "no provider on"}`)), taskSelect(k, label, cap, reason))));
    tasks.append(grid);
    main.append(local, api, tasks, usageCard(), automationCard(), howCard());
  }

  /* ================================================================== Books */
  const START_SCREENS = [["today", "Today"], ["inbox", "Inbox"], ["transactions", "Transactions"], ["reports-pnl", "Profit and loss"], ["close", "Close the month"], ["ask", "Ask Maslow"]];
  function startScreenSelect() {
    const sel = UI.select(START_SCREENS.map(([value, label]) => ({ value, label })), S.prefs().startScreen || "today", { "aria-label": "Start screen" });
    sel.addEventListener("change", () => { S.setPref("startScreen", sel.value); UI.toast(`Maslow Books now opens on ${START_SCREENS.find(([v]) => v === sel.value)[1]}`); });
    return sel;
  }
  /** Last Dec 31 on or before a date. */
  const lastDec31 = (date) => { const y = Number(date.slice(0, 4)); return date >= `${y}-12-31` ? `${y}-12-31` : `${y - 1}-12-31`; };

  function taxesFiledDialog(c) {
    const cur = c.taxesFiledThrough;
    const date = UI.input({ type: "date", value: cur || lastDec31(c.closedThrough), max: c.closedThrough, "aria-label": "Taxes filed through" });
    const clear = h("input", { type: "checkbox" });
    const err = h("span.error", { hidden: true, role: "alert" });
    const warnBox = h("div");
    const typed = UI.input({ placeholder: cur || "", autocomplete: "off", "aria-label": `Type ${cur} to confirm` });
    const typedField = UI.field(`Type ${cur} to confirm`, typed);
    const f = UI.field("Taxes filed through", date, { hint: `Choose a date on or before the close date, ${U.fmtDate(c.closedThrough, { year: true })}.` });
    f.append(err);
    let save;
    const state = () => {
      const val = clear.checked ? null : date.value || null;
      const earlier = cur && (val === null || val < cur);
      const after = val && val > c.closedThrough;
      err.textContent = after ? `Choose a date on or before the close date, ${U.fmtDate(c.closedThrough, { year: true })}.` : ""; err.hidden = !after;
      date.disabled = clear.checked;
      warnBox.innerHTML = "";
      if (earlier) warnBox.append(UI.callout("warn", val === null ? "Clearing it lets every closed year be reopened." : `Moving it earlier lets the books after ${U.fmtDate(val, { year: true })} be reopened.`, ""), typedField);
      const needType = earlier;
      save.disabled = val === cur || after || (needType && typed.value.trim() !== cur) || (!val && !cur);
      return { val };
    };
    const body = h("div.stack", h("p.muted", "Years up to this date can't be reopened. Update this each year after you file your taxes."), f);
    if (cur) body.append(h("label.check", clear, h("span", "Clear the date")));
    body.append(warnBox);
    dialog({ title: "Taxes filed through", body, foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), save = UI.btn("Save", { kind: "primary", onClick: () => {
      const { val } = state();
      if (save.disabled) return;
      api.close();
      S.act(val ? `Set taxes filed through ${val}` : "Cleared taxes filed through", (data, company) => {
        if (val && company.closedThrough && val > company.closedThrough) S.fail("TAXES_FILED_AFTER_CLOSE", "Taxes filed through must be on or before the close date.");
        company.taxesFiledThrough = val;
      }, val ? `Taxes filed through ${U.fmtDate(val, { year: true })}` : "Taxes filed through cleared");
    } })] });
    [date, clear, typed].forEach((el) => { el.addEventListener("input", state); el.addEventListener("change", state); });
    state();
  }

  function renderBooks(view) {
    const c = co(), d = D();
    const main = layout(view, "settings-books", { title: "Books", sub: "How these books are kept: the close date, the tax floor and the basics." });
    if (ro()) main.append(roNote());
    const close = card("Closing", "Entries on or before the close date are locked. Fix them with a correcting entry.");
    close.append(UI.settingRow("Books closed through", c.closedThrough ? `<span class="num">${U.fmtDate(c.closedThrough, { year: true })}</span>. Close and reopen from the Close screen.` : "No period is closed yet.",
      UI.btn(ro() ? "View close checklist" : `Close ${U.monthLabel(MB.app.nextCloseMonth(), true)}`, { sm: true, icon: "lock", onClick: () => MB.app.go("close") })));
    const taxBtn = UI.btn("Change", { sm: true, icon: "edit", disabled: ro() || !c.closedThrough, title: !c.closedThrough ? "Close a period first" : "", onClick: () => taxesFiledDialog(c) });
    close.append(UI.settingRow("Taxes filed through", `${c.taxesFiledThrough ? `<span class="num set-strong">${U.fmtDate(c.taxesFiledThrough, { year: true })}</span>. ` : "Not set. "}Years up to this date can't be reopened. Update this each year after you file your taxes.${!c.closedThrough ? " Close a period first." : ""}`, taxBtn));
    main.append(close);

    const basics = card("Basics", "");
    basics.append(UI.settingRow("Accounting method", "Cash: income when money arrives, expenses when it leaves.",
      h("div.seg.set-seg", { role: "radiogroup", "aria-label": "Accounting method" }, h("button", { type: "button", "aria-pressed": "true", class: "is-on" }, "Cash"), h("button", { type: "button", disabled: true, title: "Not yet supported" }, "Accrual"))));
    basics.lastChild.querySelector("small").append(h("br"), h("span.faint", "Accrual: not yet supported."));
    const fy = h("select.select", { "aria-label": "Fiscal year start", disabled: ro() });
    U.MONTHS_LONG.forEach((m, i) => { const o = h("option", { value: m }, i ? `${m} — not yet supported` : `${m} (calendar year)`); o.disabled = i > 0; fy.append(o); });
    basics.append(UI.settingRow("Fiscal year start", `Fiscal year end: ${COPY.fyNote}. Other fiscal years aren't supported yet.`, fy));
    const thr = d.receiptsOver ?? 7500;
    const thrIn = UI.input({ value: (thr / 100).toFixed(2), inputmode: "decimal", class: "num set-money", "aria-label": "Receipts required over", disabled: ro() });
    const thrErr = h("span.error", { hidden: true });
    thrIn.addEventListener("change", () => {
      const v = U.parseMoney(thrIn.value);
      if (Number.isNaN(v) || v < 0) { thrErr.textContent = "Enter an amount like 75.00."; thrErr.hidden = false; thrIn.classList.add("invalid"); return; }
      thrErr.hidden = true; thrIn.classList.remove("invalid");
      if (v === thr) return;
      S.act(`Receipts required over ${money(v)}`, (data) => { data.receiptsOver = v; }, `Receipts now needed over ${money(v)}`);
    });
    basics.append(UI.settingRow("Receipts required over", "Expenses above this amount get a “needs a receipt” reminder.", h("div.set-moneywrap", h("span.faint", "$"), thrIn, thrErr)));
    basics.append(UI.settingRow("Default start screen", "What Maslow Books opens on. Also in Appearance.", startScreenSelect()));
    basics.append(UI.settingRow("Books start", `<span class="num">${U.fmtDate(c.booksStart, { year: true })}</span>${S.entries().length ? ". Locked because the books have entries." : ". You can change it under Business until the first entry."}`, UI.btn("Business", { sm: true, kind: "ghost", icon: "arrow", onClick: () => MB.app.go("settings-business") })));
    main.append(basics);
  }

  /* ================================================================== Team */
  const ROLES = [["accountant", "Accountant", "Read everything and comment. Can't change entries."], ["bookkeeper", "Bookkeeper", "Edit and categorize. Can't close or reopen periods."], ["viewer", "Viewer", "Read-only access to reports."]];
  const roleLabel = (r) => (r === "owner" ? "Owner" : ROLES.find(([k]) => k === r)?.[1] || r);
  function questions() {
    const out = [];
    for (const e of S.entries()) (e.comments || []).forEach((cm, i) => { if (cm.role === "accountant") out.push({ e, cm, i }); });
    return out.sort((a, b) => Number(!!a.cm.answered) - Number(!!b.cm.answered) || b.cm.at.localeCompare(a.cm.at));
  }
  function renderTeam(view) {
    const d = D();
    const main = layout(view, "settings-team", { title: "Team and accountant", sub: "Give your accountant read access and answer their questions where the numbers are." });
    main.append(UI.callout("info", "Comes with hosted Maslow-HQ", "Today Maslow Books runs only on this Mac. In this prototype, invites and roles work so you can try the flow; nobody receives an email."));
    if (ro()) main.append(roNote());
    const u = S.user();
    const team = (d.team || []).some((m) => m.role === "owner") ? d.team : [{ id: "u_owner", name: u.name, email: u.email, role: "owner", status: "active" }, ...(d.team || [])];
    const members = card("Members", `${plural(team.filter((m) => m.status === "active").length, "person", "people")} with access.`);
    const list = h("div");
    team.filter((m) => m.status === "active").forEach((m) => {
      const ctrls = h("div.row");
      if (m.role !== "owner" && !ro()) {
        const sel = UI.select(ROLES.map(([value, label]) => ({ value, label })), m.role, { "aria-label": `Role for ${m.name}` });
        sel.addEventListener("change", () => S.act(`Changed ${m.name} to ${roleLabel(sel.value)}`, (data) => { data.team.find((x) => x.id === m.id).role = sel.value; }, `${m.name} is now ${roleLabel(sel.value)}`));
        ctrls.append(sel, UI.btn("", { icon: "trash", kind: "ghost", sm: true, title: `Remove ${m.name}`, onClick: () => S.act(`Removed ${m.name} from the team`, (data) => { data.team = data.team.filter((x) => x.id !== m.id); }, `${m.name} no longer has access`) }));
      } else ctrls.append(UI.chip(roleLabel(m.role)));
      list.append(h("div.list-row", UI.monoAvatar(m.name, m.email), h("div.grow", h("b", m.name), h("small", `${m.email} · ${roleLabel(m.role)}${m.role !== "owner" ? ` — ${ROLES.find(([k]) => k === m.role)?.[2] || ""}` : ""}`)), ctrls));
    });
    if (!list.children.length) list.append(UI.empty({ title: "Just you so far", text: "Invite your accountant below.", orb: false }));
    members.append(list);
    main.append(members);

    if (!ro()) {
      const email = UI.input({ type: "email", placeholder: "name@firm.example", "aria-label": "Email" });
      const role = UI.select(ROLES.map(([value, label]) => ({ value, label })), "accountant", { "aria-label": "Role" });
      const roleHint = h("small.muted", ROLES[0][2]);
      role.addEventListener("change", () => { roleHint.textContent = ROLES.find(([k]) => k === role.value)[2]; });
      const err = h("span.error", { hidden: true });
      const send = () => {
        const v = email.value.trim().toLowerCase();
        const msg = !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? "Enter an email address like name@firm.example." : team.some((m) => m.email.toLowerCase() === v && m.status !== "removed") ? "That person already has access or an invite." : "";
        err.textContent = msg; err.hidden = !msg; email.classList.toggle("invalid", !!msg);
        if (msg) return;
        S.act(`Invited ${v} as ${roleLabel(role.value)}`, (data) => { data.team.push({ id: U.uid("u"), name: v, email: v, role: role.value, status: "invited", invitedAt: U.today() }); }, `Invite ready for ${v}`);
      };
      email.addEventListener("keydown", (e) => { if (e.key === "Enter") send(); });
      const inv = card("Invite someone", "They get their own sign-in. You can change their role or remove them at any time.",
        h("div.set-invite", UI.field("Email", email), UI.field("Role", role), UI.btn("Send invite", { kind: "primary", icon: "send", onClick: send })), err, roleHint);
      const pending = team.filter((m) => m.status === "invited");
      if (pending.length) {
        const pl = h("div.set-sub", h("b", "Pending invites"));
        pending.forEach((m) => pl.append(h("div.list-row", h("div.grow", h("b", m.email), h("small", `${roleLabel(m.role)} · invited ${U.fmtDate(m.invitedAt)}`)),
          UI.btn("Resend", { sm: true, kind: "ghost", onClick: () => { saveApp(`Resent the invite to ${m.email}`); UI.toast(`Invite resent to ${m.email}`); } }),
          UI.btn("Mark accepted", { sm: true, kind: "ghost", title: "Simulate them accepting", onClick: () => S.act(`${m.email} accepted the invite`, (data) => { data.team.find((x) => x.id === m.id).status = "active"; }, `${m.email} joined as ${roleLabel(m.role)}`) }),
          UI.btn("Revoke", { sm: true, kind: "ghost", icon: "x", onClick: () => S.act(`Revoked the invite to ${m.email}`, (data) => { data.team = data.team.filter((x) => x.id !== m.id); }, "Invite revoked") }))));
        inv.append(pl);
      }
      main.append(inv);
    }

    const qs = questions();
    const open = qs.filter((q) => !q.cm.answered).length;
    const qc = card("Questions from your accountant", open ? `${plural(open, "question")} waiting for you. Answer here or on the transaction.` : "Nothing waiting. Questions your accountant leaves on transactions show up here.");
    if (!qs.length) qc.append(UI.empty({ title: "No questions yet", text: "When your accountant comments on a transaction, it lands here and in your notifications.", orb: false }));
    qs.forEach(({ e, cm, i }) => {
      const replies = (e.comments || []).slice(i + 1).filter((x) => x.role !== "accountant");
      const row = h(`div.set-q${cm.answered ? ".is-done" : ""}`,
        h("div.row.wrap", UI.monoAvatar(cm.who, cm.who), h("div.grow", h("b", cm.who), h("small.faint", ` · ${fmtDT(cm.at.slice(0, 16))}`)), cm.answered ? UI.chip("Answered", { kind: "ok" }) : UI.chip("Waiting on you", { kind: "warn" })),
        h("p.set-q-text", `“${cm.text}”`),
        h("button.set-q-entry", { type: "button", onclick: () => MB.app.go("transactions", { open: e.id }) }, h("span", { html: icon("list") }), h("span.grow", `${e.payee} · ${U.fmtDate(e.date)}`), h("span.num", { class: e.amount < 0 ? "neg" : "pos" }, money(e.amount, { sign: true })), h("span", { html: icon("chev") })));
      replies.forEach((rp) => row.append(h("p.set-q-reply", h("b", `${rp.who}: `), rp.text)));
      if (!cm.answered && !ro()) {
        if (st.team.replyFor === `${e.id}|${i}`) {
          const ta = h("textarea.textarea", { placeholder: "Your answer", "aria-label": "Your answer", rows: 2 });
          const err = h("span.error", { hidden: true });
          row.append(ta, err, h("div.row", h("span.spacer"), UI.btn("Cancel", { sm: true, kind: "ghost", onClick: () => { st.team.replyFor = null; MB.app.refresh(); } }), UI.btn("Send answer", { sm: true, kind: "primary", onClick: () => {
            if (!ta.value.trim()) { err.textContent = "Write an answer first."; err.hidden = false; return; }
            st.team.replyFor = null;
            const text = ta.value.trim();
            S.act(`Answered ${cm.who} on ${e.payee}`, (data) => { const en = data.entries.find((x) => x.id === e.id); en.comments[i].answered = true; en.comments.splice(i + 1, 0, { id: U.uid("cm"), who: S.user().name, role: "owner", at: nowIso(), text }); }, "Answer sent");
          } })));
          setTimeout(() => ta.focus(), 30);
        } else row.append(h("div.row", UI.btn("Answer", { sm: true, icon: "send", onClick: () => { st.team.replyFor = `${e.id}|${i}`; MB.app.refresh(); } }), UI.btn("Mark answered", { sm: true, kind: "ghost", onClick: () => S.act(`Marked ${cm.who}'s question answered`, (data) => { data.entries.find((x) => x.id === e.id).comments[i].answered = true; }, "Marked answered") })));
      }
      qc.append(row);
    });
    main.append(qc);
  }

  /* ================================================================== Tags */
  const tagUsage = (id) => S.entries().filter((e) => (e.tags || []).includes(id) || e.lines.some((l) => (l.tagIds || []).includes(id))).length;
  const tagGroups = () => [...new Set([...(D().tagGroups || []), ...S.tags().map((t) => t.group).filter(Boolean)])];
  function tagDialog(tag) {
    const name = UI.input({ value: tag?.name || "", maxlength: 60, autofocus: true });
    const group = UI.input({ value: tag?.group || st.tags.newGroup || "", list: "set-groups", placeholder: "e.g. Projects" });
    const dl = h("datalist", { id: "set-groups" }, tagGroups().map((g) => h("option", { value: g })));
    let color = tag?.color || PALETTE[S.tags().length % PALETTE.length][0];
    const sw = h("div.set-swatches", { role: "radiogroup", "aria-label": "Colour" });
    const drawSw = () => { sw.innerHTML = ""; PALETTE.forEach(([c, l]) => sw.append(h("button.set-swatch", { type: "button", role: "radio", "aria-checked": String(c === color), "aria-label": l, title: l, style: `--c:${c}`, onclick: () => { color = c; drawSw(); } }))); };
    drawSw();
    const err = h("span.error", { hidden: true });
    const nf = UI.field("Name", name); nf.append(err);
    let save;
    dialog({ title: tag ? "Edit tag" : "New tag", body: h("div.stack", nf, UI.field("Group", group, { hint: "Optional. Tags in a group report side by side." }), dl, h("div.field", h("span.label", "Colour"), sw)),
      foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), save = UI.btn(tag ? "Save tag" : "Create tag", { kind: "primary", onClick: () => {
        const n = name.value.trim(), g = group.value.trim();
        const msg = !n ? "Give the tag a name." : S.tags().some((t) => t.id !== tag?.id && t.name.toLowerCase() === n.toLowerCase()) ? "A tag with that name already exists." : "";
        err.textContent = msg; err.hidden = !msg; name.classList.toggle("invalid", !!msg);
        if (msg) return;
        api.close();
        st.tags.newGroup = null;
        if (tag) S.act(`Edited tag ${n}`, (data) => { Object.assign(data.tags.find((t) => t.id === tag.id), { name: n, group: g, color }); }, `Saved ${n}`);
        else S.act(`Created tag ${n}`, (data) => { data.tags.push({ id: U.uid("t"), name: n, group: g, color }); }, `Created ${n}`);
      } })] });
    name.addEventListener("keydown", (e) => { if (e.key === "Enter") save.click(); });
  }
  function renderTags(view) {
    const main = layout(view, "settings-tags", { title: "Tags", sub: "Label transactions by project, client or event, then report on them.",
      actions: ro() ? [] : [UI.btn("New group", { icon: "plus", onClick: () => groupDialog() }), UI.btn("New tag", { kind: "primary", icon: "plus", onClick: () => tagDialog() })] });
    if (ro()) main.append(roNote());
    const tags = S.tags();
    const groups = tagGroups();
    if (!tags.length && !groups.length) {
      main.append(h("section.card.glass", UI.empty({ title: "No tags yet", text: "Create a tag for a project or client, then add it to transactions.", action: ro() ? null : UI.btn("New tag", { kind: "primary", icon: "plus", onClick: () => tagDialog() }) })));
      return;
    }
    const buckets = [...groups.map((g) => [g, tags.filter((t) => t.group === g)]), ["", tags.filter((t) => !t.group)]].filter(([g, l]) => g || l.length);
    for (const [g, list] of buckets) {
      const el = card(g || "Ungrouped", g ? `${plural(list.length, "tag")}` : "Tags without a group.");
      if (g && !ro()) headActions(el,
        UI.btn("Add tag", { sm: true, kind: "ghost", icon: "plus", onClick: () => { st.tags.newGroup = g; tagDialog(); } }),
        UI.btn("Rename group", { sm: true, kind: "ghost", icon: "edit", onClick: () => groupDialog(g) }),
        UI.btn("", { sm: true, kind: "ghost", icon: "trash", title: `Delete group ${g}`, onClick: () => S.act(`Deleted tag group ${g}`, (data) => { data.tagGroups = (data.tagGroups || []).filter((x) => x !== g); data.tags.forEach((t) => { if (t.group === g) t.group = ""; }); }, `Deleted ${g}. Its tags moved to Ungrouped.`) }));
      if (!list.length) el.append(h("p.muted.small", "No tags in this group."));
      list.forEach((t) => {
        const n = tagUsage(t.id);
        const row = h("div.list-row", h("span.set-tagdot", { style: `--c:${t.color}` }), h("div.grow", h("b", t.name), h("small", n ? `Used on ${plural(n, "transaction")}` : "Not used yet")));
        if (n) row.append(UI.btn("Report", { sm: true, kind: "ghost", icon: "reports", onClick: () => MB.app.go("reports-tags", { tagId: t.id }) }));
        if (!ro()) row.append(UI.btn("Edit", { sm: true, kind: "ghost", icon: "edit", onClick: () => tagDialog(t) }),
          UI.btn("", { sm: true, kind: "ghost", icon: "trash", title: `Delete ${t.name}`, onClick: () => S.act(`Deleted tag ${t.name}`, (data) => { data.tags = data.tags.filter((x) => x.id !== t.id); data.entries.forEach((e) => { if (e.tags?.includes(t.id)) e.tags = e.tags.filter((x) => x !== t.id); e.lines.forEach((l) => { if (l.tagIds) l.tagIds = l.tagIds.filter((x) => x !== t.id); }); }); }, `Deleted ${t.name}${n ? ` from ${plural(n, "transaction")}` : ""}`) }));
        el.append(row);
      });
      main.append(el);
    }
    main.append(h("div.row.set-linkrow", h("span.muted.small.grow", "See income and spending for each tag."), UI.btn("Open the by-tag report", { sm: true, icon: "reports", onClick: () => MB.app.go("reports-tags") })));
  }
  function groupDialog(old) {
    const inp = UI.input({ value: old || "", maxlength: 40, autofocus: true });
    const err = h("span.error", { hidden: true });
    const f = UI.field("Group name", inp, { hint: "For example Projects, Clients or Departments." }); f.append(err);
    let save;
    dialog({ title: old ? "Rename group" : "New tag group", body: f, foot: (api) => [UI.btn("Cancel", { kind: "ghost", onClick: () => api.close() }), save = UI.btn(old ? "Rename" : "Create group", { kind: "primary", onClick: () => {
      const v = inp.value.trim();
      const msg = !v ? "Give the group a name." : v !== old && tagGroups().some((g) => g.toLowerCase() === v.toLowerCase()) ? "That group already exists." : "";
      err.textContent = msg; err.hidden = !msg; inp.classList.toggle("invalid", !!msg);
      if (msg) return;
      api.close();
      if (old) S.act(`Renamed tag group ${old} to ${v}`, (data) => { data.tagGroups = (data.tagGroups || []).map((g) => (g === old ? v : g)); data.tags.forEach((t) => { if (t.group === old) t.group = v; }); }, `Renamed to ${v}`);
      else S.act(`Created tag group ${v}`, (data) => { data.tagGroups = [...(data.tagGroups || []), v]; }, `Created ${v}`);
    } })] });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") save.click(); });
  }

  /* ================================================================== Notifications */
  function renderNotifications(view) {
    const n = D().notifications;
    const main = layout(view, "settings-notifications", { title: "Notifications", sub: "What Maslow Books tells you about, in the bell and in the weekly email." });
    if (ro()) main.append(roNote());
    const ROWS = [["weeklyDigest", "Weekly digest", "Monday morning: what changed, what's waiting and what blocks the next close."], ["closeReminder", "Close reminder", "A nudge when last month is ready to close."],
      ["syncErrors", "Sync problems", "When the Mercury sync stops or a card pauses."], ["taxDates", "Tax dates", "Estimated tax payments and 1099 deadlines, a week ahead."], ["accountantQuestions", "Accountant questions", "When your accountant asks about a transaction."]];
    const el = card("Notify me about", "");
    ROWS.forEach(([k, t, s]) => {
      const tg = UI.toggle(n[k], (on) => S.act(`${on ? "Turned on" : "Turned off"} ${t.toLowerCase()} notifications`, (data) => { data.notifications[k] = on; }, `${t}: ${on ? "on" : "off"}`), t);
      tg.disabled = ro();
      el.append(UI.settingRow(t, esc(s), tg));
    });
    const large = UI.input({ value: (n.largeTxn / 100).toFixed(0), inputmode: "decimal", class: "num set-money", "aria-label": "Large transaction alert over", disabled: ro() });
    const err = h("span.error", { hidden: true });
    large.addEventListener("change", () => {
      const v = U.parseMoney(large.value);
      if (Number.isNaN(v) || v <= 0) { err.textContent = "Enter an amount over $0."; err.hidden = false; large.classList.add("invalid"); return; }
      err.hidden = true; large.classList.remove("invalid");
      if (v !== n.largeTxn) S.act(`Large-transaction alert over ${money(v, { dp: 0 })}`, (data) => { data.notifications.largeTxn = v; }, `Alerts for transactions over ${money(v, { dp: 0 })}`);
    });
    el.append(UI.settingRow("Large transaction alert", "Tell me when money in or out is over this amount.", h("div.set-moneywrap", h("span.faint", "$"), large, err)));
    main.append(el);
    main.append(h("p.small.faint.set-linkrow", "Notifications show in the bell at the top right. Email delivery comes with hosted Maslow-HQ."));
  }

  /* ================================================================== Appearance */
  function applyPrefs() {
    const p = S.state && S.prefs();
    if (!p) return;
    document.documentElement.dataset.motion = p.motion || "full";
    document.documentElement.dataset.density = p.density || "comfortable";
  }
  function prefSeg(key, opts, label, after) {
    return UI.seg(opts, S.prefs()[key], (v) => {
      if (S.prefs()[key] === v) return;
      if (key === "mode") MB.app.toggleTheme();
      else S.setPref(key, v);
      applyPrefs();
      after?.(v);
      UI.toast(`${label}: ${opts.find((o) => o.value === v).label}`);
    }, { ariaLabel: label });
  }
  function renderAppearance(view) {
    const main = layout(view, "settings-appearance", { title: "Appearance", sub: "How Maslow Books looks and moves on this Mac. These apply to every business." });
    const el = card("Look and feel", "");
    el.append(UI.settingRow("Theme", "Night is easier on the eyes; Day is better in bright rooms.", prefSeg("mode", [{ value: "night", label: "Night" }, { value: "day", label: "Day" }], "Theme")));
    el.append(UI.settingRow("Motion", "Reduced keeps every change but drops travel and decoration. Your system's reduced-motion setting always wins.", prefSeg("motion", [{ value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }], "Motion")));
    el.append(UI.settingRow("Close celebration", "What happens when you close a month.", prefSeg("celebrate", [{ value: "full", label: "Full" }, { value: "quiet", label: "Quiet" }, { value: "off", label: "Off" }], "Close celebration")));
    el.append(UI.settingRow("Density", "Compact fits more rows on screen.", prefSeg("density", [{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }], "Density")));
    el.append(UI.settingRow("Start screen", "What Maslow Books opens on.", startScreenSelect()));
    main.append(el);
  }

  /* ================================================================== Data and audit log */
  function exportJson() {
    const c = co();
    const payload = { exportedAt: new Date().toISOString(), app: "Maslow Books prototype", business: c, data: D(), prefs: S.prefs(),
      ai: { ...S.providers(), providers: S.providers().providers.map(({ keyLast4, ...p }) => ({ ...p, keyLast4: keyLast4 ? "••••" : "" })) } };
    download(`${fileSlug(c.name)}-${U.today()}.json`, JSON.stringify(payload, null, 2), "application/json");
    saveApp("Exported everything as JSON");
    UI.toast("Exported everything as JSON");
  }
  function exportCsv(kind) {
    const c = co();
    let rows;
    if (kind === "transactions") rows = [["Date", "Account", "Payee", "Description", "Amount", "Category", "Method", "Reviewed", "Memo"],
      ...S.entries().filter((e) => e.accountId).sort((a, b) => a.date.localeCompare(b.date)).map((e) => { const cat = S.categoryOf(e); return [e.date, S.account(e.accountId)?.name, e.payee, e.desc, (e.amount / 100).toFixed(2), cat.split ? "Split" : cat.ledger?.name, e.method, e.reviewed ? "yes" : "no", e.memo]; })];
    else if (kind === "journal") rows = [["Date", "Entry", "Memo", "Ledger code", "Ledger", "Debit", "Credit"],
      ...S.entries().sort((a, b) => a.date.localeCompare(b.date)).flatMap((e) => e.lines.map((l) => { const L = S.ledger(l.ledgerId); return [e.date, e.number ? `JE-${e.number}` : e.id, e.memo || e.desc, L?.code, L?.name, l.amount > 0 ? (l.amount / 100).toFixed(2) : "", l.amount < 0 ? (-l.amount / 100).toFixed(2) : ""]; }))];
    else if (kind === "chart") rows = [["Code", "Name", "Type", "Tax category", "Archived"], ...S.ledgers().map((l) => [l.code, l.name, l.type, l.taxCategory, l.archived ? "yes" : "no"])];
    else rows = [["When", "Who", "What"], ...S.audit().map((a) => [a.at, a.who, a.what])];
    download(`${fileSlug(c.name)}-${kind}-${U.today()}.csv`, toCsv(rows), "text/csv");
    saveApp(`Exported ${kind} as CSV`);
    UI.toast(`Exported ${plural(rows.length - 1, "row")} as CSV`);
  }
  function renderData(view) {
    const main = layout(view, "settings-data", { title: "Data and audit log", sub: "Your books live on this Mac. Export them whenever you like, and see every change." });
    const ex = card("Export", "Take a full copy for your records or your accountant. Keys and tokens are never included; only their last 4 characters exist here.");
    ex.append(h("div.row.wrap", UI.btn("Export everything (JSON)", { kind: "primary", icon: "download", onClick: exportJson }),
      UI.btn("Transactions CSV", { icon: "download", onClick: () => exportCsv("transactions") }), UI.btn("Journal lines CSV", { icon: "download", onClick: () => exportCsv("journal") }),
      UI.btn("Chart of accounts CSV", { icon: "download", onClick: () => exportCsv("chart") }), UI.btn("Audit log CSV", { icon: "download", onClick: () => exportCsv("audit") })));
    main.append(ex);
    main.append(card("Where your books live", "Your books live on this Mac, in Maslow Books' data folder. Nothing is uploaded. Back it up with Time Machine like any other file; tokens and keys stay in the macOS Keychain."));

    const all = S.audit();
    const who = [...new Set(all.map((a) => a.who))];
    const q = st.audit.q.trim().toLowerCase();
    const rows = all.filter((a) => (st.audit.who === "all" || a.who === st.audit.who) && (!q || `${a.what} ${a.who}`.toLowerCase().includes(q)));
    const search = UI.input({ type: "search", value: st.audit.q, placeholder: "Search the log", "aria-label": "Search the audit log" });
    const whoSel = UI.select([{ value: "all", label: "Everyone" }, ...who.map((w) => ({ value: w, label: w }))], st.audit.who, { "aria-label": "Who" });
    const body = h("tbody");
    const draw = (list) => {
      body.innerHTML = "";
      if (!list.length) { body.append(h("tr", h("td", { colspan: 3 }, h("span.faint", q ? `Nothing matches “${st.audit.q}”.` : "No changes yet.")))); return; }
      list.slice(0, st.audit.limit).forEach((a) => body.append(h("tr", h("td.set-when", fmtDT(a.at.slice(0, 16))), h("td", a.who), h("td", a.what))));
    };
    draw(rows);
    let tm;
    search.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(() => { st.audit.q = search.value; const qq = search.value.trim().toLowerCase(); const r = all.filter((a) => (st.audit.who === "all" || a.who === st.audit.who) && (!qq || `${a.what} ${a.who}`.toLowerCase().includes(qq))); draw(r); count.textContent = `${plural(r.length, "change")}`; }, 120); });
    whoSel.addEventListener("change", () => { st.audit.who = whoSel.value; MB.app.refresh(); });
    const count = h("small.muted", plural(rows.length, "change"));
    const t = h("table.t.set-audit", h("thead", h("tr", h("th", "When"), h("th", "Who"), h("th", "What"))), body);
    const log = card("Audit log", "Every change to these books: who, what and when. It can't be edited.", h("div.row.wrap.set-filters", search, whoSel, count), h("div.table-wrap", t));
    if (rows.length > st.audit.limit) log.append(h("div.row", UI.btn(`Show ${Math.min(40, rows.length - st.audit.limit)} more`, { sm: true, kind: "ghost", onClick: () => { st.audit.limit += 40; MB.app.refresh(); } })));
    main.append(log);

    const reset = card("Reset the prototype", "Restores Fernhill Labs, the mirror and the demo to their starting data in this browser.");
    reset.classList.add("set-danger");
    headActions(reset, UI.btn("Reset prototype data…", { kind: "danger", icon: "undo", onClick: async () => {
      if (await ask({ title: "Reset the prototype?", message: "Every change you made in this browser is lost: businesses, entries, settings and the audit log.", confirmLabel: "Reset", danger: true })) { S.resetAll(); resetState(); MB.app.go("today"); UI.toast("Prototype data reset."); }
    } }));
    main.append(reset);
  }

  /* ================================================================== Ask Maslow */
  const SUGGESTED = ["How much did we spend on software this year?", "What's our runway?", "How much do customers owe us?", "What changed since last month?", "What were our biggest expenses last month?", "Which client paid fastest?"];
  function thread() { const id = co()?.id; return (st.ask.threads[id] ||= { el: null, turns: 0 }); }
  async function askQuestion(q, threadEl, inputEl) {
    q = q.trim();
    if (!q || st.ask.busy) return;
    st.ask.busy = true;
    const t = thread();
    t.turns++;
    const p = MB.ai.providerFor("ask");
    const turn = h("div.set-turn");
    turn.append(h("div.set-bubble-user", q));
    const ans = h("div.set-bubble-ai.data");
    ans.innerHTML = `<p class="row"><span class="ai-spark">${icon("ai")}</span> <span class="muted">Thinking with ${esc(p?.name || "AI")}…</span></p>`;
    turn.append(h("div.set-answer-row", h("span.ai-spark.set-ai-av", { html: icon("ai") }), ans));
    threadEl.querySelector(".set-thread-empty")?.remove();
    threadEl.append(turn);
    const clr = document.querySelector(".set-ask-clear"); if (clr) clr.hidden = false;
    turn.scrollIntoView({ block: "end", behavior: U.reduced() ? "auto" : "smooth" });
    if (inputEl) { inputEl.value = ""; inputEl.disabled = true; }
    let res;
    try { res = await MB.ai.ask(q); } catch (e) { res = { text: `That didn't work: ${e.message}`, followups: [] }; }
    st.ask.busy = false;
    if (inputEl) { inputEl.disabled = false; inputEl.focus(); }
    MB.app.renderAnswer(ans, { ...res, followups: [] });
    ans.prepend(h("small.faint.set-answer-by", `${p?.name || "AI"} · answers link to the entries behind them`));
    if (res.followups?.length) {
      const f = h("div.row.wrap.set-followups");
      res.followups.forEach((fq) => f.append(h("button.chip.ai", { type: "button", onclick: () => askQuestion(fq, threadEl, document.querySelector(".set-ask-input input")) }, fq)));
      ans.append(f);
    }
  }
  function renderAsk(view, params) {
    const p = MB.ai.providerFor("ask");
    const on = cfg().automation.ask;
    const main = layout(view, "ask", { title: "Ask Maslow", sub: p && on ? `Plain-English questions about ${co().name}'s books.` : "Plain-English questions about your books." });
    if (!on || !p) {
      main.append(h("section.card.glass", UI.empty({ title: !on ? "Ask your books is turned off" : "Turn on an AI provider to ask questions",
        text: !on ? "You turned it off in Settings → AI providers → Automation." : "Your data stays on this Mac until you pick a provider and turn it on. Then questions about spending, cash and invoices get answers with their sources.",
        action: UI.btn("Open AI providers", { kind: "primary", icon: "ai", onClick: () => MB.app.go("settings-ai") }) })));
      main.append(mcpCard());
      return;
    }
    const head = h("div.set-ask-head.glass", h("span.ai-spark", { html: icon("ai") }), h("div.grow", h("b", `Using ${p.name}`), h("small.muted", `${p.model ? `${p.model} · ` : ""}Questions and the figures needed to answer them are sent to ${p.sendsTo}. Answers always link to the entries behind them.`)),
      UI.btn("Change", { sm: true, kind: "ghost", onClick: () => MB.app.go("settings-ai") }));
    const t = thread();
    if (!t.el) {
      t.el = h("div.set-thread", { "aria-live": "polite" });
      t.el.append(h("div.set-thread-empty", h("p.muted", "Try one of these, or ask your own.")));
    }
    const chips = h("div.row.wrap.set-suggest");
    const input = h("input.input", { placeholder: "Ask about spending, income, cash, runway or invoices", "aria-label": "Ask a question", autocomplete: "off" });
    SUGGESTED.forEach((q) => chips.append(h("button.chip.ai", { type: "button", onclick: () => askQuestion(q, t.el, input) }, q)));
    const send = UI.btn("Ask", { kind: "primary", icon: "send", onClick: () => askQuestion(input.value, t.el, input) });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); askQuestion(input.value, t.el, input); } });
    const box = h("div.set-ask-input.glass", input, send);
    const clear = UI.btn("Clear conversation", { sm: true, kind: "ghost", icon: "x", onClick: () => { t.el = null; t.turns = 0; MB.app.refresh(); } });
    clear.classList.add("set-ask-clear"); clear.hidden = !t.turns;
    main.append(head, h("section.card.data.set-chat", t.el, chips, box, h("div.row.wrap.set-ask-hint", h("small.faint.grow", "Enter to send. The conversation is kept until you reload."), clear)), mcpCard());
    setTimeout(() => input.focus(), 60);
    if (params.q) { const q = params.q; delete params.q; askQuestion(q, t.el, input); }
  }
  function mcpCard() {
    const tools = [["getBooksLedgers", "List your categories (ledgers)"], ["getBooksProfitAndLoss", "Profit and loss for a period"], ["getBooksTransactions", "Find transactions with a typed filter"], ["categorizeBooksTransactions", "Categorize transactions (preview → confirm)"], ["createBooksCategorizationRule", "Create a rule (preview → confirm)"]];
    const el = card("Connect Claude to your books", "A Maslow Books MCP server would let Claude Desktop or Claude Code read your books with the same tool names Mercury Books used, so your existing prompts keep working.");
    el.querySelector(".set-card-title h2").append(" ", h("span.set-plan", "Planned"));
    const list = h("div.set-tools");
    tools.forEach(([n, d]) => list.append(h("div.set-tool", h("code", n), h("small.muted", d))));
    el.append(list, h("ul.set-notes", h("li", h("b", "Writes default to preview → confirm. "), "Claude shows what would change and nothing changes until you say yes."), h("li", "Runs on this Mac. Closed periods and the review step still apply.")));
    return el;
  }

  /* ================================================================== Registration */
  register("settings-business", { title: "Business settings", render: (view) => renderBusiness(view) });
  register("settings-mercury", { title: "Mercury connection", render: (view, params) => renderMercury(view, params) });
  register("settings-ai", { title: "AI providers", render: (view) => renderAI(view) });
  register("settings-books", { title: "Books settings", render: (view) => renderBooks(view) });
  register("settings-team", { title: "Team and accountant access", render: (view) => renderTeam(view) });
  register("settings-tags", { title: "Tags", render: (view) => renderTags(view) });
  register("settings-notifications", { title: "Notification settings", render: (view) => renderNotifications(view) });
  register("settings-appearance", { title: "Appearance", render: (view) => renderAppearance(view) });
  register("settings-data", { title: "Data and audit log", render: (view) => renderData(view) });
  MB.screen("ask", { title: "Ask Maslow", icon: "ai", nav: "ask", render: (view, params) => renderAsk(view, params), onChange: () => true });
  U.on("route", applyPrefs);
  U.on("prefs", applyPrefs);
})();
