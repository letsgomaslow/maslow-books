import { screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { STYLE_STORAGE_KEY } from "../src/components/shell/style";
import { GLOSSARY, glossaryEntry } from "../src/help/glossary";
import { findRetiredWords } from "../src/help/retired";
import { OWNER_PAGES } from "./fixtures/owner-pages";
import { renderInShell, stubLayout } from "./helpers";

describe("findRetiredWords", () => {
  it("finds retired words, case-insensitively, as whole words", () => {
    expect(findRetiredWords("Open the Ledger")).toEqual(["ledger"]);
    expect(findRetiredWords("Reconciliation is done")).toEqual(["reconciliation"]);
    expect(findRetiredWords("Ledgerly")).toEqual([]); // whole words only
    expect(findRetiredWords("Three ledgers")).toEqual(["ledgers"]); // plurals are named (R10)
  });
  it("allows credit card and debit card", () => {
    expect(findRetiredWords("Credit card ••4410 and a debit card")).toEqual([]);
    expect(findRetiredWords("Credit Cards Payable")).toEqual([]);
    expect(findRetiredWords("Debit 45.00")).toEqual(["debit"]);
  });
  it("matches Post and Pull only in the retired phrases", () => {
    expect(findRetiredWords("Post office")).toEqual([]);
    expect(findRetiredWords("Post correcting entry")).toContain("post correcting entry");
    expect(findRetiredWords("Pull again")).toEqual(["pull again"]);
    expect(findRetiredWords("Pull the latest")).toEqual([]);
  });
  it("keeps bare close, held, account, review; retires their phrases (R1)", () => {
    expect(findRetiredWords("Close the dialog. Held for later. Your account. Review it.")).toEqual([]);
    expect(findRetiredWords("2 rows are in a closed period")).toEqual(["closed period"]);
    expect(findRetiredWords("This batch is in review")).toEqual(["in review"]);
  });
  it("matches phrases across line breaks and non-breaking spaces", () => {
    expect(findRetiredWords("Opening\n  balance")).toEqual(["opening balance"]);
    expect(findRetiredWords("Chart of accounts")).toEqual(["chart of accounts"]);
  });
  it("no owner screen says Send to my CPA: the phrase is retired, and Year end and Help are among the pages scanned", () => {
    expect(findRetiredWords("Send to my CPA")).toEqual(["send to my cpa"]);
    expect(findRetiredWords("Send to your accountant")).toEqual([]);
    // Every owner page is scanned for retired words below, so this phrase is checked on each of them.
    const paths = OWNER_PAGES.map((p) => p.path);
    expect(paths).toContain("/taxes/year-end");
    expect(paths).toContain("/help");
  });
  it("matches TIN only in capitals", () => {
    expect(findRetiredWords("Enter the TIN")).toEqual(["tin"]);
    expect(findRetiredWords("a tin of paint")).toEqual([]);
  });
  it("leaves Equity, Liability and Assets alone", () => {
    expect(findRetiredWords("Equity, Liability, Assets")).toEqual([]);
  });
  it("returns each word found once, in the order it appears, preferring the longest phrase", () => {
    expect(findRetiredWords("Journal entries and a journal entry")).toEqual(["journal entries", "journal entry"]);
    expect(findRetiredWords("Opening balance, opening balance")).toEqual(["opening balance"]);
    expect(findRetiredWords("Reconcile the unreconciled")).toEqual(["reconcile", "unreconciled"]);
  });
});

describe("GLOSSARY", () => {
  it("every glossary id is unique and every seeAlso exists", () => {
    const ids = GLOSSARY.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of GLOSSARY) {
      expect(e.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const see of e.seeAlso ?? []) expect(ids).toContain(see);
    }
  });
  it("lists retired words in lower case, each once", () => {
    const retired = GLOSSARY.flatMap((e) => e.retired ?? []);
    for (const w of retired) expect(w).toBe(w.toLowerCase());
    expect(new Set(retired).size).toBe(retired.length);
  });
  it("finds an entry by id, and throws on an unknown one", () => {
    expect(glossaryEntry("category").term).toBe("Category");
    expect(() => glossaryEntry("nope")).toThrow(/nope/);
  });
  it("reads the 1099 threshold from its argument", () => {
    const { meaning } = glossaryEntry("1099");
    expect(typeof meaning).toBe("function");
    if (typeof meaning !== "function") return;
    expect(meaning({ necThreshold: "$2,000", year: 2026 })).toBe(
      "The form you send a contractor you paid $2,000 or more in 2026",
    );
  });
});

/** The accountant's screens keep accounting words (spec §5.3); the guard never visits them. */
const ACCOUNTANT = [
  "/journal-entries",
  "/reports/general-ledger",
  "/reports/trial-balance",
  "/reports/prior-period-corrections",
  "/taxes/mapping",
];

/**
 * Stored text the guard never visits (spec §5.3, "Text core has already saved"): the To fix history tabs show task
 * titles saved before the words changed. Start-up refreshes the titles of open tasks only, so resolved and dismissed
 * rows keep the words they were saved with. The guard checks the Open tab; these two stay exempt.
 */
const EXEMPT_STORED_TEXT = ["/cleanup-tasks?status=resolved", "/cleanup-tasks?status=dismissed"];

/**
 * Retired words each owner page still shows today, keyed by the page's path (a concrete URL, so the import review
 * is `/import/b-1`). Entries only ever shrink (ruling R8): each words task removes the words it fixed and deletes
 * routes left empty, and never adds a word or a route. Task 16 asserts this is empty.
 */
