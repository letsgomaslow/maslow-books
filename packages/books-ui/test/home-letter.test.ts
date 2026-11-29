import { describe, expect, test } from "vitest";
import type { NeedsYouItem } from "../src/api/types";
import { letterState } from "../src/screens/home/letterState";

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
