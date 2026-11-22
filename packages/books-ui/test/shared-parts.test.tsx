import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { ClosedPeriodNote } from "../src/components/ClosedPeriodNote";
import { ErrorAlert } from "../src/components/ErrorAlert";
import { isCorrection } from "../src/screens/journal/correction";
import { defaultRoutes, mockFetch, TestProviders } from "./helpers";

/** The pieces several screens used to copy: one implementation each. */
describe("shared UI parts", () => {
  test("isCorrection reads a journal row and an entry detail alike", () => {
    const row = { priorPeriodCorrection: false, creationSource: "manual" };
    expect(isCorrection(row)).toBe(false);
    expect(isCorrection({ ...row, priorPeriodCorrection: true })).toBe(true);
    expect(isCorrection({ ...row, creationSource: "correction" })).toBe(true);
    expect(isCorrection({ ...row, correctsEntryId: "e4" })).toBe(true);
    expect(isCorrection({ ...row, correctsEntryId: null })).toBe(false);
  });

  test("ErrorAlert announces a message and renders nothing without one", () => {
    const { container } = render(<ErrorAlert message={null} />);
    expect(container).toBeEmptyDOMElement();
    render(<ErrorAlert message="Could not load tasks: boom" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load tasks: boom");
  });

  test("ClosedPeriodNote names the company's close date", async () => {
    const { fetch } = mockFetch(defaultRoutes());
    render(
      <TestProviders fetch={fetch}>
        <ClosedPeriodNote />
      </TestProviders>,
    );
    expect(await screen.findByText("This period is closed (books closed through Dec 31, 2025)")).toBeInTheDocument();
  });
});
