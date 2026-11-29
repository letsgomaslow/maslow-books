import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ContractorSummary, ContractorsScreen, GLOSSARY, glossaryEntry, HelpScreen } from "../src/index";
import { defaultRoutes, renderInShell, requestedUrls, WORKING } from "./helpers";

const co = `/api/companies/${WORKING.id}`;

/** The year's 1099 threshold, as core reports it: the Help page types no dollar figure of its own. */
const contractors = (thresholdCents: string): ContractorSummary => ({
  taxYear: 2026,
  thresholdCents,
  thresholdSource: "https://www.irs.gov/",
  thresholdNote: null,
  dueDate: "2027-01-31",
  dueSource: "https://www.irs.gov/",
  dueNote: null,
  rows: [],
});

function renderHelp(path = "/help", thresholdCents = "200000") {
  return renderInShell(path, { ...defaultRoutes(), [`GET ${co}/contractors`]: contractors(thresholdCents) }, [
    { path: "help", element: <HelpScreen /> },
  ]);
}

describe("Help", () => {
  it("shows the four sections in order", async () => {
    renderHelp();
    expect(await screen.findByRole("heading", { level: 1, name: "Help" })).toBeInTheDocument();
    expect(screen.getByText("How Maslow Books works, in plain words.")).toBeInTheDocument();
    const main = screen.getByRole("main");
    const sections = within(main)
      .getAllByRole("heading", { level: 2 })
      .map((h) => ({ name: h.textContent, id: h.closest("section")?.id }));
    expect(sections).toEqual([
      { name: "What do I do each month?", id: "each-month" },
      { name: "At tax time", id: "tax-time" },
      { name: "Words we use", id: "words" },
      { name: "If something looks wrong", id: "something-wrong" },
    ]);
    const contents = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(contents.map((a) => a.getAttribute("href"))).toEqual([
      "/help#each-month",
      "/help#tax-time",
      "/help#words",
      "/help#something-wrong",
    ]);
  });

  it("lists every glossary term with its meaning", async () => {
    renderHelp();
    await screen.findByRole("heading", { level: 1, name: "Help" });
    const words = document.getElementById("words");
    if (!words) throw new Error("no Words we use section");
    const entries = [...words.querySelectorAll("li[id^='words-']")];
    expect(entries.map((e) => e.id)).toEqual(GLOSSARY.map((e) => `words-${e.id}`));
    const category = within(document.getElementById("words-category") as HTMLElement);
    expect(category.getByRole("heading", { name: "Category" })).toBeInTheDocument();
    expect(category.getByText(/The bucket a transaction is sorted into/)).toBeInTheDocument();
    // An entry with no CPA word says nothing about one.
    expect(
      within(document.getElementById("words-sync") as HTMLElement).queryByText(/Your CPA may call this/),
    ).toBeNull();
  });

  it("marks the CPA's word so the guard skips it", async () => {
    renderHelp();
    await screen.findByRole("heading", { level: 1, name: "Help" });
    const withCpaWord = GLOSSARY.filter((e) => e.cpaWord);
    expect(withCpaWord.length).toBeGreaterThan(0);
    for (const entry of withCpaWord) {
      const li = document.getElementById(`words-${entry.id}`) as HTMLElement;
      expect(li).toHaveTextContent(`Your CPA may call this: ${entry.cpaWord}.`);
      const marked = [...li.querySelectorAll("[data-cpa-word]")].map((n) => n.textContent);
      expect(marked).toEqual([entry.cpaWord]);
    }
  });

  it("Help lists Wrap up and links it to Lock", async () => {
    renderHelp();
    await screen.findByRole("heading", { level: 1, name: "Help" });
    const wrap = within(document.getElementById("words-wrap-up") as HTMLElement);
    expect(wrap.getByRole("heading", { name: "Wrap up" })).toBeInTheDocument();
    expect(
      wrap.getByText("The monthly job: check against the bank, answer what's left, then lock the month."),
    ).toBeInTheDocument();
    expect(glossaryEntry("wrap-up").seeAlso).toEqual(["lock"]);
    expect(glossaryEntry("wrap-up").retired).toBeUndefined();
  });

  it("points at Questions, Wrap up and Money, never the retired nav (R25)", async () => {
    renderHelp();
    await screen.findByRole("heading", { level: 1, name: "Help" });
    const month = within(document.getElementById("each-month") as HTMLElement);
    expect(month.getByText(/^On Questions, approve what's waiting for your OK/)).toBeInTheDocument();
    expect(month.getByText(/lock it \(Questions → Wrap up a month\)\.$/)).toBeInTheDocument();
    const wrong = within(document.getElementById("something-wrong") as HTMLElement);
    expect(
      wrong.getByText(
        /^Open Check against the bank: it's the first step of Wrap up \(on Questions\), and it's on Money → Accounts too\./,
      ),
    ).toBeInTheDocument();
    const main = screen.getByRole("main").textContent ?? "";
    expect(main).not.toMatch(/On Home|Month end →|Lock a month\)/);
    // The words keep their meaning and their anchors; only the pointer moved.
    const needs = document.getElementById("words-needs-you") as HTMLElement;
    expect(needs).toHaveTextContent("The list on Questions of things waiting for a decision from you");
    expect(glossaryEntry("needs-you").seeAlso).toEqual(["waiting-for-your-ok", "to-fix"]);
  });

  it("reads the 1099 threshold from the API", async () => {
    renderHelp("/help", "200000");
    expect(await screen.findByText(/anyone you paid \$2,000 or more for work may need a 1099/)).toBeInTheDocument();
    expect(within(document.getElementById("words-1099") as HTMLElement).getByText(/paid \$2,000 or more/)).toBeTruthy();
  });

  it("follows the API's threshold, not a number of its own", async () => {
    renderHelp("/help", "260000");
    expect(await screen.findByText(/anyone you paid \$2,600 or more/)).toBeInTheDocument();
    expect(screen.queryByText(/\$2,000/)).toBeNull();
  });

  it("scrolls to the word a popover links to and focuses its heading", async () => {
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    renderHelp("/help#words-category");
    const heading = await screen.findByRole("heading", { level: 3, name: "Category" });
    await vi.waitFor(() => expect(heading).toHaveFocus());
    expect(scroll).toHaveBeenCalled();
    expect(scroll.mock.contexts.at(-1)).toBe(document.getElementById("words-category"));
    scroll.mockRestore();
  });
});

/** Sets the clock (only `Date`, so timers and promises still run). */
const clockAt = (iso: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(`${iso}T12:00:00`) });
afterEach(() => vi.useRealTimers());

