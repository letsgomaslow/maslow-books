import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { describe, expect, test } from "vitest";
import { Checklist, type CoachChecklistState } from "../src/components/coach/Checklist";
import { CtaCard } from "../src/components/coach/CtaCard";
import { FigureTile } from "../src/components/coach/FigureTile";
import { Fold } from "../src/components/coach/Fold";
import { Badge, Button } from "../src/index";

describe("the Coach parts", () => {
  test("a checklist tick always carries a word", () => {
    render(
      <Checklist
        items={[
          { state: "done", title: "Bank connected" },
          { state: "needsYou", title: "Answer two questions" },
          { state: "notYet", title: "Lock the month" },
        ]}
      />,
    );
    for (const mark of ["✓", "!", "…"]) expect(screen.getByText(mark)).toBeVisible();
    for (const word of ["Done", "Needs you", "Not yet"]) {
      const el = screen.getByText(word);
      expect(el.closest("[aria-hidden='true']")).toBeNull();
    }
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  test("a CTA card is one link to its target", () => {
    render(
      <MemoryRouter>
        <CtaCard to="/questions" title="Two questions" text="Quick answers" go="Start" />
      </MemoryRouter>,
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toMatch(/\/questions$/);
    expect(links[0]).toHaveTextContent("Two questions");
    expect(links[0]).toHaveTextContent("Start");
  });

  test("Fold starts closed and opens on its summary", async () => {
    const { container } = render(
      <Fold title="Trial balance" term="Trial balance">
        <p>Inside</p>
      </Fold>,
    );
    const details = container.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.hasAttribute("open")).toBe(false);
    const summary = container.querySelector("summary");
    expect(summary).not.toBeNull();
    if (summary) await userEvent.click(summary);
    expect(details?.hasAttribute("open")).toBe(true);
  });

  test("FigureTile shows the plain label first and the term under it", () => {
    const { container } = render(<FigureTile label="Money in" value="$1,200" term="Revenue" />);
    const text = (container.querySelector(".mb-figure")?.textContent ?? "").replace(/\s+/g, " ");
    expect(text.indexOf("Money in")).toBeGreaterThanOrEqual(0);
    expect(text.indexOf("Money in")).toBeLessThan(text.indexOf("$1,200"));
    expect(text.indexOf("$1,200")).toBeLessThan(text.indexOf("Revenue"));
  });

  test("Button lg and Badge count get their classes", () => {
    render(
      <>
        <Button size="lg">Go</Button>
        <Badge tone="count">3</Badge>
      </>,
    );
    expect(screen.getByRole("button", { name: "Go" })).toHaveClass("mb-button--lg");
    expect(screen.getByText("3")).toHaveClass("mb-badge--count");
  });
});

describe("Checklist ticks", () => {
  test("a checklist tick animates only when it changes to done", () => {
    const items = (second: "needsYou" | "done") => [
      { id: "a", state: "done" as const, title: "Bank connected" },
      { id: "b", state: second, title: "Answer two questions" },
      { id: "c", state: "notYet" as const, title: "Lock the month" },
    ];
    const { container, rerender } = render(<Checklist items={items("needsYou")} />);
    const flagged = () => [...container.querySelectorAll("[data-just-done]")].map((el) => el.textContent);
    expect(flagged()).toEqual([]);
    rerender(<Checklist items={items("done")} />);
    expect(flagged()).toHaveLength(1);
    expect(flagged()[0]).toContain("Answer two questions");
    // A re-render with nothing changed keeps that item as it was; the item that was already done never animates.
    rerender(<Checklist items={items("done")} />);
    expect(flagged()).toHaveLength(1);
  });

  test("without ids the item's position stands in, and done then not done then done flags again", () => {
    const list = (a: CoachChecklistState, b: CoachChecklistState) => (
      <Checklist
        items={[
          { state: a, title: "First" },
          { state: b, title: "Second" },
        ]}
      />
    );
    const { container, rerender } = render(list("done", "notYet"));
    const flagged = () => [...container.querySelectorAll("[data-just-done]")].map((el) => el.textContent);
    rerender(list("done", "done"));
    expect(flagged()).toHaveLength(1);
    expect(flagged()[0]).toContain("Second");
    rerender(list("done", "needsYou"));
    expect(flagged()).toEqual([]);
    rerender(list("done", "done"));
    expect(flagged()[0]).toContain("Second");
  });

  test("a done item's line is marked done so it can grey for good, flag or no flag", () => {
    const { container } = render(
      <Checklist
        items={[
          { id: "a", state: "done", title: "Bank connected" },
          { id: "b", state: "needsYou", title: "Answer" },
        ]}
      />,
    );
    const states = [...container.querySelectorAll("li")].map((li) => li.getAttribute("data-state"));
    expect(states).toEqual(["done", "needsYou"]);
    expect(container.querySelector("[data-just-done]")).toBeNull();
    const css = readFileSync(resolve(process.cwd(), "src/components/coach/coach-parts.css"), "utf8");
    expect(css).toMatch(
      /\.mb-checklist__item\[data-state="done"\] \.mb-checklist__title\s*\{\s*color: var\(--coach-muted\);/,
    );
  });
});
