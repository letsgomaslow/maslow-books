import { describe, expect, test } from "vitest";
import type { NeedsYouItem } from "../src/api/types";
import { bankWindow, comparedInWindow, homeChecks, letterState } from "../src/screens/home/letterState";

const TODAY = "2026-11-28";
const FRESH = "2026-11-27";

const SYNC_PROBLEM: NeedsYouItem = {
  kind: "syncProblem",
  code: "UNAUTHORIZED",
  message: "Mercury refused the token",
  fix: "replaceToken",
  mercuryAccountId: null,
};
const AI_NOTE: NeedsYouItem = { kind: "aiNote", code: "RATE_LIMITED" };
const CPA_READY: NeedsYouItem = { kind: "cpaReady", taxYear: 2025, stepsLeft: 3 };
const READY: NeedsYouItem = { kind: "readyToLock", month: "2026-10", through: "2026-10-31" };
const TO_FIX: NeedsYouItem = {
  kind: "toFix",
  taskId: "t-1",
  taskKind: "duplicate",
  title: "One card payment looks recorded twice",
  journalEntryId: null,
  ledgerId: null,
  periodDate: null,
  priorPeriod: false,
};
const NEEDS_CATEGORY: NeedsYouItem = { kind: "needsCategory", total: 4, groups: [] };

const input = (over: Partial<Parameters<typeof letterState>[0]> = {}) => ({
  items: [],
  newestDataAt: FRESH,
  today: TODAY,
  checks: [],
  ...over,
});

describe("letterState", () => {
  test("a sync problem beats everything", () => {
    const state = letterState(input({ items: [TO_FIX, READY, SYNC_PROBLEM] }));
    expect(state.kind).toBe("cantTell");
  });

  test("data 8 days old says can't tell, 7 days old does not", () => {
    const old = letterState(input({ newestDataAt: "2026-11-20" }));
    expect(old.kind).toBe("cantTell");
    if (old.kind === "cantTell") expect(old.missing).toContain("Nov 20");
    expect(letterState(input({ newestDataAt: "2026-11-21" })).kind).not.toBe("cantTell");
  });

  test("no data at all says can't tell", () => {
    const state = letterState(input({ newestDataAt: null }));
    expect(state.kind).toBe("cantTell");
    if (state.kind === "cantTell") expect(state.missing).toMatch(/connect|upload/i);
  });

  test("the first action item wins over readyToLock", () => {
    const state = letterState(input({ items: [AI_NOTE, READY, NEEDS_CATEGORY, TO_FIX] }));
    expect(state).toEqual({ kind: "oneThing", item: NEEDS_CATEGORY });
  });

  test("readyToLock alone, or with only aiNote and cpaReady, is ready to wrap up", () => {
    expect(letterState(input({ items: [READY] }))).toEqual({ kind: "readyToWrapUp", month: "2026-10" });
    expect(letterState(input({ items: [AI_NOTE, READY, CPA_READY] }))).toEqual({
      kind: "readyToWrapUp",
      month: "2026-10",
    });
  });

  test("all clear lists only checks that ran", () => {
    const checks = [
      { label: "Checking synced today at 7:42 AM", ran: true },
      { label: "Your books match the bank through Oct 31, 2026", ran: false },
      { label: "October is locked", ran: true },
    ];
    expect(letterState(input({ items: [AI_NOTE, CPA_READY], checks }))).toEqual({
      kind: "allClear",
      checks: ["Checking synced today at 7:42 AM", "October is locked"],
    });
  });
});

describe("the bank-match claim (ruling R26)", () => {
  const facts = (over: Partial<Parameters<typeof homeChecks>[0]> = {}) => ({
    lastOkAt: null,
    mercuryNames: [],
    mercurySourceIds: new Set<string>(),
    accounts: [],
    now: new Date("2026-11-28T12:00:00"),
    today: TODAY,
    closeDate: null,
    booksStartDate: "2026-01-01",
    match: { bankMismatch: 0, noStatement: 0 },
    compared: true,
    ...over,
  });
  const claim = (over: Partial<Parameters<typeof homeChecks>[0]> = {}) =>
    homeChecks(facts(over)).find((c) => c.label.startsWith("Your books match"))?.ran;

  test("the window runs after the lock (or from the books' start) through last month's end, and is null when empty", () => {
    expect(bankWindow({ today: TODAY, closeDate: null, booksStartDate: "2026-01-01" })).toEqual({
      after: null,
      through: "2026-10-31",
    });
    expect(bankWindow({ today: TODAY, closeDate: "2026-08-31", booksStartDate: "2026-01-01" })).toEqual({
      after: "2026-08-31",
      through: "2026-10-31",
    });
    expect(bankWindow({ today: TODAY, closeDate: "2026-10-31", booksStartDate: "2026-01-01" })).toBeNull();
    expect(bankWindow({ today: TODAY, closeDate: null, booksStartDate: "2026-11-01" })).toBeNull();
  });

  test("only a ready or matched period inside the window is a comparison: 0 of 0 compares nothing", () => {
    const window = { after: "2026-08-31", through: "2026-10-31" };
    const p = (endDate: string, status: "ready" | "reconciled" | "nothingToReconcile" | "stale") => ({
      endDate,
      status,
    });
    expect(
      comparedInWindow([p("2026-09-30", "nothingToReconcile"), p("2026-10-31", "nothingToReconcile")], window),
    ).toBe(false);
    expect(comparedInWindow([], window)).toBe(false);
    expect(comparedInWindow([p("2026-10-31", "ready")], window)).toBe(true);
    expect(comparedInWindow([p("2026-10-15", "reconciled")], window)).toBe(true);
    expect(comparedInWindow([p("2026-10-31", "stale")], window)).toBe(false);
    // Before the lock, or after last month: outside the window.
    expect(comparedInWindow([p("2026-08-31", "ready"), p("2026-11-26", "ready")], window)).toBe(false);
  });

  test("the claim needs a window, nothing off or missing, and a real comparison", () => {
    expect(claim()).toBe(true);
    expect(claim({ compared: false })).toBe(false);
    expect(claim({ match: { bankMismatch: 1, noStatement: 0 } })).toBe(false);
    expect(claim({ match: { bankMismatch: 0, noStatement: 2 } })).toBe(false);
    expect(claim({ match: null })).toBe(false);
    expect(claim({ closeDate: "2026-10-31" })).toBe(false);
    expect(claim({ booksStartDate: "2026-11-01" })).toBe(false);
  });
});
