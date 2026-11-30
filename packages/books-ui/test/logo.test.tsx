import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { MaslowLogo, MaslowMark } from "../src/components/MaslowLogo";

describe("the Maslow logo", () => {
  test("the full logo reads MASLOW and BOOKS and is named Maslow Books", () => {
    const { container } = render(<MaslowLogo />);
    expect(container.textContent).toContain("MASLOW");
    expect(container.textContent).toContain("BOOKS");
    expect(screen.getByText("Maslow Books")).toBeInTheDocument();
    const svg = container.querySelector("svg");
    expect(svg).toHaveAttribute("fill", "currentColor");
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(svg).toHaveAttribute("viewBox", "0 0 374 249");
  });

  test("the mark-only logo still has the name Maslow Books", () => {
    const { container } = render(<MaslowLogo variant="mark" />);
    expect(screen.getByText("Maslow Books")).toBeInTheDocument();
    expect(container.textContent).not.toContain("BOOKS");
    expect(container.querySelector("svg")).toBeInTheDocument();
  });

  test("the bare mark is decorative", () => {
    const { container } = render(<MaslowMark size={40} />);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  test("the favicon is the Maslow mark", () => {
    const html = readFileSync(resolve(__dirname, "../../../apps/books-local/index.html"), "utf8");
    const icon = /<link rel="icon" href="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(decodeURIComponent(icon)).toContain("M1.000001,178.468658");
    expect(icon).not.toContain("rect");
  });
});
