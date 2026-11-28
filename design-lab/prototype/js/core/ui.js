/* Maslow Books prototype — shared UI components (MB.ui). */
(() => {
  "use strict";
  const MB = window.MB;
  const { $, $$, h, esc, icon, reduced, money, clamp } = MB.util;

  /* ---------------------------------------------------------------- Toast */
  /** toast("Saved", { undo: fn, ttl: 8000, kind: "err" }) */
  function toast(text, opts = {}) {
    const { undo, ttl = undo ? 8000 : 4000, kind = "", action } = opts;
    const host = $("#toasts");
    const t = h(`div.toast.glass${kind ? `.${kind}` : ""}`, { style: { "--ttl": `${ttl}ms` } });
    t.innerHTML = `<svg class="timer" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7"/></svg><span>${esc(text)}</span>`;
    const close = () => { if (!t.isConnected) return; t.classList.add("out"); setTimeout(() => t.remove(), 300); };
    if (action) t.append(h("button.btn", { type: "button", onclick: () => { action.run(); close(); } }, action.label));
    if (undo) {
      const b = h("button.btn", { type: "button", onclick: () => { undo(); close(); } });
      b.innerHTML = "Undo <kbd>Z</kbd>";
      t.append(b);
      t.dataset.undo = "1";
      t._undo = () => { undo(); close(); };
    }
    host.append(t);
    while (host.children.length > 2) host.firstElementChild.remove();
    setTimeout(close, ttl);
    return { close };
  }
  /** Z (outside inputs) triggers the newest undo toast. */
  document.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() !== "z" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest("input, textarea, select, [contenteditable]")) return;
    const last = $$("#toasts .toast[data-undo]").pop();
    if (last?._undo) { e.preventDefault(); last._undo(); }
  });

  /* ------------------------------------------------------ Overlay stack */
  const stack = [];
  function pushOverlay(o) { stack.push(o); }
  function closeTop() { const o = stack.at(-1); if (o) o.close(); return !!o; }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && stack.length) { e.preventDefault(); closeTop(); }
  });

  function trapFocus(root) {
    const first = root.querySelector("[autofocus]") || root.querySelector(".sheet-body input, .sheet-body select, .sheet-body textarea, .dialog-body input, .dialog-body select, .dialog-body textarea") || root.querySelector("input, select, textarea, button:not([disabled])");
    setTimeout(() => first?.focus(), 30);
  }

  /** Append a Node, an HTML string, or an array of either. */
  function appendAny(target, v) {
    if (v == null || v === false) return;
    if (Array.isArray(v)) { v.forEach((x) => appendAny(target, x)); return; }
    if (typeof v === "string") target.insertAdjacentHTML("beforeend", v); else target.append(v);
  }

  /** Side sheet. body/foot: Node | string(html) | (sheetApi)=>Node */
  function sheet({ title, sub = "", body, foot, wide = false, onClose, head, beforeClose } = {}) {
    const prev = document.activeElement;
    const scrim = h("div.scrim");
    const el = h(`aside.sheet.data${wide ? ".wide" : ""}`, { role: "dialog", "aria-modal": "true", "aria-label": title });
    const api = { el, close, setBody, setFoot, setTitle };
    const headEl = h("div.sheet-head");
    const titleBox = h("div", { style: { flex: 1, minWidth: 0 } }, h("h2", title), sub ? h("p", { html: sub }) : null);
    headEl.append(titleBox);
    if (head) headEl.append(typeof head === "function" ? head(api) : head);
    const x = h("button.btn.ghost.icon", { type: "button", "aria-label": "Close", onclick: () => close() });
    x.innerHTML = icon("x");
    headEl.append(x);
    const bodyEl = h("div.sheet-body");
    const footEl = h("div.sheet-foot");
    el.append(headEl, bodyEl, footEl);
    function fill(target, c) { target.innerHTML = ""; const v = typeof c === "function" ? c(api) : c; appendAny(target, v); }
    function setBody(c) { fill(bodyEl, c); }
    function setFoot(c) { fill(footEl, c); footEl.hidden = !footEl.childNodes.length; }
    function setTitle(t, s) { titleBox.firstChild.textContent = t; if (s != null) { const p = titleBox.querySelector("p") || titleBox.appendChild(h("p")); p.innerHTML = s; } }
    let closed = false;
    /** close() runs beforeClose (return false to cancel); close({force:true}) skips it. */
    function close(opts) {
      if (closed) return;
      if (!opts?.force && beforeClose && beforeClose(api) === false) return;
      closed = true;
      stack.splice(stack.indexOf(api), 1);
      el.classList.add("out"); scrim.classList.add("out");
      setTimeout(() => { el.remove(); scrim.remove(); }, reduced() ? 0 : 280);
      onClose?.();
      prev?.focus?.();
    }
    scrim.addEventListener("click", close);
    setBody(body); setFoot(foot);
    document.body.append(scrim, el);
    pushOverlay(api);
    trapFocus(el);
    return api;
  }

  /** Centered dialog. Returns api; use foot buttons to resolve. */
  function dialog({ title, body, foot, wide = false, onClose, tone } = {}) {
    const prev = document.activeElement;
    const scrim = h("div.scrim");
    const el = h(`div.dialog.data${wide ? ".wide" : ""}`, { role: "dialog", "aria-modal": "true", "aria-label": title });
    const b = h("div.dialog-body");
    if (title) b.append(h("h2", title));
    const content = h("div.stack");
    b.append(content);
    const f = h("div.dialog-foot");
    el.append(b, f);
    const api = { el, close, body: content, foot: f };
    const fill = (t, c) => appendAny(t, typeof c === "function" ? c(api) : c);
    fill(content, body); fill(f, foot);
    let closed = false;
    function close(result) {
      if (closed) return; closed = true;
      stack.splice(stack.indexOf(api), 1);
      el.classList.add("out"); scrim.classList.add("out");
      setTimeout(() => { el.remove(); scrim.remove(); }, reduced() ? 0 : 200);
      onClose?.(result);
      prev?.focus?.();
    }
    scrim.addEventListener("click", () => close());
    document.body.append(scrim, el);
    pushOverlay(api);
    trapFocus(el);
    return api;
  }

  /** Promise-based confirm built from dialog (window.confirm is blocked in artifacts). */
  function confirm({ title, message, confirmLabel = "Confirm", danger = false, requireText, reasonLabel } = {}) {
    return new Promise((resolve) => {
      let input, d;
      const ok = h(`button.btn.${danger ? "danger" : "primary"}`, { type: "button", disabled: !!(reasonLabel || requireText), onclick: () => d.close(input ? { value: input.value.trim() } : true) }, confirmLabel);
      d = dialog({
        title,
        body: (api) => {
          const wrap = h("div.stack");
          if (message) wrap.append(h("p.muted", { html: message }));
          if (reasonLabel || requireText) {
            input = h("input.input", { placeholder: requireText ? `Type ${requireText}` : "", "aria-label": reasonLabel || "Confirm" });
            wrap.append(h("div.field", h("label", reasonLabel || `Type “${requireText}” to confirm`), input));
            input.addEventListener("input", () => { ok.disabled = requireText ? input.value.trim() !== requireText : !input.value.trim(); });
          }
          return wrap;
        },
        foot: () => [h("button.btn.ghost", { type: "button", onclick: () => d.close(false) }, "Cancel"), ok],
        onClose: (r) => resolve(r || false),
      });
    });
  }

  /* ------------------------------------------------------------- Popover */
  function popover(anchor, content, { align = "start", width, onClose } = {}) {
    const el = h("div.popover.glass.menu", { role: "menu" });
    if (width) el.style.width = `${width}px`;
    const api = { el, close };
    if (typeof content === "function") content = content(api);
    appendAny(el, content);
    document.body.append(el);
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth, hgt = el.offsetHeight;
    let left = align === "end" ? r.right - w : r.left;
    left = clamp(left, 8, innerWidth - w - 8);
    let top = r.bottom + 6;
    if (top + hgt > innerHeight - 8) top = Math.max(8, r.top - hgt - 6);
    el.style.left = `${left}px`; el.style.top = `${top}px`;
    let closed = false;
    function close() {
      if (closed) return; closed = true;
      stack.splice(stack.indexOf(api), 1);
      el.remove(); document.removeEventListener("pointerdown", outside, true);
      onClose?.();
    }
    function outside(e) { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); }
    setTimeout(() => document.addEventListener("pointerdown", outside, true));
    pushOverlay(api);
    return api;
  }

  /** menu(anchor, [{label, icon, kbd, onClick, danger, divider, header}]) */
  function menu(anchor, items, opts) {
    return popover(anchor, (api) => {
      const frag = document.createDocumentFragment();
      for (const it of items) {
        if (!it) continue;
        if (it.divider) { frag.append(h("hr")); continue; }
        if (it.header) { frag.append(h("div.menu-label", it.header)); continue; }
        const b = h("button", { type: "button", role: "menuitem", disabled: it.disabled, style: it.danger ? { color: "var(--err)" } : null, onclick: () => { api.close(); it.onClick?.(); } });
        b.innerHTML = `${it.icon ? icon(it.icon) : ""}<span>${esc(it.label)}</span>${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : it.hint ? `<small class="faint">${esc(it.hint)}</small>` : ""}`;
        frag.append(b);
      }
      return frag;
    }, opts);
  }

  /** Searchable picker. items: [{id, label, group, hint, color}] -> onPick(item) */
  function picker(anchor, items, { onPick, placeholder = "Search", width = 320, footer } = {}) {
    let hl = 0, shown = items;
    const p = popover(anchor, (api) => {
      const wrap = h("div");
      const input = h("input.input.picker-search", { placeholder, "aria-label": placeholder });
      const list = h("div", { role: "listbox" });
      wrap.append(input, list);
      if (footer) wrap.append(h("hr"), footer(api));
      const render = () => {
        const q = input.value.trim().toLowerCase();
        shown = items.filter((i) => !q || `${i.label} ${i.group || ""} ${i.hint || ""}`.toLowerCase().includes(q));
        hl = clamp(hl, 0, Math.max(0, shown.length - 1));
        list.innerHTML = "";
        let g = null;
        shown.slice(0, 80).forEach((it, i) => {
          if (it.group && it.group !== g) { g = it.group; list.append(h("div.menu-label", g)); }
          const b = h(`button${i === hl ? ".is-hl" : ""}`, { type: "button", role: "option", "aria-selected": i === hl, onclick: () => { api.close(); onPick?.(it); } });
          b.innerHTML = `${it.color ? `<span class="chip" style="border:0;background:none;padding:0"><span class="dot" style="--c:${it.color}"></span></span>` : ""}<span>${esc(it.label)}</span>${it.hint ? `<small class="faint">${esc(it.hint)}</small>` : ""}`;
          list.append(b);
        });
        if (!shown.length) list.append(h("div.menu-label", "No matches"));
      };
      input.addEventListener("input", () => { hl = 0; render(); });
      input.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); hl = (hl + 1) % Math.max(1, shown.length); render(); }
        if (e.key === "ArrowUp") { e.preventDefault(); hl = (hl - 1 + shown.length) % Math.max(1, shown.length); render(); }
        if (e.key === "Enter" && shown[hl]) { e.preventDefault(); api.close(); onPick?.(shown[hl]); }
      });
      render();
      setTimeout(() => input.focus(), 20);
      return wrap;
    }, { width });
    return p;
  }

  /** Category (ledger) picker bound to the store. */
  function ledgerPicker(anchor, { onPick, types, suggested } = {}) {
    const S = MB.store;
    const TYPE_LABEL = { income: "Income", expense: "Expenses", asset: "Assets", liability: "Liabilities", equity: "Equity" };
    let items = S.ledgers().filter((l) => !l.archived && (!types || types.includes(l.type)))
      .map((l) => ({ id: l.id, label: l.name, group: TYPE_LABEL[l.type], hint: l.code, color: MB.store.ledgerColor(l) }));
    if (suggested?.length) items = [...suggested.map((s) => ({ ...items.find((i) => i.id === s), group: "Suggested" })).filter((i) => i.id), ...items];
    return picker(anchor, items, { onPick, placeholder: "Find a category", width: 340 });
  }

  /* ----------------------------------------------------- Segmented, tabs */
  /** seg([labels], active, onPick) -> element */
  function seg(labels, active, onPick, { ariaLabel = "Options" } = {}) {
    const el = h("div.seg", { role: "group", "aria-label": ariaLabel });
    const thumb = h("span.thumb", { "aria-hidden": "true" });
    el.append(thumb);
    const place = () => { const on = $('button[aria-pressed="true"]', el); if (!on) return; thumb.style.width = `${on.offsetWidth}px`; thumb.style.transform = `translateX(${on.offsetLeft}px)`; };
    labels.forEach((l) => {
      const val = typeof l === "object" ? l.value : l, lab = typeof l === "object" ? l.label : l;
      el.append(h("button", { type: "button", "aria-pressed": String(val === active), "data-value": val, onclick: (e) => {
        $$("button", el).forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
        place(); onPick?.(val);
      } }, lab));
    });
    requestAnimationFrame(() => requestAnimationFrame(place));
    new ResizeObserver(place).observe(el);
    return el;
  }

  /** tabs([{id,label,badge}], active, onPick) */
  function tabs(list, active, onPick) {
    const el = h("div.tabs", { role: "tablist" });
    const ink = h("span.ink", { "aria-hidden": "true" });
    const place = () => { const on = $('[aria-selected="true"]', el); if (!on) return; ink.style.width = `${on.offsetWidth}px`; ink.style.transform = `translateX(${on.offsetLeft}px)`; };
    list.forEach((t) => {
      const b = h("button", { type: "button", role: "tab", "aria-selected": String(t.id === active), "data-id": t.id, onclick: () => {
        $$("button", el).forEach((x) => x.setAttribute("aria-selected", String(x === b)));
        place(); onPick?.(t.id);
      } }, t.label, t.badge != null && t.badge !== "" ? h("span.badge", { style: { marginLeft: "2px" } }, t.badge) : null);
      el.append(b);
    });
    el.append(ink);
    requestAnimationFrame(() => requestAnimationFrame(place));
    new ResizeObserver(place).observe(el);
    return el;
  }

  /* --------------------------------------------------- Number animation */
  function odometer(el, c) {
    const [whole, dec] = money(c).split(".");
    el.innerHTML = "";
    const digits = [];
    for (const ch of whole) {
      if (/\d/.test(ch)) {
        const col = h("span.col", { "aria-hidden": "true" });
        col.innerHTML = Array.from({ length: 10 }, (_, i) => `<span>${i}</span>`).join("");
        el.append(h("span.odo", { "aria-hidden": "true" }, col));
        digits.push([col, Number(ch)]);
      } else el.append(h("span", { "aria-hidden": "true" }, ch));
    }
    if (dec) el.append(h("span.cents", { "aria-hidden": "true" }, `.${dec}`));
    el.append(h("span.sr-only", money(c)));
    requestAnimationFrame(() => digits.forEach(([col, d], i) => {
      col.style.transitionDelay = reduced() ? "0ms" : `${100 + i * 50}ms`;
      col.style.transform = `translateY(-${d}em)`;
    }));
  }

  /** countUp(el, cents, {dp}) — eased count used for celebratory totals. */
  function countUp(el, c, { dp = 0, delay = 0, dur = 1000 } = {}) {
    if (reduced()) { el.textContent = money(c, { dp }); return; }
    const t0 = performance.now() + delay;
    const tick = (now) => {
      const p = clamp((now - t0) / dur, 0, 1), e = 1 - (1 - p) ** 4;
      el.textContent = money(Math.round(c * e), { dp });
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /* ------------------------------------------------------------- Charts */
  function smoothPath(pts) {
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${p1[1] + (p2[1] - p0[1]) / 6} ${p2[0] - (p3[0] - p1[0]) / 6},${p2[1] - (p3[1] - p1[1]) / 6} ${p2[0]},${p2[1]}`;
    }
    return d;
  }

  /** Sparkline with draw-in. values: numbers. Returns <svg>. */
  function spark(values, { w = 600, h: H = 140, color = "var(--m-teal)", color2 = "var(--m-purple)", fill = true, id = `sp${Math.random().toString(36).slice(2, 7)}` } = {}) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${w} ${H}`); svg.setAttribute("preserveAspectRatio", "none"); svg.classList.add("spark"); svg.setAttribute("aria-hidden", "true");
    if (values.length < 2) return svg;
    const min = Math.min(...values), max = Math.max(...values), pad = 12, span = max - min || 1;
    const pts = values.map((v, i) => [(i / (values.length - 1)) * (w - 8), H - pad - ((v - min) / span) * (H - pad * 2)]);
    const d = smoothPath(pts);
    const [hx, hy] = pts.at(-1);
    svg.innerHTML = `<defs><linearGradient id="${id}s" x1="0" x2="1"><stop offset="0" stop-color="${color2}"/><stop offset="1" stop-color="${color}"/></linearGradient>
      <linearGradient id="${id}f" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".28"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
      ${fill ? `<path class="fill" d="${d} L${hx},${H} L0,${H} Z" fill="url(#${id}f)"/>` : ""}
      <path class="line draw" d="${d}" stroke="url(#${id}s)"/>
      <g class="head"><circle class="head-ring" cx="${hx}" cy="${hy}" r="4.5" fill="${color}"/><circle cx="${hx}" cy="${hy}" r="4.5" fill="${color}"/></g>`;
    requestAnimationFrame(() => { const l = svg.querySelector(".line"); if (l) l.style.setProperty("--len", l.getTotalLength()); });
    return svg;
  }

  /**
   * Grouped bar chart with optional line. data: [{label, values:[cents...]}]; series: [{label,color}];
   * line: [cents...] (e.g. profit). onPick(index). Returns element.
   */
  function barChart({ data, series, line, height = 260, onPick, format = (v) => money(v, { dp: 0 }) }) {
    const host = h("div.chart");
    const W = 640, base = height - 30, top = 16;
    const all = data.flatMap((d) => d.values).concat(line || []);
    const max = Math.max(1, ...all.map((v) => Math.abs(v)));
    const niceMax = (() => { const p = 10 ** Math.floor(Math.log10(max)); return Math.ceil(max / p) * p; })();
    const minV = Math.min(0, ...(line || []), ...data.flatMap((d) => d.values));
    const y = (v) => base - ((v - minV) / (niceMax - minV)) * (base - top);
    const gw = W / data.length, bw = Math.min(22, (gw - 16) / series.length);
    let svg = `<svg viewBox="0 0 ${W} ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(series.map((s) => s.label).join(", "))} by period">`;
    [0, niceMax / 2, niceMax].forEach((v) => { svg += `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/>`; });
    data.forEach((d, k) => {
      const x0 = gw * k + gw / 2 - (bw * series.length + 4 * (series.length - 1)) / 2;
      svg += `<g data-k="${k}">`;
      d.values.forEach((v, s) => {
        const yy = y(Math.max(0, v)), hh = Math.abs(y(v) - y(0));
        svg += `<rect class="bar" x="${x0 + s * (bw + 4)}" y="${v >= 0 ? yy : y(0)}" width="${bw}" height="${Math.max(1, hh)}" rx="5" fill="${series[s].color}" style="animation-delay:${k * 50 + s * 25}ms"/>`;
      });
      svg += `<rect x="${gw * k}" y="0" width="${gw}" height="${base}" fill="transparent"/><text x="${gw * k + gw / 2}" y="${base + 18}" text-anchor="middle">${esc(d.label)}</text></g>`;
    });
    if (line) svg += `<path d="${line.map((v, k) => `${k ? "L" : "M"}${gw * k + gw / 2},${y(v)}`).join(" ")}" fill="none" stroke="var(--text)" stroke-width="2" stroke-dasharray="4 5"/>`;
    // Axis labels last so they sit above the bars.
    [niceMax / 2, niceMax].forEach((v) => { svg += `<text x="2" y="${y(v) - 5}" style="paint-order:stroke;stroke:var(--surface);stroke-width:3px">${format(v)}</text>`; });
    svg += "</svg>";
    host.innerHTML = svg;
    const tip = h("div.chart-tip.glass", { style: { opacity: 0 } });
    host.append(tip);
    host.addEventListener("pointermove", (e) => {
      const g = e.target.closest("g[data-k]");
      $$(".bar", host).forEach((b) => b.classList.toggle("is-hover", !!g && b.parentNode === g));
      host.classList.toggle("has-hover", !!g);
      if (!g) { tip.style.opacity = 0; return; }
      const k = Number(g.dataset.k), d = data[k], r = host.getBoundingClientRect(), br = g.getBoundingClientRect();
      tip.style.left = `${br.left - r.left + br.width / 2}px`;
      tip.style.top = `${(y(Math.max(...d.values, 0)) / height) * r.height}px`;
      tip.style.opacity = 1;
      tip.innerHTML = `<b>${esc(d.label)}</b>${d.values.map((v, s) => `<div><span class="muted">${esc(series[s].label)}</span><span class="num">${format(v)}</span></div>`).join("")}${line ? `<div><span class="muted">Net</span><span class="num ${line[k] >= 0 ? "pos" : "neg"}">${format(line[k])}</span></div>` : ""}`;
    });
    host.addEventListener("pointerleave", () => { tip.style.opacity = 0; host.classList.remove("has-hover"); });
    if (onPick) host.addEventListener("click", (e) => { const g = e.target.closest("g[data-k]"); if (g) onPick(Number(g.dataset.k)); });
    const legend = h("div.legend");
    legend.innerHTML = series.map((s) => `<span><i style="--c:${s.color}"></i>${esc(s.label)}</span>`).join("") + (line ? '<span><i style="--c:var(--text)"></i>Net</span>' : "");
    return h("div", host, legend);
  }

  function miniBars(values, color = "var(--m-teal)") {
    const max = Math.max(1, ...values.map(Math.abs));
    const el = h("div.mini-bars", { style: { "--c": color }, "aria-hidden": "true" });
    el.innerHTML = values.map((v, i) => `<i style="--i:${i};height:${(Math.abs(v) / max) * 100}%"></i>`).join("");
    return el;
  }

  /** Donut. parts: [{label, value, color}] */
  function donut(parts, { size = 140, stroke = 18 } = {}) {
    const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0) || 1;
    const r = (size - stroke) / 2, C = 2 * Math.PI * r;
    let off = 0;
    const segs = parts.map((p) => { const len = (Math.max(0, p.value) / total) * C; const s = `<circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${p.color}" stroke-width="${stroke}" stroke-dasharray="${len} ${C - len}" stroke-dashoffset="${-off}" />`; off += len; return s; }).join("");
    const el = h("div", { style: { width: `${size}px`, height: `${size}px`, flex: "none" } });
    el.innerHTML = `<svg viewBox="0 0 ${size} ${size}" style="transform:rotate(-90deg)" aria-hidden="true"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--glass-edge)" stroke-width="${stroke}"/>${segs}</svg>`;
    return el;
  }

  /* -------------------------------------------------------- Hold button */
  function holdButton(label, { ms = 1400, onDone, disabled = false } = {}) {
    const btn = h("button.hold", { type: "button", disabled, style: { "--hold-ms": `${reduced() ? 500 : ms}ms` } });
    btn.innerHTML = `<span class="fill"></span><span>${esc(label)}</span>`;
    let timer;
    const start = (e) => {
      if (btn.disabled) return;
      if (e.type === "keydown" && (e.repeat || (e.key !== " " && e.key !== "Enter"))) return;
      e.preventDefault(); btn.classList.add("is-holding");
      timer = setTimeout(() => { btn.classList.remove("is-holding"); onDone?.(); }, reduced() ? 500 : ms);
    };
    const cancel = () => { clearTimeout(timer); btn.classList.remove("is-holding"); };
    btn.addEventListener("pointerdown", start);
    btn.addEventListener("keydown", start);
    ["pointerup", "pointerleave", "keyup", "blur"].forEach((ev) => btn.addEventListener(ev, cancel));
    btn.setLabel = (t) => { btn.lastElementChild.textContent = t; };
    return btn;
  }

  /* ------------------------------------------------------------ Bits */
  function empty({ title, text, action, orb = true }) {
    const el = h("div.empty");
    if (orb) el.append(h("div.orb", { "aria-hidden": "true" }));
    el.append(h("h3", title));
    if (text) el.append(h("p", text));
    if (action) el.append(action);
    return el;
  }
  function callout(kind, title, text, iconName) {
    const el = h(`div.callout.${kind || "info"}`);
    el.innerHTML = `${icon(iconName || (kind === "ai" ? "ai" : kind === "warn" ? "alert" : kind === "ok" ? "check" : "info"))}<div><b>${esc(title)}</b>${text ? `<span class="muted">${text}</span>` : ""}</div>`;
    return el;
  }
  /** field("Label", inputEl, {hint, error}) */
  function field(label, control, { hint, error, span2 } = {}) {
    const id = control.id || (control.id = `f_${Math.random().toString(36).slice(2, 8)}`);
    return h(`div.field${span2 ? ".span-2" : ""}`, h("label", { for: id }, label), control, hint ? h("span.hint", hint) : null, error ? h("span.error", error) : null);
  }
  const input = (attrs = {}) => h("input.input", { type: "text", ...attrs });
  function select(options, value, attrs = {}) {
    const s = h("select.select", attrs);
    options.forEach((o) => { const v = typeof o === "object" ? o.value : o; const l = typeof o === "object" ? o.label : o; s.append(h("option", { value: v, selected: v === value }, l)); });
    return s;
  }
  function toggle(checked, onChange, label) {
    const t = h("input.toggle", { type: "checkbox", role: "switch", "aria-label": label || "Toggle" });
    t.checked = !!checked;
    t.addEventListener("change", () => onChange?.(t.checked));
    return t;
  }
  function settingRow(title, sub, control) {
    return h("div.setting-row", h("div", h("b", title), sub ? h("small", { html: sub }) : null), control);
  }
  function chip(text, { color, kind, title } = {}) {
    const el = h(`span.chip${kind ? `.${kind}` : ""}`, { title });
    el.innerHTML = `${color ? `<span class="dot" style="--c:${color}"></span>` : ""}${esc(text)}`;
    return el;
  }
  function btn(label, { kind = "", icon: ic, kbd, onClick, sm, disabled, title, type = "button" } = {}) {
    const b = h(`button.btn${kind ? `.${kind}` : ""}${sm ? ".sm" : ""}`, { type, disabled, title, onclick: onClick });
    b.innerHTML = `${ic ? icon(ic) : ""}${label ? `<span>${esc(label)}</span>` : ""}${kbd ? `<kbd>${esc(kbd)}</kbd>` : ""}`;
    if (!label) { b.classList.add("icon"); b.setAttribute("aria-label", title || ic); }
    return b;
  }
  function monoAvatar(name, seed) {
    const palettes = [["#73c1ae", "#469dbb"], ["#ee7bb3", "#a070a6"], ["#eba93d", "#e19379"], ["#a070a6", "#401877"], ["#469dbb", "#73c1ae"], ["#e19379", "#ee7bb3"]];
    let n = 0; for (const c of String(seed ?? name)) n = (n * 31 + c.charCodeAt(0)) >>> 0;
    const [a, b] = palettes[n % palettes.length];
    return h("span.mono-av", { style: { "--a": a, "--b": b }, "aria-hidden": "true" }, (name || "?").trim()[0].toUpperCase());
  }

  MB.ui = { toast, sheet, dialog, confirm, popover, menu, picker, ledgerPicker, seg, tabs, odometer, countUp, spark, barChart, miniBars, donut,
    holdButton, empty, callout, field, input, select, toggle, settingRow, chip, btn, monoAvatar, closeTop, overlayOpen: () => stack.length > 0 };
})();
