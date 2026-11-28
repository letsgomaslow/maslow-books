/* Books — Aurora Glass concept. Plain JS, no dependencies. All data is fictional. */
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const money = (n, d = 2) =>
    `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;

  /** Run a DOM update inside a View Transition when the browser supports it. */
  function transition(update) {
    if (!document.startViewTransition || reduced()) return update();
    return document.startViewTransition(update);
  }

  /* ---------------------------------------------------------------- Nav */
  const nav = $("#nav");
  const indicator = $(".nav-indicator", nav);
  let current = "today";

  function placeIndicator() {
    const active = $('button[aria-current="page"]', nav);
    if (active) indicator.style.transform = `translateY(${active.offsetTop}px)`;
  }

  function go(screen) {
    if (screen === current) return;
    transition(() => {
      $$(".screen").forEach((s) => s.classList.toggle("is-active", s.id === `screen-${screen}`));
      $$("button[data-screen]", nav).forEach((b) =>
        b.dataset.screen === screen ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"),
      );
      current = screen;
      placeIndicator();
      $("#stage").scrollTop = 0;
      onEnter[screen]?.();
    });
  }
  nav.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-screen]");
    if (b) go(b.dataset.screen);
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (b) go(b.dataset.go);
  });

  /* ---------------------------------------------------------- Segmented */
  function seg(el, onPick) {
    const thumb = $(".thumb", el);
    const place = () => {
      const on = $('button[aria-pressed="true"]', el);
      thumb.style.width = `${on.offsetWidth}px`;
      thumb.style.transform = `translateX(${on.offsetLeft - 3}px)`;
      thumb.style.left = "3px";
    };
    el.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      $$("button", el).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      place();
      onPick?.(b.textContent.trim());
    });
    requestAnimationFrame(place);
    return place;
  }

  /* ----------------------------------------------------------- Odometer */
  function odometer(el, value) {
    const [whole, cents] = money(value).split(".");
    el.innerHTML = "";
    const digits = [];
    for (const ch of whole) {
      if (/\d/.test(ch)) {
        const wrap = document.createElement("span");
        wrap.className = "odo";
        const col = document.createElement("span");
        col.className = "col";
        col.innerHTML = Array.from({ length: 10 }, (_, i) => `<span>${i}</span>`).join("");
        wrap.append(col);
        el.append(wrap);
        digits.push([col, Number(ch)]);
      } else {
        const s = document.createElement("span");
        s.className = "sym";
        s.textContent = ch;
        el.append(s);
      }
    }
    const c = document.createElement("span");
    c.className = "cents";
    c.textContent = `.${cents}`;
    el.append(c);
    // The rolling columns are decoration; screen readers get the plain value.
    [...el.children].forEach((child) => child.setAttribute("aria-hidden", "true"));
    const sr = document.createElement("span");
    sr.className = "sr-only";
    sr.textContent = money(value);
    el.append(sr);
    // Each column lands a little later than the one before: reads as "counting up".
    requestAnimationFrame(() =>
      digits.forEach(([col, d], i) => {
        col.style.transitionDelay = reduced() ? "0ms" : `${120 + i * 55}ms`;
        col.style.transform = `translateY(-${d}em)`;
      }),
    );
  }

  /* ---------------------------------------------------------- Sparkline */
  const SERIES = {
    "30D": [171, 169, 172, 170, 174, 173, 176, 175, 178, 177, 180, 179, 182, 181, 185],
    "90D": [148, 152, 150, 157, 155, 160, 158, 165, 162, 168, 166, 171, 169, 176, 174, 179, 178, 185],
    "1Y": [96, 104, 101, 112, 118, 115, 126, 131, 129, 140, 148, 146, 158, 163, 171, 185],
  };
  function spark(range) {
    const svg = $("#spark");
    const pts = SERIES[range];
    const W = 600, H = 150, pad = 16;
    const min = Math.min(...pts) - 4, max = Math.max(...pts) + 2;
    const xy = pts.map((v, i) => [(i / (pts.length - 1)) * W, H - pad - ((v - min) / (max - min)) * (H - pad * 2)]);
    // Smooth with a simple cardinal spline.
    let d = `M${xy[0][0]},${xy[0][1]}`;
    for (let i = 0; i < xy.length - 1; i++) {
      const [x0, y0] = xy[i - 1] || xy[i], [x1, y1] = xy[i], [x2, y2] = xy[i + 1], [x3, y3] = xy[i + 2] || xy[i + 1];
      d += ` C${x1 + (x2 - x0) / 6},${y1 + (y2 - y0) / 6} ${x2 - (x3 - x1) / 6},${y2 - (y3 - y1) / 6} ${x2},${y2}`;
    }
    const [hx, hy] = xy.at(-1);
    svg.innerHTML = `
      <path class="fill" d="${d} L${W},${H} L0,${H} Z" fill="url(#sparkFill)"/>
      <path class="line draw" d="${d}" stroke="url(#sparkStroke)"/>
      <g class="head"><circle class="head-ring" cx="${hx - 6}" cy="${hy}" r="5" fill="var(--teal)"/><circle cx="${hx - 6}" cy="${hy}" r="5" fill="var(--teal)"/></g>`;
    const line = $(".line", svg);
    line.style.setProperty("--len", line.getTotalLength());
  }

  function bars() {
    $$("[data-bars]").forEach((el) => {
      const v = el.dataset.bars.split(",").map(Number);
      const max = Math.max(...v);
      el.innerHTML = v.map((n, i) => `<i style="--i:${i};height:${(n / max) * 100}%"></i>`).join("");
    });
  }

  /* -------------------------------------------------------------- Toast */
  function toast(text, undo) {
    const t = document.createElement("div");
    t.className = "toast glass";
    t.innerHTML = `<svg class="timer" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8"/></svg><span>${text}</span>${
      undo ? '<button class="btn" type="button">Undo <kbd>Z</kbd></button>' : ""
    }`;
    const close = () => {
      t.classList.add("out");
      setTimeout(() => t.remove(), 320);
    };
    if (undo) $("button", t).onclick = () => { undo(); close(); };
    $("#toasts").append(t);
    while ($("#toasts").children.length > 1) $("#toasts").firstElementChild.remove();
    setTimeout(close, 8000);
    return t;
  }

  /* -------------------------------------------------------------- Inbox */
  const CATS = [
    ["Software", "var(--violet)"], ["Hosting", "var(--teal)"], ["Meals", "var(--amber)"],
    ["Travel", "var(--rose)"], ["Contractors", "#5ab0ff"], ["Office", "#c39bff"],
  ];
  const TXNS = [
    { id: 1, who: "Cloudline Hosting", amt: -640, date: "Oct 12", acct: "Card ··4021", cat: "Hosting", conf: 97, why: "Matches 14 earlier Cloudline charges", a: "#35e3b9", b: "#2a7fff" },
    { id: 2, who: "Bluebird Coffee Co.", amt: -38.5, date: "Oct 14", acct: "Card ··4021", cat: "Meals", conf: 91, why: "Coffee shop, under $50, weekday", a: "#ffb764", b: "#ff6f91" },
    { id: 8, kind: "dup", who: "Card payment posted twice", amt: -2150, date: "Oct 14", acct: "Card ··4021 and Checking ··7730", why: "Same amount, same day. One line came from the card statement, the other from the bank.", a: "#ffb764", b: "#ff7d9a" },
    { id: 3, who: "Northlight Co.", amt: 8200, date: "Oct 15", acct: "Checking ··7730", cat: "Client revenue", conf: 99, why: "Matches invoice #1042 to the cent", a: "#9b84ff", b: "#35e3b9" },
    { id: 4, who: "Lumen Design Tools", amt: -144, date: "Oct 18", acct: "Card ··4021", cat: "Software", conf: 95, why: "Annual plan, same as last October", a: "#c39bff", b: "#6b5bff" },
    { id: 5, who: "Tandem Travel", amt: -1286.2, date: "Oct 21", acct: "Card ··4021", cat: "Travel", conf: 72, why: "Airline fare; trip purpose unknown", a: "#ff7d9a", b: "#ffb764" },
    { id: 6, who: "Harbor Coworking", amt: -450, date: "Oct 24", acct: "Checking ··7730", cat: "Office", conf: 88, why: "Monthly desk membership", a: "#5ab0ff", b: "#35e3b9" },
    { id: 7, who: "Ivy Okafor (illustration)", amt: -2400, date: "Oct 28", acct: "Checking ··7730", cat: "Contractors", conf: 84, why: "Paid by transfer, memo says Juniper", a: "#ffb764", b: "#9b84ff" },
  ];
  const TOTAL = TXNS.length;
  let queue = [...TXNS];
  const done = [];

  const mono = (t, size = "") => `<span class="mono ${size}" style="--a:${t.a};--b:${t.b}" aria-hidden="true">${t.who[0]}</span>`;

  function renderQueue() {
    $("#queueList").innerHTML = TXNS.map((t) => {
      const isDone = !queue.includes(t);
      return `<button class="q-item${isDone ? " is-done" : ""}" type="button" data-id="${t.id}" ${queue[0] === t ? 'aria-current="true"' : ""} ${isDone ? 'tabindex="-1" aria-hidden="true"' : ""}>
        ${mono(t)}<span>${t.who}</span><span class="num ${t.amt > 0 ? "pos" : ""}">${money(t.amt, t.amt % 1 ? 2 : 0)}</span></button>`;
    }).join("");
    const left = queue.length;
    $("#leftCount").textContent = left ? `${left} left` : "All clear";
    $("#leftCount").nextElementSibling.textContent = left ? `About ${Math.max(1, Math.round(left * 0.3))} min` : "Nothing left to review";
    $("#ringProg").style.strokeDashoffset = String(113.1 * (left / TOTAL));
    const badge = $("#navBadge");
    badge.textContent = left;
    badge.classList.toggle("is-zero", left === 0);
    badge.classList.remove("bump");
    void badge.offsetWidth;
    badge.classList.add("bump");
    $("#taskCount").textContent = queue.filter((t) => !t.kind).length;
    $("#dupTask").hidden = !queue.some((t) => t.kind === "dup");
    syncCloseStep();
  }

  /** Cleanup tasks share the deck: same gestures, different decision. */
  function dupCardHTML(t, cls) {
    const line = (src) => `<div class="suggest-row"><span>${src}</span><span class="num">${money(t.amt)}</span></div>`;
    return `<article class="deck-card data ${cls}" data-id="${t.id}" aria-label="${t.who}, ${money(t.amt)}">
      <span class="stamp accept">Merge</span><span class="stamp later">Later</span>
      <div class="dc-head">${mono(t)}<div><b>${t.who}</b><small>${t.date} · ${t.acct}</small></div></div>
      <div class="dc-amount num">${money(t.amt)} <span class="muted" style="font-size:20px">× 2</span></div>
      <div class="suggest">
        ${line("Card statement payment")}${line("Bank transfer to card")}
        <div class="why">${t.why} Merging keeps one and links them.</div>
      </div>
      <div class="dc-actions">
        <button class="btn primary" type="button" data-act="accept">Merge <kbd>E</kbd></button>
        <button class="btn" type="button" data-act="keep">Keep both <kbd>K</kbd></button>
        <button class="btn" type="button" data-act="later">Later <kbd>L</kbd></button>
      </div>
    </article>`;
  }

  function cardHTML(t, cls) {
    if (t.kind === "dup") return dupCardHTML(t, cls);
    return `<article class="deck-card data ${cls}" data-id="${t.id}" aria-label="${t.who}, ${money(t.amt)}">
      <span class="stamp accept">Accept</span><span class="stamp later">Later</span>
      <div class="dc-head">${mono(t)}<div><b>${t.who}</b><small>${t.date} · ${t.acct}</small></div></div>
      <div class="dc-amount num ${t.amt > 0 ? "pos" : ""}">${money(t.amt)}</div>
      <div class="suggest">
        <div class="suggest-row"><span class="chip"><span class="dot" style="--c:${catColor(t.cat)}"></span>${t.cat}</span><span class="num muted">${t.conf}% sure</span></div>
        <div class="confidence"><i style="--w:${t.conf}%"></i></div>
        <div class="why">${t.why}</div>
      </div>
      <div class="dc-actions">
        <button class="btn primary" type="button" data-act="accept">Accept <kbd>E</kbd></button>
        <button class="btn" type="button" data-act="change">Change <kbd>C</kbd></button>
        <button class="btn" type="button" data-act="later">Later <kbd>L</kbd></button>
      </div>
    </article>`;
  }
  const catColor = (c) => (CATS.find(([n]) => n === c) || [0, "var(--teal)"])[1];

  function renderDeck() {
    const deck = $("#deck");
    if (!queue.length) {
      deck.innerHTML = `<div class="zero"><div class="orb" aria-hidden="true"></div><h2>Inbox zero</h2><p>Every October transaction has a home and nothing is doubled.</p><button class="btn primary" type="button" data-go="close">Close October</button></div>`;
      return;
    }
    deck.innerHTML =
      queue.slice(0, 3).map((t, i) => cardHTML(t, ["", "behind", "behind-2"][i])).reverse().join("") +
      `<p class="hint">${queue[0].kind === "dup" ? "Drag right to merge" : "Drag right to accept"}, left for later · ← → or E / L</p>`;
    bindDrag($(".deck-card:not(.behind):not(.behind-2)", deck));
  }

  function resolve(kind, catOverride) {
    const t = queue[0];
    if (!t) return;
    const card = $(`.deck-card[data-id="${t.id}"]`);
    const commit = () => {
      queue = queue.filter((x) => x !== t);
      if (kind === "later") queue.push(t);
      else done.push({ t, cat: catOverride || t.cat });
      renderQueue();
      renderDeck();
    };
    if (card && !reduced()) {
      card.classList.add(kind === "later" ? "fly-left" : "fly-right");
      setTimeout(commit, 260);
    } else commit();

    if (kind === "later") return toast(`${t.who} moved to the end`);
    const label = t.kind === "dup" ? (kind === "keep" ? "Kept both payments" : "Payments merged") : `Filed under ${catOverride || t.cat}`;
    toast(label, () => {
      const i = done.findIndex((d) => d.t === t);
      if (i > -1) done.splice(i, 1);
      queue = [t, ...queue.filter((x) => x !== t)];
      renderQueue();
      renderDeck();
    });
  }

  function bindDrag(card) {
    if (!card) return;
    let x0 = 0, dx = 0, dragging = false;
    card.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      dragging = true; x0 = e.clientX; dx = 0;
      card.setPointerCapture(e.pointerId);
      card.classList.add("dragging");
    });
    card.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      dx = e.clientX - x0;
      card.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
      $(".stamp.accept", card).style.setProperty("--o", Math.max(0, Math.min(1, dx / 120)));
      $(".stamp.later", card).style.setProperty("--o", Math.max(0, Math.min(1, -dx / 120)));
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      card.classList.remove("dragging");
      if (Math.abs(dx) > 120) resolve(dx > 0 ? "accept" : "later");
      else {
        card.style.transform = ""; // springs home via the CSS transition
        $$(".stamp", card).forEach((s) => s.style.setProperty("--o", 0));
      }
    };
    card.addEventListener("pointerup", end);
    card.addEventListener("pointercancel", end);
  }

  function openPicker(anchor) {
    closePicker();
    const p = document.createElement("div");
    p.className = "picker glass";
    p.id = "picker";
    p.innerHTML = `<input placeholder="Pick a category" aria-label="Category" /><div>${CATS.map(
      ([n, c], i) => `<button type="button" data-cat="${n}"><span class="chip" style="border:0;background:none;padding:0"><span class="dot" style="--c:${c}"></span></span>${n}<kbd>${i + 1}</kbd></button>`,
    ).join("")}</div>`;
    const r = anchor.getBoundingClientRect(), d = $("#deck").getBoundingClientRect();
    p.style.left = `${r.left - d.left}px`;
    p.style.top = `${r.bottom - d.top + 8}px`;
    $("#deck").append(p);
    const input = $("input", p);
    input.focus();
    input.addEventListener("input", () =>
      $$("button", p).forEach((b) => (b.hidden = !b.dataset.cat.toLowerCase().includes(input.value.toLowerCase()))),
    );
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("button:not([hidden])", p)?.click();
      if (/^[1-6]$/.test(e.key)) { e.preventDefault(); $$("button", p)[Number(e.key) - 1].click(); }
      if (e.key === "Escape") closePicker();
    });
    p.addEventListener("click", (e) => {
      const b = e.target.closest("[data-cat]");
      if (b) { closePicker(); resolve("accept", b.dataset.cat); }
    });
  }
  const closePicker = () => $("#picker")?.remove();

  $("#deck").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    if (b.dataset.act === "change") openPicker(b);
    else resolve(b.dataset.act);
  });
  $("#queueList").addEventListener("click", (e) => {
    const b = e.target.closest(".q-item");
    if (!b) return;
    const t = queue.find((x) => x.id === Number(b.dataset.id));
    if (!t) return;
    queue = [t, ...queue.filter((x) => x !== t)];
    renderQueue();
    renderDeck();
  });

  /* -------------------------------------------------------------- Close */
  const STEPS = [
    { key: "sync", title: "Bank and card feeds are up to date", sub: "Last sync 4 minutes ago", done: true },
    { key: "inbox", title: "Every transaction has a category", sub: "", done: false },
    { key: "cards", title: "Card payments matched to statements", sub: "", done: false },
    { key: "depr", title: "Record this month's equipment depreciation", sub: "$212.50 across 3 laptops", done: false, action: "Record" },
    { key: "review", title: "Spending checked against September", sub: "No category moved more than 25%", done: true },
  ];
  let closed = false;

  function syncCloseStep() {
    const toCategorize = queue.filter((t) => !t.kind).length;
    const s = STEPS.find((x) => x.key === "inbox");
    s.done = toCategorize === 0;
    s.sub = s.done ? "All clear" : `${toCategorize} still to review in your inbox`;
    s.action = s.done ? undefined : "Review";
    const c = STEPS.find((x) => x.key === "cards");
    c.done = !queue.some((t) => t.kind === "dup");
    c.sub = c.done ? "Oct 14 duplicate resolved" : "One payment on Oct 14 was posted twice";
    c.action = c.done ? undefined : "Review";
    const n = STEPS.filter((x) => x.done).length;
    $("#closeProgress").textContent = n === STEPS.length ? "Ready to close" : `${n} of ${STEPS.length} checks done`;
    if (current === "close" && !closed) renderClose();
  }

  function renderClose() {
    const wrap = $("#closeWrap");
    if (closed) return renderClosed(wrap);
    const n = STEPS.filter((s) => s.done).length;
    wrap.innerHTML = `
      <div class="brief" style="margin:0"><h1>Close October</h1><p>${n === STEPS.length ? "Everything checks out. Hold the button to lock the month." : `${n} of ${STEPS.length} checks done. Finish the rest and the month can be locked.`}</p></div>
      <div class="steps enter">${STEPS.map((s, i) => `
        <div class="step glass${s.done ? " is-done" : ""}" style="--i:${i}">
          <span class="check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
          <span><b>${s.title}</b><small>${s.sub}</small></span>
          ${s.done ? '<span class="faint" style="font-size:13px">Done</span>' : `<button class="btn" type="button" data-step="${s.key}">${s.action}</button>`}
        </div>`).join("")}</div>
      <button class="hold" id="hold" type="button" ${n < STEPS.length ? "disabled" : ""} aria-describedby="holdHint"><span class="fill"></span><span>${n < STEPS.length ? "Finish the checks to close" : "Hold to close October"}</span></button>
      <p class="faint" id="holdHint" style="text-align:center;font-size:13px">Closing locks October so nothing changes by accident. You can reopen it from Settings.</p>`;
    bindHold($("#hold"));
  }

  $("#closeWrap").addEventListener("click", (e) => {
    const b = e.target.closest("[data-step]");
    if (!b) return;
    if (b.dataset.step === "inbox" || b.dataset.step === "cards") return go("inbox");
    const s = STEPS.find((x) => x.key === b.dataset.step);
    s.done = true;
    s.sub = "Recorded just now";
    syncCloseStep();
    renderClose();
    toast("Depreciation recorded");
  });

  function bindHold(btn) {
    if (!btn || btn.disabled) return;
    let timer;
    const start = (e) => {
      if (e.type === "keydown" && (e.repeat || (e.key !== " " && e.key !== "Enter"))) return;
      e.preventDefault();
      btn.classList.add("is-holding");
      timer = setTimeout(finish, reduced() ? 600 : 1400);
    };
    const cancel = () => { clearTimeout(timer); btn.classList.remove("is-holding"); };
    const finish = () => transition(() => { closed = true; renderClose(); });
    btn.addEventListener("pointerdown", start);
    btn.addEventListener("keydown", start);
    ["pointerup", "pointerleave", "keyup", "blur"].forEach((ev) => btn.addEventListener(ev, cancel));
  }

  function renderClosed(wrap) {
    wrap.innerHTML = `
      <div class="closed">
        <canvas id="confetti" aria-hidden="true"></canvas>
        <div class="seal"><svg viewBox="0 0 150 150" aria-hidden="true"><circle class="r" cx="75" cy="75" r="70"/><path class="tick" d="M48 77l18 18 37-40"/></svg></div>
        <h2>October is closed</h2>
        <p>Your books are locked through October 31. Reports for the month are final.</p>
        <div class="closed-stats glass">
          <div><b class="num" data-count="46800">$0</b><small>Money in</small></div>
          <div><b class="num" data-count="34490">$0</b><small>Money out</small></div>
          <div><b class="num" data-count="12310">$0</b><small>Profit</small></div>
        </div>
        <p style="margin-top:28px"><button class="btn" type="button" data-go="reports">See October's report</button> <button class="link" type="button" id="reopen" style="margin-left:14px">Reopen</button></p>
      </div>`;
    $("#reopen").onclick = () => { closed = false; renderClose(); toast("October reopened"); };
    countUp($$("[data-count]", wrap));
    if (!reduced()) particles($("#confetti"));
  }

  function countUp(els) {
    const t0 = performance.now() + (reduced() ? 0 : 1300), dur = reduced() ? 1 : 1100;
    const tick = (now) => {
      const p = Math.min(1, Math.max(0, (now - t0) / dur));
      const e = 1 - (1 - p) ** 4;
      els.forEach((el) => (el.textContent = money(Math.round(Number(el.dataset.count) * e), 0)));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** Light motes that drift up from the seal: a calm celebration, not confetti cannons. */
  function particles(canvas) {
    const ctx = canvas.getContext("2d");
    const dpr = devicePixelRatio || 1;
    const W = (canvas.width = canvas.offsetWidth * dpr), H = (canvas.height = canvas.offsetHeight * dpr);
    const cs = getComputedStyle(document.documentElement);
    const colors = ["--teal", "--violet", "--amber"].map((v) => cs.getPropertyValue(v).trim());
    const motes = Array.from({ length: 90 }, () => ({
      x: W / 2 + (Math.random() - 0.5) * 160 * dpr, y: 150 * dpr,
      vx: (Math.random() - 0.5) * 2.2 * dpr, vy: -(1.2 + Math.random() * 3) * dpr,
      r: (1 + Math.random() * 2.4) * dpr, life: 0, max: 90 + Math.random() * 90,
      c: colors[(Math.random() * 3) | 0],
    }));
    let frame = 0;
    const draw = () => {
      ctx.clearRect(0, 0, W, H);
      motes.forEach((m) => {
        if (frame < 55) return; // wait for the ring to finish
        m.life++; m.x += m.vx; m.y += m.vy; m.vy *= 0.985; m.vx *= 0.99;
        const a = Math.max(0, 1 - m.life / m.max);
        ctx.globalAlpha = a; ctx.fillStyle = m.c;
        ctx.shadowColor = m.c; ctx.shadowBlur = 12 * dpr;
        ctx.beginPath(); ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2); ctx.fill();
      });
      frame++;
      if (frame < 260) requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }

  /* ------------------------------------------------------------ Reports */
  const MONTHS = [
    ["May", 31200, 29800], ["Jun", 33400, 30100], ["Jul", 33900, 31800],
    ["Aug", 36100, 32400], ["Sep", 38600, 33900], ["Oct", 46800, 34490],
  ];
  function chart() {
    const host = $("#chart");
    const W = 640, H = 270, base = 240, top = 20, gw = W / MONTHS.length;
    const max = 50000, y = (v) => base - (v / max) * (base - top);
    const net = MONTHS.map(([, i, o], k) => `${k ? "L" : "M"}${gw * k + gw / 2},${y((i - o) * 2.5)}`).join(" ");
    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Money in and out by month">
      ${[0, 25000, 50000].map((v) => `<line x1="0" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--glass-edge)"/><text x="0" y="${y(v) - 6}">${v ? `$${v / 1000}k` : ""}</text>`).join("")}
      ${MONTHS.map(([m, i, o], k) => {
        const x = gw * k + gw / 2;
        return `<g data-k="${k}">
          <rect class="bar" x="${x - 26}" y="${y(i)}" width="22" height="${base - y(i)}" rx="6" fill="var(--teal)" style="animation-delay:${k * 60}ms"/>
          <rect class="bar" x="${x + 4}" y="${y(o)}" width="22" height="${base - y(o)}" rx="6" fill="var(--violet)" style="animation-delay:${k * 60 + 30}ms"/>
          <rect x="${x - gw / 2}" y="0" width="${gw}" height="${base}" fill="transparent"/>
          <text x="${x}" y="${base + 20}" text-anchor="middle">${m}</text></g>`;
      }).join("")}
      <path class="net" d="${net}"/>
    </svg><div class="tip glass" id="tip" style="opacity:0"></div>`;
    const tip = $("#tip");
    host.addEventListener("pointermove", (e) => {
      const g = e.target.closest("g[data-k]");
      $$(".bar", host).forEach((b) => b.classList.toggle("is-hover", !!g && b.parentNode === g));
      host.classList.toggle("has-hover", !!g);
      if (!g) return (tip.style.opacity = 0);
      const [m, i, o] = MONTHS[g.dataset.k];
      const r = host.getBoundingClientRect(), br = g.getBoundingClientRect();
      tip.style.left = `${br.left - r.left + br.width / 2}px`;
      tip.style.top = `${y(i) * (r.height / H)}px`;
      tip.style.opacity = 1;
      tip.innerHTML = `<b>${m} 2026</b><div><span class="muted">In</span><span class="num">${money(i, 0)}</span></div><div><span class="muted">Out</span><span class="num">${money(o, 0)}</span></div><div><span class="muted">Profit</span><span class="num pos">${money(i - o, 0)}</span></div>`;
    });
    host.addEventListener("pointerleave", () => { tip.style.opacity = 0; host.classList.remove("has-hover"); });
  }

  const PL = [
    ["Money in", [["Client revenue", 38600, 46800], ["Workshops", 0, 0]], true],
    ["Money out", [["Contractors", 9600, 12000], ["Payroll", 15200, 15200], ["Hosting", 3560, 4200], ["Software", 1410, 1554], ["Travel", 1490, 370], ["Office and meals", 2640, 1166]], false],
  ];
  function plTable() {
    const row = (a, b, c, d, cls = "") => `<div class="pl-row ${cls}"><span>${a}</span><span class="num">${b}</span><span class="num">${c}</span><span class="num">${d}</span></div>`;
    const dl = (s, o) => { const v = o - s; return v ? `<span class="${v > 0 ? "pos" : "neg"}">${v > 0 ? "+" : "−"}${money(Math.abs(v), 0).slice(1)}</span>` : '<span class="faint">—</span>'; };
    $("#plTable").innerHTML = row("", "September", "October", "Change", "pl-head") +
      PL.map(([name, kids, open]) => {
        const s = kids.reduce((a, k) => a + k[1], 0), o = kids.reduce((a, k) => a + k[2], 0);
        return `<div class="pl-group" data-open="${open}"><button class="pl-row" type="button" aria-expanded="${open}"><span><svg><use href="#i-chev"/></svg>${name}</span><span class="num">${money(s, 0)}</span><span class="num">${money(o, 0)}</span><span class="num">${dl(name === "Money out" ? o : s, name === "Money out" ? s : o)}</span></button>
          <div class="pl-kids"><div>${kids.map(([n, a, b]) => row(n, money(a, 0), money(b, 0), name === "Money out" ? dl(b, a) : dl(a, b))).join("")}</div></div></div>`;
      }).join("") + row("Profit", money(38600 - 33900, 0), money(46800 - 34490, 0), dl(4700, 12310), "pl-total");
    $("#plTable").addEventListener("click", (e) => {
      const b = e.target.closest(".pl-group > button");
      if (!b) return;
      const g = b.parentNode, open = g.dataset.open !== "true";
      g.dataset.open = open;
      b.setAttribute("aria-expanded", open);
    });
  }

  /* ------------------------------------------------------------ Palette */
  const COMMANDS = [
    { g: "Go to", label: "Today", icon: "i-today", run: () => go("today"), key: "G T" },
    { g: "Go to", label: "Inbox", icon: "i-inbox", run: () => go("inbox"), key: "G I" },
    { g: "Go to", label: "Close October", icon: "i-close", run: () => go("close"), key: "G C" },
    { g: "Go to", label: "Profit and loss", icon: "i-reports", run: () => go("reports"), key: "G R" },
    { g: "Ask your books", label: "How much did we spend on hosting this year?", icon: "i-spark", ask: "hosting" },
    { g: "Ask your books", label: "Which client paid fastest?", icon: "i-spark", ask: "client" },
    { g: "Actions", label: "Switch to day theme", icon: "i-moon", run: () => toggleTheme() },
  ];
  const ANSWERS = {
    hosting: { text: "You've spent $34,880 on hosting in 2026. October was the highest month at $4,200 after Cloudline added a second plan.", bars: [28, 29, 30, 31, 30, 32, 33, 34, 36, 42] },
    client: { text: "Northlight Co. paid in 9 days on average across 3 invoices. Juniper Studio is next at 17 days.", bars: [9, 17, 22, 31] },
    fallback: { text: "This concept has two sample answers. Try “How much did we spend on hosting this year?” or “Which client paid fastest?”", bars: [] },
  };
  let hl = 0, visible = [];

  function openPalette(prefill = "") {
    $("#scrim").hidden = false;
    $("#answer").hidden = true;
    const input = $("#paletteInput");
    input.value = prefill;
    renderPalette();
    input.focus();
  }
  const closePalette = () => { $("#scrim").hidden = true; };

  function renderPalette() {
    const q = $("#paletteInput").value.trim().toLowerCase();
    visible = COMMANDS.filter((c) => !q || c.label.toLowerCase().includes(q) || c.g.toLowerCase().includes(q));
    const esc = (s) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
    if (q && !visible.some((c) => c.ask)) visible.push({ g: "Ask your books", label: `Ask: “${esc($("#paletteInput").value.trim())}”`, icon: "i-spark", ask: "fallback" });
    hl = Math.min(hl, visible.length - 1);
    let last = "";
    $("#paletteList").innerHTML = visible.map((c, i) => {
      const head = c.g !== last ? `<div class="group">${(last = c.g)}</div>` : "";
      return `${head}<button type="button" role="option" data-i="${i}" class="${i === hl ? "is-hl" : ""}" aria-selected="${i === hl}"><svg><use href="#${c.icon}"/></svg>${c.label}${c.key ? `<kbd>${c.key}</kbd>` : ""}</button>`;
    }).join("");
  }

  function runCommand(c) {
    if (!c) return;
    if (c.run) { closePalette(); return c.run(); }
    answer(ANSWERS[c.ask]);
  }

  function answer({ text, bars: b }) {
    const box = $("#answer");
    box.hidden = false;
    box.innerHTML = `<p><span id="typed"></span><span class="caret"></span></p><div class="mini" aria-hidden="true"></div>${b.length ? '<button class="link" type="button" data-go="inbox" style="margin-top:12px">Show the transactions behind this</button>' : ""}`;
    const typed = $("#typed");
    let i = reduced() ? text.length : 0;
    const step = () => {
      typed.textContent = text.slice(0, (i += 3));
      if (i < text.length) setTimeout(step, 14);
      else {
        $(".caret", box).remove();
        const max = Math.max(...b);
        $(".mini", box).innerHTML = b.map((v, k) => `<i style="--i:${k};height:${(v / max) * 100}%"></i>`).join("");
      }
    };
    step();
    $("button", box)?.addEventListener("click", closePalette);
  }

  $("#paletteInput").addEventListener("input", () => { hl = 0; renderPalette(); $("#answer").hidden = true; });
  $("#paletteInput").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); hl = (hl + 1) % visible.length; renderPalette(); }
    if (e.key === "ArrowUp") { e.preventDefault(); hl = (hl - 1 + visible.length) % visible.length; renderPalette(); }
    if (e.key === "Enter") runCommand(visible[hl]);
    if (e.key === "Escape") closePalette();
  });
  $("#paletteList").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-i]");
    if (b) runCommand(visible[Number(b.dataset.i)]);
  });
  $("#scrim").addEventListener("click", (e) => { if (e.target === e.currentTarget) closePalette(); });
  $("#openPalette").addEventListener("click", () => openPalette());
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ask]");
    if (b) { openPalette("hosting"); answer(ANSWERS[b.dataset.ask]); }
  });

  /* -------------------------------------------------------------- Theme */
  function toggleTheme(e) {
    const html = document.documentElement;
    const next = html.dataset.mode === "night" ? "day" : "night";
    const apply = () => {
      html.dataset.mode = next;
      $("#themeToggle span").textContent = next === "night" ? "Switch to day" : "Switch to night";
    };
    if (!document.startViewTransition || reduced()) return apply();
    // Reveal the new theme as a circle growing from the toggle.
    const r = (e?.currentTarget || $("#themeToggle")).getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const rad = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    document.startViewTransition(apply).ready.then(() =>
      document.documentElement.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${rad}px at ${x}px ${y}px)`] },
        { duration: 650, easing: "cubic-bezier(0.23, 1, 0.32, 1)", pseudoElement: "::view-transition-new(root)" },
      ),
    );
  }
  $("#themeToggle").addEventListener("click", toggleTheme);

  /* ----------------------------------------------------------- Keyboard */
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return $("#scrim").hidden ? openPalette() : closePalette(); }
    if (e.target.matches("input") || !$("#scrim").hidden) return;
    if (current === "inbox" && queue.length) {
      const k = e.key.toLowerCase();
      if (k === "e" || e.key === "ArrowRight") resolve("accept");
      if (k === "l" || e.key === "ArrowLeft") resolve("later");
      if (k === "k" && queue[0].kind === "dup") resolve("keep");
      const change = $('.deck-card:not(.behind):not(.behind-2) [data-act="change"]');
      if (k === "c" && change) { e.preventDefault(); openPicker(change); }
    }
    if (e.key.toLowerCase() === "z" && !e.metaKey) $(".toast:last-child .btn")?.click();
  });

  /* ------------------------------------------------------------ Screens */
  const onEnter = {
    today: () => { odometer($("#heroAmount"), 184920.4); spark(rangePick()); bars(); },
    inbox: () => { renderQueue(); renderDeck(); },
    close: () => renderClose(),
    reports: () => { chart(); placeReportSeg(); },
  };
  const rangePick = () => $('#rangeSeg button[aria-pressed="true"]').textContent;
  seg($("#rangeSeg"), (r) => spark(r));
  const placeReportSeg = seg($("#reportSeg"), (r) => r !== "Profit and loss" && toast(`${r} isn't in this concept yet`));

  plTable();
  renderQueue();
  onEnter.today();
  placeIndicator();
  addEventListener("resize", placeIndicator);
})();
