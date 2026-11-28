/* Maslow Books prototype — seed data (MB.seed). All names and numbers are fictional.
   Fernhill Labs: a design studio S corporation, books Jan 1 – Nov 22, 2026.
   Riverbend Studio (Demo): the one-click demo from Plan 3 Task 27. */
(() => {
  "use strict";
  const MB = window.MB;
  const U = MB.util;
  const { cents: c$ } = U;

  /* ------------------------------------------------------------ Ledgers */
  function makeLedgers() {
    return MB.chart.STARTER.map(([code, name, type, subtype, taxCategory, taxLine, system]) => ({
      id: `l_${code}`, code, name, type, subtype, taxCategory, taxLine, system: !!system, archived: false, description: "",
    }));
  }
  function addAccountLedger(data, acct) {
    const parent = acct.kind === "creditCard" ? "21" : acct.kind === "loan" ? "27" : "11";
    const n = data.ledgers.filter((l) => l.code.startsWith(parent === "11" ? "11" : parent === "21" ? "21" : "27") && l.code.length === 4).length + 1;
    const code = `${parent}${String(n).padStart(2, "0")}`;
    const type = acct.kind === "creditCard" || acct.kind === "loan" ? "liability" : "asset";
    const l = { id: `l_${code}`, code, name: acct.name, type, subtype: acct.kind === "creditCard" ? "card" : acct.kind === "loan" ? "loan" : "bank", taxCategory: type === "asset" ? "cash" : acct.kind === "loan" ? "long-term-debt" : "credit-cards", taxLine: type === "asset" ? null : acct.kind === "loan" ? "L-20" : "L-18", system: true, archived: false, accountId: acct.id };
    data.ledgers.push(l);
    acct.ledgerId = l.id;
    return l;
  }

  function emptyData() {
    return { ledgers: makeLedgers(), accounts: [], entries: [], rules: [], tasks: [], invoices: [], customers: [], payees: [], receipts: [], batches: [],
      audit: [], tags: [], taxMap: {}, closes: [], comments: [], team: [], recurring: [], nextJe: 1001, nextInv: 1001,
      mercury: { connected: false, org: "", tokenLast4: "", lastSync: null, schedulerOn: false, accounts: [], newSinceLast: 0 },
      notifications: { weeklyDigest: true, closeReminder: true, syncErrors: true, taxDates: true, accountantQuestions: true, largeTxn: 500000 },
      gettingStarted: { dismissed: false } };
  }

  /* ---------------------------------------------------------- Builder */
  function builder(data) {
    const L = (code) => `l_${code}`;
    const acctLedger = (id) => data.accounts.find((a) => a.id === id).ledgerId;
    let n = 0;
    function txn(date, accountId, dollars, payee, desc, code, o = {}) {
      const amount = c$(dollars);
      const e = { id: `e_${++n}_${date.replace(/-/g, "")}`, kind: "bank", date, accountId, amount, payee, desc: desc || payee.toUpperCase(),
        lines: [{ ledgerId: acctLedger(accountId), amount }, ...(o.split ? o.split.map(([cd, d, memo]) => ({ ledgerId: L(cd), amount: -c$(d), memo })) : [{ ledgerId: L(code), amount: -amount }])],
        method: o.method || "auto", confidence: o.confidence ?? null, why: o.why || null, reviewed: o.reviewed ?? true, memo: o.memo || "", tags: o.tags || [],
        receiptIds: [], source: o.source || "mercury", batchId: o.batchId || null, transferId: o.transferId || null, suggestion: o.suggestion || null, comments: [] };
      data.entries.push(e);
      return e;
    }
    function journal(date, memo, lines, o = {}) {
      const e = { id: `je_${++n}`, kind: o.kind || "journal", date, desc: memo, payee: "", memo, accountId: null, amount: 0,
        lines: lines.map(([cd, d]) => ({ ledgerId: L(cd), amount: c$(d) })), method: "manual", reviewed: true, number: data.nextJe++, correctsId: null, recurringId: o.recurringId || null, comments: [] };
      data.entries.push(e);
      return e;
    }
    return { txn, journal, L };
  }

  /* ----------------------------------------------------- Fernhill Labs */
  function fernhill({ mirror = false } = {}) {
    const data = emptyData();
    const r = U.rng(mirror ? 42 : 42);
    const pick = (arr) => arr[Math.floor(r() * arr.length)];
    const between = (a, b) => Math.round((a + r() * (b - a)) * 100) / 100;

    const chk = { id: "a_chk", name: "Mercury Checking", kind: "checking", institution: "Mercury", mask: "7730", source: "mercury", openingDate: "2026-01-01", reconciledThrough: "2026-10-31" };
    const sav = { id: "a_sav", name: "Mercury Savings", kind: "savings", institution: "Mercury", mask: "4410", source: "mercury", openingDate: "2026-01-01", reconciledThrough: "2026-10-31" };
    const card = { id: "a_card", name: "Summit Rewards Card", kind: "creditCard", institution: "Summit Bank", mask: "4021", source: "csv", openingDate: "2026-01-01", reconciledThrough: "2026-09-30" };
    data.accounts.push(chk, sav, card);
    [chk, sav, card].forEach((a) => addAccountLedger(data, a));
    const { txn, journal } = builder(data);

    // Opening balances (books start Jan 1, 2026).
    journal("2026-01-01", "Opening balances", [[data.ledgers.find((l) => l.accountId === "a_chk").code, 86400], [data.ledgers.find((l) => l.accountId === "a_sav").code, 40000], [data.ledgers.find((l) => l.accountId === "a_card").code, -2150], ["80100", -124250]], { kind: "opening" });

    const months = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const D = (m, d) => `2026-${String(m).padStart(2, "0")}-${String(Math.min(d, new Date(2026, m, 0).getDate())).padStart(2, "0")}`;
    const STOP = "2026-11-22";
    const ok = (date) => date <= STOP;
    const transfers = [];

    // Customers + invoices
    const CUST = [
      { id: "cu_juniper", name: "Juniper Studio", email: "ap@juniper.example", terms: 30 },
      { id: "cu_paloma", name: "Paloma Health", email: "billing@paloma.example", terms: 15 },
      { id: "cu_bright", name: "Brightwater Co.", email: "finance@brightwater.example", terms: 30 },
      { id: "cu_north", name: "Northlight Co.", email: "pay@northlight.example", terms: 15 },
      { id: "cu_ticket", name: "Ticketline Payouts", email: "support@ticketline.example", terms: 0 },
    ];
    data.customers.push(...CUST);
    function invoicePaid(custId, issue, payDate, amount, desc, code = "40000") {
      const cu = CUST.find((x) => x.id === custId);
      const inv = { id: `inv_${data.nextInv}`, number: data.nextInv++, customerId: custId, issueDate: issue, dueDate: U.addDays(issue, cu.terms || 15), status: "paid",
        lines: [{ desc, qty: 1, rate: c$(amount), ledgerId: `l_${code}` }], payments: [], memo: "" };
      data.invoices.push(inv);
      if (ok(payDate)) {
        const e = txn(payDate, "a_chk", amount, cu.name, `${cu.name.toUpperCase()} ACH PMT INV ${inv.number}`, code, { method: "matched", why: { text: `Matched to invoice #${inv.number}.` }, tags: custId === "cu_north" ? ["t_north"] : custId === "cu_juniper" ? ["t_juniper"] : [] });
        inv.payments.push({ entryId: e.id, amount: c$(amount), date: payDate });
      } else inv.status = "sent";
      return inv;
    }

    const RULES = [
      ["Cloudline Hosting", ["CLOUDLINE"], "60500"], ["Northwind Cloud", ["NORTHWIND CLOUD"], "60400"], ["Pagewise Docs", ["PAGEWISE"], "60400"],
      ["Harbor Coworking", ["HARBOR COWORK"], "61000"], ["Kestrel Insurance", ["KESTREL"], "60600"], ["Corner Bistro", ["CORNER BISTRO"], "60800"],
      ["Coffee shops", ["BLUEBIRD COFFEE", "ROAST HOUSE"], "60800"], ["Bluebird Office Supply", ["BLUEBIRD OFFICE"], "60900"], ["Lumenet Fiber", ["LUMENET"], "61400"],
    ];
    RULES.forEach(([name, contains, code], i) => data.rules.push({ id: `r_${i + 1}`, name, contains, direction: "out", accountId: null, min: null, max: null, ledgerId: `l_${code}`, priority: i + 1, enabled: true, hits: 0, lastApplied: null, createdFrom: i < 3 ? "suggestion" : "manual" }));
    const ruleFor = (payee) => data.rules.find((rl) => rl.contains.some((t) => payee.toUpperCase().includes(t)));
    function ruled(date, acct, dollars, payee, code, o = {}) {
      const rl = ruleFor(payee);
      const e = txn(date, acct, dollars, payee, o.desc, code, { method: rl ? "rule" : o.method || "auto", why: rl ? { text: `Rule: ${rl.name} (matched '${rl.contains[0]}')`, ruleId: rl.id } : o.why, source: acct === "a_card" ? "csv" : "mercury", ...o });
      if (rl) { rl.hits++; rl.lastApplied = date; }
      return e;
    }

    for (const m of months) {
      // ---- Revenue
      if (m % 2 === 1) invoicePaid("cu_juniper", D(m - 1 || 1, 2), D(m, 24), 14500, "Brand system, phase payment", "40000");
      invoicePaid("cu_paloma", D(m, 1), D(m, 7), 11000, "Monthly design retainer", "40000");
      if (m % 2 === 0) invoicePaid("cu_bright", D(m - 1, 20), D(m, 18), 7800, "Product UX sprint", "40000");
      if (m >= 8 && m <= 10) invoicePaid("cu_north", D(m, 1), D(m, 15), 8200, "Design retainer", "40000");
      if (m === 4 || m === 9) invoicePaid("cu_ticket", D(m, 10), D(m, 12), 1200 + m * 10, "Workshop ticket payout", "40200");

      // ---- Payroll (split: officer, wages, payroll taxes)
      for (const day of [15, 31]) {
        const dt = D(m, day);
        if (!ok(dt)) continue;
        txn(dt, "a_chk", -8840, "Orbit Payroll", `ORBIT PAYROLL NET+TAX ${dt.slice(5)}`, null, { method: "manual", split: [["62000", -5000, "Officer salary"], ["62100", -3200, "Wages"], ["62200", -640, "Employer payroll taxes"]], why: { text: "Split from your payroll report." } });
      }
      if (ok(D(m, 16))) ruled(D(m, 16), "a_chk", -45, "Orbit Payroll Fee", "62500", { desc: "ORBIT PAYROLL SERVICE FEE" });

      // ---- Fixed costs
      if (ok(D(m, 1))) ruled(D(m, 1), "a_chk", -450, "Harbor Coworking", "61000", { desc: "HARBOR COWORKING MEMBERSHIP" });
      if (ok(D(m, 3))) ruled(D(m, 3), "a_chk", -310, "Kestrel Insurance", "60600", { desc: "KESTREL INSURANCE PREMIUM" });
      if (ok(D(m, 12))) ruled(D(m, 12), "a_card", m >= 10 ? -1200 : -560, "Cloudline Hosting", "60500", { desc: `CLOUDLINE HOSTING ${m >= 10 ? "PRO+TEAM" : "PRO"}` });
      if (ok(D(m, 5))) ruled(D(m, 5), "a_card", -89, "Northwind Cloud", "60400", { desc: "NORTHWIND CLOUD SUBSCR" });
      if (ok(D(m, 9))) ruled(D(m, 9), "a_card", -24, "Pagewise Docs", "60400", { desc: "PAGEWISE DOCS" });
      if (ok(D(m, 10))) ruled(D(m, 10), "a_card", -95, "Lumenet Fiber", "61400", { desc: "LUMENET FIBER INTERNET" });

      // ---- Variable card spend
      const meals = 3 + Math.floor(r() * 4);
      for (let i = 0; i < meals; i++) {
        const day = 2 + Math.floor(r() * 26), dt = D(m, day);
        if (!ok(dt)) continue;
        const who = pick(["Corner Bistro", "Bluebird Coffee Co.", "Bluebird Coffee Co.", "Roast House"]);
        ruled(dt, "a_card", -(who === "Corner Bistro" ? between(38, 118) : between(6, 24)), who, "60800", { desc: who === "Corner Bistro" ? "CORNER BISTRO" : who === "Roast House" ? "ROAST HOUSE CAFE" : "BLUEBIRD COFFEE CO" });
      }
      if (r() > 0.4 && ok(D(m, 17))) ruled(D(m, 17), "a_card", -between(28, 160), "Bluebird Office Supply", "60900", { desc: "BLUEBIRD OFFICE SUPPLY" });
      if ([3, 6, 9].includes(m) && ok(D(m, 21))) txn(D(m, 21), "a_card", -between(620, 1480), "Tandem Travel", "TANDEM TRAVEL AIRFARE", "61300", { method: "ai", confidence: 0.93, why: { text: "Airline fare. Similar to 4 earlier Tandem charges." }, source: "csv" });
      for (let i = 0; i < 2; i++) { const dt = D(m, 4 + Math.floor(r() * 24)); if (ok(dt)) txn(dt, "a_card", -between(9, 42), "Metro Rideshare", "METRO RIDESHARE TRIP", "61300", { method: "ai", confidence: 0.88, why: { text: "Ride service. You've categorized Metro Rideshare as Travel 9 times." }, source: "csv" }); }
      if (m >= 6 && ok(D(m, 8))) txn(D(m, 8), "a_card", -400, "Pinboard Ads", "PINBOARD ADS CAMPAIGN", "60000", { method: "ai", confidence: 0.97, why: { text: "Ad platform charge." }, source: "csv" });

      // ---- Contractors (paid by transfer → 1099 reportable)
      if ([5, 7, 9, 10, 11].includes(m) && ok(D(m, 28))) txn(D(m, 28), "a_chk", -2400, "Ivy Okafor", "TRANSFER TO IVY OKAFOR MEMO JUNIPER ILLUSTRATION", "60200", { method: "manual", tags: ["t_juniper"], why: { text: "You chose this category." } });
      if ([2, 6, 8].includes(m)) txn(D(m, 19), "a_chk", -3100, "Ada Contracting", "ADA CONTRACTING LLC ACH", "60200", { method: "manual" });
      if (m === 4) txn(D(m, 22), "a_chk", -1800, "Quill & Co.", "QUILL AND CO INC COPYWRITING", "60200", { method: "manual" });
      if (m === 6) txn(D(m, 11), "a_card", -450, "Sam Patel", "SQ *SAM PATEL COPY", "60200", { method: "ai", confidence: 0.81, source: "csv" });

      // ---- Interest, card payments, transfers, distributions
      const last = D(m, 31);
      if (ok(last)) txn(last, "a_sav", between(140, 190), "Mercury Savings", "INTEREST PAYMENT", "42000", { method: "auto" });
      const payDate = D(m, 20);
      if (m > 1 && ok(payDate)) {
        const amt = Math.round(between(2200, 3400));
        const tid = `tr_card_${m}`;
        const toLiability = m === 2 || m === 10; // the "74-task" shape: posted straight to Credit Cards Payable
        txn(payDate, "a_chk", -amt, "Summit Bank", "SUMMIT BANK CARD PAYMENT", toLiability ? "21000" : "19300", { method: toLiability ? "auto" : "matched", transferId: toLiability ? null : tid, why: toLiability ? { text: "Mercury categorized this to Credit Cards Payable." } : { text: "Matched to the card statement payment." } });
        if (!toLiability) txn(U.addDays(payDate, 1), "a_card", amt, "Summit Bank", "PAYMENT RECEIVED - THANK YOU", "19300", { method: "matched", transferId: tid, source: "csv" });
        else txn(U.addDays(payDate, 1), "a_card", amt, "Summit Bank", "PAYMENT RECEIVED - THANK YOU", "19300", { method: "matched", source: "csv" });
        transfers.push(tid);
      }
      if ([3, 6, 9].includes(m)) {
        const tid = `tr_sav_${m}`;
        txn(D(m, 30), "a_chk", -15000, "Mercury Savings", "TRANSFER TO SAVINGS ••4410", "19000", { method: "matched", transferId: tid });
        txn(D(m, 30), "a_sav", 15000, "Mercury Checking", "TRANSFER FROM CHECKING ••7730", "19000", { method: "matched", transferId: tid });
        txn(D(m, 29), "a_chk", -12000, "Jordan Reyes", "TRANSFER TO J REYES PERSONAL", "33000", { method: "manual", why: { text: "Quarterly shareholder distribution." } });
      }
    }

    // One-offs
    txn("2026-02-11", "a_card", -2899, "Orchard Computers", "ORCHARD COMPUTERS MACBOOK", "15000", { method: "manual", source: "csv", memo: "Laptop for design work" });
    txn("2026-03-14", "a_chk", -1500, "Ledgerwise CPA", "LEDGERWISE CPA 2025 RETURN", "60700", { method: "manual" });
    txn("2026-04-15", "a_chk", -800, "State Franchise Tax Board", "FRANCHISE TAX BD PAYMENT", "61200", { method: "manual" });
    txn("2026-05-08", "a_card", -299, "Typeset Academy", "TYPESET ACADEMY COURSE", "61500", { method: "ai", confidence: 0.9, source: "csv" });
    txn("2026-07-09", "a_card", -63.2, "POS 4471", "POS 4471 MISC PURCHASE", "59900", { method: "auto", source: "csv", why: { text: "No match found. Left uncategorized." } });
    txn("2026-10-14", "a_card", -144, "Lumen Design Tools", "LUMEN DESIGN TOOLS ANNUAL", "60400", { method: "ai", confidence: 0.96, source: "csv" });
    for (let m = 2; m <= 9; m++) journal(D(m, 28), "Monthly depreciation: laptop (36 months)", [["61800", 80.53], ["15900", -80.53]], { recurringId: "rec_dep" });
    data.recurring.push({ id: "rec_dep", name: "Laptop depreciation", every: "month", day: 28, memo: "Monthly depreciation: laptop (36 months)", lines: [["61800", 8053], ["15900", -8053]], next: "2026-10-28", active: true });

    if (!mirror) {
      // ---- Open work in Oct/Nov (the story)
      const nov = (d) => `2026-11-${String(d).padStart(2, "0")}`;
      // Unreviewed November activity with suggestions
      const unrev = (date, acct, dollars, payee, desc, suggestCode, conf, why, source = "mercury") => txn(date, acct, dollars, payee, desc, dollars > 0 ? "43600" : "59900", { method: "uncategorized", reviewed: false, source, suggestion: suggestCode ? { ledgerId: `l_${suggestCode}`, confidence: conf, why, by: conf >= 0.9 ? "Vendor memory" : "Claude Code" } : null });
      unrev(nov(16), "a_chk", 8200, "Northlight Co.", "NORTHLIGHT CO ACH CREDIT", "40000", 0.99, "Matches invoice #1047 to the cent.");
      unrev(nov(17), "a_card", -46.8, "Bluebird Office Supply", "BLUEBIRD OFFICE SUPPLY #22", "60900", 0.98, "Rule-like match: 7 earlier Bluebird Office charges are Office Supplies.", "csv");
      unrev(nov(18), "a_card", -129, "Framewise", "FRAMEWISE.IO ANNUAL", "60400", 0.86, "Looks like a design software subscription (annual plan).", "csv");
      unrev(nov(19), "a_card", -1286.2, "Tandem Travel", "TANDEM TRAVEL AIRFARE", "61300", 0.72, "Airline fare. Trip purpose unknown — add a memo for your accountant.", "csv");
      unrev(nov(19), "a_card", -52.4, "Corner Bistro", "CORNER BISTRO", "60800", 0.97, "You've put 31 Corner Bistro charges in Meals.", "csv");
      unrev(nov(20), "a_chk", -2400, "Ivy Okafor", "TRANSFER TO IVY OKAFOR MEMO JUNIPER", "60200", 0.94, "Paid 5 times before as Contractors. Counts toward her 1099.");
      unrev(nov(20), "a_chk", -1250, "Ridgeway Legal", "RIDGEWAY LEGAL LLP RETAINER", "60700", 0.83, "Law firm. Legal fees are Legal and Professional Fees.");
      unrev(nov(21), "a_card", -18.75, "Metro Rideshare", "METRO RIDESHARE TRIP", "61300", 0.91, "You've categorized Metro Rideshare as Travel 21 times.", "csv");
      unrev(nov(21), "a_chk", -15, "Mercury", "OUTGOING WIRE FEE", "60100", 0.95, "Bank wire fee.");
      unrev(nov(22), "a_card", -340, "Pixelmint Stock", "PIXELMINT STOCK IMAGES", null, 0, "");
      // Oct items left unreviewed (block closing October)
      const oct = txn("2026-10-23", "a_card", -212.5, "Typeset Academy", "TYPESET ACADEMY WORKSHOP", "59900", { method: "uncategorized", reviewed: false, source: "csv", suggestion: { ledgerId: "l_61500", confidence: 0.92, why: "You put an earlier Typeset Academy charge in Education and Training.", by: "Vendor memory" } });
      // AI auto-categorized to equity → task
      const eq = txn(nov(3), "a_chk", -2500, "Jordan Reyes", "TRANSFER TO J REYES PERSONAL", "33000", { method: "ai", confidence: 0.77, reviewed: false, why: { text: "Transfer to an owner. Guessed a distribution." } });
      // Duplicate Lumenet (two CSV batches)
      const dupA = data.entries.find((e) => e.payee === "Lumenet Fiber" && e.date === "2026-11-10");
      const dupB = txn("2026-11-10", "a_card", -95, "Lumenet Fiber", "LUMENET FIBER INTERNET", "61400", { method: "rule", reviewed: false, source: "csv", batchId: "b_nov2", why: { text: "Rule: Lumenet Fiber (matched 'LUMENET')", ruleId: "r_9" } });
      // Mercury changed a posted deposit
      const pal = data.entries.find((e) => e.payee === "Paloma Health" && e.date === "2026-11-07");
      // Card payments straight to the liability (Feb locked, Oct open)
      const cpFeb = data.entries.find((e) => e.date === "2026-02-20" && e.payee === "Summit Bank" && e.accountId === "a_chk");
      const cpOct = data.entries.find((e) => e.date === "2026-10-20" && e.payee === "Summit Bank" && e.accountId === "a_chk");
      const unc = data.entries.find((e) => e.payee === "POS 4471");
      const travel = data.entries.find((e) => e.payee === "Tandem Travel" && e.date === "2026-11-19");
      const t = (kind, o) => data.tasks.push({ id: `t_${data.tasks.length + 1}`, kind, status: "open", createdAt: o.createdAt || "2026-11-22", ...o });
      t("possibleDuplicate", { entryIds: [dupA.id, dupB.id], text: "Lumenet Fiber $95.00 on Nov 10 appears in two card statement imports." });
      t("cardPaymentToCardPayable", { entryIds: [cpOct.id], text: "The Oct 20 card payment went straight to Credit Cards Payable. Repoint it to Credit Card Payments in Transit so it matches the card side." });
      t("cardPaymentToCardPayable", { entryIds: [cpFeb.id], locked: true, text: "The Feb 20 card payment went straight to Credit Cards Payable in a closed month. Post a prior-period correction." });
      t("uncategorizedBalance", { entryIds: [unc.id], locked: true, text: "POS 4471 $63.20 on Jul 9 is still uncategorized in a closed month." });
      t("automatedEquityCategorization", { entryIds: [eq.id], text: "AI put a $2,500 owner transfer in Shareholder Distributions. Equity categories always need your OK." });
      t("mercuryChangedAfterPost", { entryIds: [pal.id], change: { from: 1100000, to: 1098000, field: "amount" }, text: "Mercury now shows the Nov 7 Paloma Health deposit as $10,980.00 (was $11,000.00). A $20 processing fee was withheld." });
      t("unmatchedDeposit", { entryIds: [data.entries.find((e) => e.payee === "Northlight Co." && e.date === "2026-11-16").id], invoiceNumber: 1047, text: "The $8,200.00 Northlight deposit on Nov 16 matches invoice #1047." });
      t("missingReceipt", { entryIds: [travel.id], text: "Tandem Travel $1,286.20 has no receipt. Expenses over $75 need one for your records." });
      // Accountant question on travel
      travel.comments.push({ id: "cm1", who: "Priya Shah, CPA", role: "accountant", at: "2026-11-21T15:20:00", text: "Was this the Juniper client trip? If so, tag it so I can match it to the project." });

      // Open + draft invoices
      const inv = (custId, issue, amount, desc, status) => { const cu = CUST.find((x) => x.id === custId); const i = { id: `inv_${data.nextInv}`, number: data.nextInv++, customerId: custId, issueDate: issue, dueDate: U.addDays(issue, cu.terms), status, lines: [{ desc, qty: 1, rate: c$(amount), ledgerId: "l_40000" }], payments: [], memo: "" }; data.invoices.push(i); return i; };
      // renumber so the Northlight Nov invoice is #1047
      inv("cu_bright", "2026-10-05", 7800, "Product UX sprint 2", "overdue");
      const n1047 = inv("cu_north", "2026-11-01", 8200, "Design retainer — November", "sent"); n1047.number = 1047;
      inv("cu_juniper", "2026-11-10", 14500, "Brand system, final phase", "sent");
      inv("cu_paloma", "2026-11-22", 11000, "Monthly design retainer — December", "draft");

      // Receipts (4 attached, 2 in inbox)
      const rc = (id, merchant, date, total, status, entryId, cat) => { data.receipts.push({ id, merchant, date, total: c$(total), tax: Math.round(c$(total) * 0.07), status, entryId: entryId || null, suggestedLedgerId: cat ? `l_${cat}` : null, file: `${merchant.toLowerCase().replace(/[^a-z]+/g, "-")}-${date}.jpg`, readBy: "Claude Code", candidates: [] }); const e = data.entries.find((x) => x.id === entryId); if (e) e.receiptIds.push(id); };
      rc("rc1", "Cloudline Hosting", "2026-10-12", 1200, "matched", data.entries.find((e) => e.payee === "Cloudline Hosting" && e.date === "2026-10-12")?.id, "60500");
      rc("rc2", "Lumen Design Tools", "2026-10-14", 144, "matched", data.entries.find((e) => e.payee === "Lumen Design Tools")?.id, "60400");
      rc("rc3", "Orchard Computers", "2026-02-11", 2899, "matched", data.entries.find((e) => e.payee === "Orchard Computers")?.id, "15000");
      rc("rc4", "Corner Bistro", "2026-11-05", data.entries.find((e) => e.payee === "Corner Bistro" && e.date.startsWith("2026-11"))?.amount / -100 || 64.1, "matched", data.entries.find((e) => e.payee === "Corner Bistro" && e.date.startsWith("2026-11"))?.id, "60800");
      rc("rc5", "Bluebird Office Supply", "2026-11-16", 46.8, "inbox", null, "60900");
      rc("rc6", "Corner Bistro", "2026-11-19", 44, "inbox", null, "60800");
      data.receipts.find((x) => x.id === "rc5").candidates = [data.entries.find((e) => e.payee === "Bluebird Office Supply" && e.date === "2026-11-17").id];
      data.receipts.find((x) => x.id === "rc6").candidates = [data.entries.find((e) => e.payee === "Corner Bistro" && e.date === "2026-11-19").id];

      // Payees / contractors for 1099
      data.payees.push(
        { id: "p_ivy", name: "Ivy Okafor", aliases: ["IVY OKAFOR"], entity: "individual", tinLast4: "4821", w9: true, contractor: true, email: "ivy@okafor.example" },
        { id: "p_ada", name: "Ada Contracting LLC", aliases: ["ADA CONTRACTING"], entity: "llc_single_member", tinLast4: "", w9: false, contractor: true, email: "hello@adacontracting.example" },
        { id: "p_quill", name: "Quill & Co. Inc.", aliases: ["QUILL AND CO"], entity: "corporation", tinLast4: "7710", w9: true, contractor: true, email: "" },
        { id: "p_sam", name: "Sam Patel", aliases: ["SAM PATEL"], entity: "individual", tinLast4: "", w9: false, contractor: true, email: "" },
      );

      // Tags
      data.tags.push({ id: "t_juniper", name: "Juniper project", group: "Projects", color: "var(--m-teal)" }, { id: "t_north", name: "Northlight retainer", group: "Projects", color: "var(--m-purple)" }, { id: "t_conf", name: "Conference 2026", group: "Events", color: "var(--m-orange)" });

      // Imports: card CSV statements Jan–Oct posted, Nov second half staged for review.
      for (let m = 1; m <= 10; m++) data.batches.push({ id: `b_${m}`, accountId: "a_card", kind: "card", file: `summit-2026-${String(m).padStart(2, "0")}.csv`, status: "posted", postedAt: `${D(m + 1 > 12 ? 12 : m + 1, 2)}T10:00:00`, rows: [], counts: { posted: 18 + m, duplicates: m === 4 ? 1 : 0, transfers: 1, held: 0 }, tiesOut: true });
      data.batches.push({ id: "b_nov1", accountId: "a_card", kind: "card", file: "summit-2026-11-a.csv", status: "posted", postedAt: "2026-11-12T09:10:00", rows: [], counts: { posted: 14, duplicates: 0, transfers: 0, held: 0 }, tiesOut: true });
      data.batches.push({ id: "b_nov2", accountId: "a_card", kind: "card", file: "summit-2026-11-b.csv", status: "posted", postedAt: "2026-11-22T08:40:00", rows: [], counts: { posted: 7, duplicates: 0, transfers: 0, held: 0 }, tiesOut: true });

      // Team + accountant
      data.team.push({ id: "u_owner", name: "Jordan Reyes", email: "jordan@fernhill.example", role: "owner", status: "active" }, { id: "u_cpa", name: "Priya Shah, CPA", email: "priya@ledgerwise.example", role: "accountant", status: "active" });

      // Closes and reopen history
      for (let m = 1; m <= 9; m++) data.closes.push({ id: `cl_${m}`, through: U.endOfMonth(`2026-${String(m).padStart(2, "0")}`), at: `${D(m + 1, 6)}T17:00:00`, by: "Jordan Reyes", note: "", kind: "close" });
      data.closes.splice(7, 0, { id: "cl_re", through: "2026-06-30", at: "2026-08-08T11:20:00", by: "Jordan Reyes", note: "Reclassified a July contractor payment the CPA flagged.", kind: "reopen" });
      data.closes.reverse();

      // Mercury connection
      data.mercury = { connected: true, org: "Fernhill Labs", tokenLast4: "a1b2", lastSync: "2026-11-23T09:02:00", schedulerOn: false, newSinceLast: 3,
        accounts: [{ id: "m1", name: "Mercury Checking", mask: "7730", mapsTo: "a_chk", status: "Synced" }, { id: "m2", name: "Mercury Savings", mask: "4410", mapsTo: "a_sav", status: "Synced" }, { id: "m3", name: "Mercury Credit", mask: "9032", mapsTo: null, status: "Needs mapping" }] };

      // Mercury comparison: Mercury's category for recent synced transactions
      data.entries.filter((e) => e.source === "mercury" && e.date >= "2026-10-01").forEach((e, i) => {
        e.mercury = { ledgerCode: i % 7 === 3 ? "59900" : i % 11 === 5 ? "60300" : null, method: i % 3 === 0 ? "Rule" : "Auto" };
      });

      // Audit seed
      const aud = [["2026-11-22T08:41:00", "Posted import summit-2026-11-b.csv (7 transactions)"], ["2026-11-21T16:02:00", "Priya Shah, CPA asked a question on Tandem Travel"], ["2026-11-20T10:15:00", "Created rule Lumenet Fiber"], ["2026-11-12T09:10:00", "Posted import summit-2026-11-a.csv (14 transactions)"], ["2026-10-06T17:00:00", "Closed the books through Sep 30, 2026"], ["2026-08-08T11:20:00", "Reopened the books to Jun 30, 2026 — Reclassified a July contractor payment the CPA flagged."]];
      data.audit = aud.map(([at, what], i) => ({ id: `au_s${i}`, at, who: what.startsWith("Priya") ? "Priya Shah, CPA" : "Jordan Reyes", what }));
    } else {
      // The mirror is Mercury's own view: everything reviewed, card payments booked to the liability.
      data.entries.forEach((e) => { e.reviewed = true; if (e.method !== "matched") e.method = "auto"; });
      data.mercury = { connected: false, org: "", tokenLast4: "", lastSync: null, schedulerOn: false, accounts: [], newSinceLast: 0 };
    }
    return data;
  }

  /* ------------------------------------------------------------- Demo */
  function riverbend() {
    const data = emptyData();
    const r = U.rng(11);
    const chk = { id: "d_chk", name: "Everyday Checking", kind: "checking", institution: "Ledgerline Bank", mask: "1111", source: "csv", openingDate: "2026-08-01" };
    const card = { id: "d_card", name: "Summit Rewards Card", kind: "creditCard", institution: "Summit Bank", mask: "2222", source: "csv", openingDate: "2026-08-01" };
    data.accounts.push(chk, card); addAccountLedger(data, chk); addAccountLedger(data, card);
    const { txn, journal } = builder(data);
    journal("2026-08-01", "Opening balances", [["1101", 24000], ["2101", -800], ["80100", -23200]], { kind: "opening" });
    data.rules.push(
      { id: "dr1", name: "Northwind Cloud", contains: ["NORTHWIND CLOUD"], direction: "out", ledgerId: "l_60400", priority: 1, enabled: true, hits: 4, lastApplied: "2026-11-05" },
      { id: "dr2", name: "Corner Bistro", contains: ["CORNER BISTRO"], direction: "out", ledgerId: "l_60800", priority: 2, enabled: true, hits: 9, lastApplied: "2026-11-18" },
      { id: "dr3", name: "Bluebird Office Supply", contains: ["BLUEBIRD OFFICE"], direction: "out", ledgerId: "l_60900", priority: 3, enabled: true, hits: 3, lastApplied: "2026-10-17" });
    for (const m of [8, 9, 10, 11]) {
      const D = (d) => `2026-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const rev = m === 11;
      txn(D(6), "d_chk", 7400 + Math.round(r() * 1200), "Alder & Pine", "ALDER AND PINE ACH", "40000", { method: rev ? "uncategorized" : "manual", reviewed: !rev, source: "csv" });
      txn(D(5), "d_card", -89, "Northwind Cloud", "NORTHWIND CLOUD", "60400", { method: "rule", reviewed: !rev, source: "csv" });
      txn(D(18), "d_card", -Math.round(40 + r() * 70), "Corner Bistro", "CORNER BISTRO", "60800", { method: "rule", reviewed: !rev, source: "csv" });
      txn(D(1), "d_chk", -1800, "Kiln Street Studios", "KILN STREET RENT", "61000", { method: "manual", reviewed: !rev, source: "csv" });
      if (m < 11) { txn(D(20), "d_chk", -600, "Summit Bank", "SUMMIT CARD PAYMENT", "19300", { method: "matched", transferId: `dt${m}`, source: "csv" }); txn(D(21), "d_card", 600, "Summit Bank", "PAYMENT THANK YOU", "19300", { method: "matched", transferId: `dt${m}`, source: "csv" }); }
    }
    data.receipts.push({ id: "drc1", merchant: "Corner Bistro", date: "2026-11-18", total: 5240, tax: 360, status: "inbox", entryId: null, suggestedLedgerId: "l_60800", file: "bistro.jpg", readBy: "Claude Code", candidates: [] });
    return data;
  }

  /* ------------------------------------------------------------- API */
  function companyRecord(o) {
    return { id: o.id, name: o.name, kind: o.kind || "working", legalName: o.legalName || o.name, dba: o.dba || "", structure: o.structure || "", taxClass: o.taxClass || "unknown",
      ein: o.ein || "", formationState: o.formationState || "", formedOn: o.formedOn || "", states: o.states || [], naics: o.naics || "", address: o.address || "",
      booksStart: o.booksStart || "2026-01-01", closedThrough: o.closedThrough || null, taxesFiledThrough: o.taxesFiledThrough || null, method: "cash",
      onboardedAt: o.onboardedAt || null, createdAt: o.createdAt || "2026-11-23", a: o.a || "#73c1ae", b: o.b || "#a070a6" };
  }

  function build() {
    const fern = companyRecord({ id: "co_fern", name: "Fernhill Labs", legalName: "Fernhill Labs, Inc.", structure: "corporation", taxClass: "s_corp_1120s", ein: "••-•••4417",
      formationState: "California", formedOn: "2021-03-04", states: ["California"], naics: "541430", address: "210 Alder Street, Suite 4, Oakland, CA 94607",
      booksStart: "2026-01-01", closedThrough: "2026-09-30", taxesFiledThrough: "2025-12-31", onboardedAt: "2026-11-21", a: "#ee7bb3", b: "#73c1ae" });
    const mirror = companyRecord({ ...fern, id: "co_fern_m", name: "Fernhill Labs", kind: "mirror", a: "#469dbb", b: "#a070a6" });
    return {
      v: 3, activeId: "co_fern", demoMode: false,
      user: { name: "Jordan Reyes", email: "jordan@fernhill.example", initials: "JR" },
      prefs: { mode: "night", density: "comfortable", motion: "full", celebrate: "full", startScreen: "today" },
      companies: [fern, mirror],
      data: { co_fern: fernhill(), co_fern_m: fernhill({ mirror: true }) },
      ai: {
        providers: [
          { id: "claude-code", group: "local", name: "Claude Code", plan: "your Claude subscription", status: "Connected", version: "2.4.1", on: true, caps: ["pdf", "image", "usage"], model: "claude-opus-5-5", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], hint: "Run `claude` once in Terminal and sign in.", sendsTo: "Anthropic" },
          { id: "codex", group: "local", name: "Codex", plan: "your ChatGPT plan", status: "Installed — not signed in", version: "0.98.0", on: false, caps: ["image"], hint: "Run `codex login` in Terminal.", sendsTo: "OpenAI" },
          { id: "gemini-cli", group: "local", name: "Gemini CLI", plan: "", status: "Detected — not supported yet", on: false, caps: [], hint: "Google replaced Gemini CLI with Antigravity CLI.", sendsTo: "Google" },
          { id: "anthropic", group: "api", name: "Anthropic API", status: "Key needed", on: false, caps: ["pdf", "image", "usage"], keyLast4: "", model: "claude-opus-5-5", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"], sendsTo: "Anthropic" },
          { id: "openai", group: "api", name: "OpenAI API", status: "Key needed", on: false, caps: ["pdf", "image", "usage"], keyLast4: "", model: "gpt-5", models: ["gpt-5", "gpt-5-mini"], sendsTo: "OpenAI" },
        ],
        tasks: { default: "claude-code", statements: null, receipts: null, categories: null, ask: null },
        automation: { level: "suggest", threshold: 95, vendorMemory: true, neverAutoBalanceSheet: true, anomalyAlerts: true, ask: true, explain: true, learnFromEdits: true },
        runs: [
          { at: "2026-11-22T08:39:00", provider: "claude-code", task: "Reading statements", tokensIn: 18200, tokensOut: 2100, cost: null, ok: true, ms: 9400 },
          { at: "2026-11-21T14:02:00", provider: "claude-code", task: "Reading receipts", tokensIn: 6100, tokensOut: 540, cost: null, ok: true, ms: 4200 },
          { at: "2026-11-21T14:01:00", provider: "claude-code", task: "Reading receipts", tokensIn: 5900, tokensOut: 510, cost: null, ok: true, ms: 3900 },
          { at: "2026-11-20T10:11:00", provider: "claude-code", task: "Suggesting categories", tokensIn: 9400, tokensOut: 880, cost: null, ok: true, ms: 5100 },
          { at: "2026-11-12T09:08:00", provider: "claude-code", task: "Reading statements", tokensIn: 17100, tokensOut: 1960, cost: null, ok: false, ms: 30000 },
        ],
        accuracy: { reviewed: 412, accepted: 389, edited: 23 },
      },
    };
  }

  function blankCompany({ name, booksStart = "2026-01-01", taxClass = "unknown" }) {
    const id = U.uid("co");
    const company = companyRecord({ id, name, booksStart, taxClass, legalName: name, onboardedAt: null, a: "#eba93d", b: "#ee7bb3" });
    company.onboardingStep = 2;
    return { company, data: emptyData() };
  }
  function demoCompany() {
    const company = companyRecord({ id: "co_demo", name: "Riverbend Studio", kind: "demo", legalName: "Riverbend Studio LLC", structure: "llc_multi_member", taxClass: "s_corp_1120s", ein: "00-0000000",
      formationState: "Oregon", naics: "541430", address: "1 Example Way, Portland, OR 97201", booksStart: "2026-08-01", onboardedAt: "2026-11-23", a: "#469dbb", b: "#73c1ae" });
    return { company, data: riverbend() };
  }

  MB.seed = { build, blankCompany, demoCompany, addAccountLedger, emptyData };
})();