const STILL_TO_FIX: Record<string, string[]> = {};

/** A bare "OFX" once bracketed text ("(.qbo, .qfx, .ofx)") is removed (Task 11 Step 3b's rule). */
const bareOfx = (text: string): boolean => /\bOFX\b/i.test(text.replace(/\([^)]*\)/g, ""));

/** Skipped: the CPA's own words (`data-cpa-word`), hidden parts, and the test harness's location readout. */
const SKIP = "[data-cpa-word], [hidden], [data-testid='location']";
const ATTRIBUTES = ["aria-label", "title", "placeholder"];

/** The text of every text node under `root`, plus `aria-label`, `title` and `placeholder`, outside `SKIP`. */
function visibleWords(root: Element): string[] {
  const words: string[] = [];
  const walk = (el: Element): void => {
    if (el.matches(SKIP)) return;
    for (const name of ATTRIBUTES) {
      const value = el.getAttribute(name);
      if (value) words.push(value);
    }
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) words.push(node.textContent);
      else if (node instanceof Element) walk(node);
    }
  };
  walk(root);
  return words;
}

describe("the plain-words guard", () => {
  it("has nothing left to fix", () => {
    expect(STILL_TO_FIX).toEqual({});
  });
  it("covers no accountant screen", () => {
    expect(OWNER_PAGES.map((p) => p.path).filter((p) => ACCOUNTANT.includes(p))).toEqual([]);
  });
  it("leaves the To fix history tabs (resolved and dismissed rows) exempt, and checks its Open tab", () => {
    const paths = OWNER_PAGES.map((p) => p.path);
    expect(paths).toContain("/cleanup-tasks");
    expect(paths.filter((p) => EXEMPT_STORED_TEXT.includes(p))).toEqual([]);
  });
  it("lists only owner pages in STILL_TO_FIX, with words sorted", () => {
    const paths = OWNER_PAGES.map((p) => p.path);
    for (const [path, words] of Object.entries(STILL_TO_FIX)) {
      expect(paths).toContain(path);
      expect(words).toEqual([...words].sort());
    }
  });
});

// Long lists are virtualized and jsdom has no layout: give every page room to render its rows.
let restoreLayout: () => void = () => {};
beforeAll(() => {
  restoreLayout = stubLayout({ clientHeight: 720, clientWidth: 1200, scrollHeight: 36 * 8 });
});
afterAll(() => restoreLayout());

describe("the guard and Classic (R7)", () => {
  it("checks Coach only: Classic's sidebar shows accounting names, so each page is scanned in Coach", async () => {
    // Classic puts the accounting name first on purpose: the same page in Classic would fail the scan.
    localStorage.setItem(STYLE_STORAGE_KEY, "classic");
    const page = OWNER_PAGES.find((p) => p.path === "/");
    if (!page) throw new Error("no Home page in OWNER_PAGES");
    const { queryClient } = renderInShell(page.path, page.routes(), page.screens);
    await screen.findByRole("navigation", { name: "Books" });
    // Classic Home is the 2026-11-27 dashboard (D3, F4), not Coach's letter: wait for its Cash card.
    await screen.findByRole("region", { name: "Cash" }, { timeout: 4000 });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0), { timeout: 4000 });
    const found = visibleWords(document.body).flatMap(findRetiredWords);
    expect(found).toContain("chart of accounts");
    expect(found).toContain("journal entries");
  });
});

describe.each(OWNER_PAGES)("$path speaks plainly", (page) => {
  // The guard checks Coach (R7): Classic shows accounting names first on purpose.
  beforeEach(() => localStorage.setItem(STYLE_STORAGE_KEY, "coach"));
  it("shows no retired word beyond its allowlist, and every word on it", async () => {
    const routes = page.routes();
    const { calls, queryClient } = renderInShell(page.path, routes, page.screens);
    // A whole page mounts with its shell: allow for a busy machine running the suite in parallel.
    await screen.findAllByText(page.ready, { exact: false }, { timeout: 5000 });
    await waitFor(() => expect(queryClient.isFetching()).toBe(0), { timeout: 5000 });
    // The chrome scanned is Coach's: no Classic frame and no Books sidebar (onboarding has no tabs to look for).
    expect(document.querySelector(".mb-app")).not.toBeNull();
    expect(document.querySelector(".mb-app--classic")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Books" })).toBeNull();
    // Every read the page made had an answer: a missing route shows an error, not the page.
    const keys = Object.keys(routes).map((k) => k.split("?")[0]);
    const unanswered = calls.filter((c) => c.method === "GET" && !keys.includes(`GET ${c.path}`));
    const words = visibleWords(document.body);
    const found = new Set(words.flatMap(findRetiredWords));
    // The import pages never say "OFX" on its own; only in brackets after the plain words. Help is not checked: the
    // glossary's accountant word "OFX / Web Connect file" is meant to say it.
    if (page.path.startsWith("/import")) expect(words.filter(bareOfx)).toEqual([]);
    const allowed = STILL_TO_FIX[page.path] ?? [];
    const retired = [...found].filter((w) => !allowed.includes(w)).sort();
    // A word fixed but left on the allowlist fails too, so the list only ever shrinks to what is still there.
    const fixed = allowed.filter((w) => !found.has(w));
    expect({ unanswered: unanswered.map((c) => c.path), retired, fixed }).toEqual({
      unanswered: [],
      retired: [],
      fixed: [],
    });
  });
});