describe("the year beside the 1099 threshold", () => {
  it.each([
    ["2026-11-27", 2026, "200000", "2,000"],
    ["2027-05-01", 2027, "250000", "2,500"],
  ])("on %s, Help says %i with the API's $%s", async (today, year, cents, dollars) => {
    clockAt(today);
    renderHelp("/help", cents);
    const step = `Check 1099 contractors: anyone you paid $${dollars} or more for work may need a 1099.`;
    expect(await screen.findByText(step)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`Return filed for ${year}\\)`))).toBeInTheDocument();
    const entry = within(document.getElementById("words-1099") as HTMLElement);
    expect(
      entry.getByText(`The form you send a contractor you paid $${dollars} or more in ${year}.`),
    ).toBeInTheDocument();
  });

  it("reads well while the threshold has not arrived", async () => {
    clockAt("2027-05-01");
    renderInShell("/help", { ...defaultRoutes() }, [{ path: "help", element: <HelpScreen /> }]);
    const entry = within(
      await screen.findByText("1099", { selector: "h3" }).then((h) => h.closest("li") as HTMLElement),
    );
    expect(
      entry.getByText("The form you send a contractor you paid the IRS limit or more in 2027."),
    ).toBeInTheDocument();
  });
});

describe("the ? on 1099 contractors", () => {
  it("explains 1099 with the threshold the API reports", async () => {
    clockAt("2026-11-27");
    const user = userEvent.setup();
    renderInShell(
      "/taxes/contractors?year=2026",
      {
        ...defaultRoutes(),
        [`GET ${co}/contractors`]: contractors("200000"),
        [`GET ${co}/payees`]: [],
      },
      [{ path: "taxes/contractors", element: <ContractorsScreen today="2026-11-23" /> }],
    );
    await user.click(await screen.findByRole("button", { name: "What does 1099 mean?" }));
    expect(await screen.findByText("The form you send a contractor you paid $2,000 or more in 2026")).toBeVisible();
    expect(screen.getByRole("link", { name: "More in Help" })).toHaveAttribute("href", "/help#words-1099");
  });
  it("speaks of the page's year, not the clock's", async () => {
    clockAt("2026-11-27");
    const user = userEvent.setup();
    const { fetch } = renderInShell(
      "/taxes/contractors?year=2025",
      {
        ...defaultRoutes(),
        [`GET ${co}/contractors`]: { ...contractors("60000"), taxYear: 2025 },
        [`GET ${co}/payees`]: [],
      },
      [{ path: "taxes/contractors", element: <ContractorsScreen today="2026-11-23" /> }],
    );
    await user.click(await screen.findByRole("button", { name: "What does 1099 mean?" }));
    expect(await screen.findByText("The form you send a contractor you paid $600 or more in 2025")).toBeVisible();
    const asked = requestedUrls(fetch).filter((u) => u.includes("/contractors"));
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((u) => u.includes("year=2025"))).toBe(true);
  });
});
