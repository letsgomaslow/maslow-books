import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CountUp } from "../src/components/CountUp";
import { dollars } from "../src/format/money";

/** A `matchMedia` that allows motion (the reduced-motion query does not match). */
function stubMotionAllowed(): void {
  vi.stubGlobal(
    "matchMedia",
    (query: string): MediaQueryList =>
      ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}

const counter = (cents: bigint, runKey = "/money") => <CountUp cents={cents} format={dollars} runKey={runKey} />;

describe("CountUp", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("CountUp shows the final value to screen readers at once and never recounts on refetch", () => {
    stubMotionAllowed();
    const { container, rerender } = render(counter(150000n));
    const hidden = () => container.querySelector("[aria-hidden='true']");
    // The final value is in the accessible text from the first paint; the counting digits are hidden from it.
    expect(screen.getByText("$1,500.00", { selector: ".mb-sr-only" })).toBeTruthy();
    expect(hidden()?.textContent).toBe("$0.00");
    act(() => vi.advanceTimersByTime(450));
    const mid = hidden()?.textContent ?? "";
    expect(mid).not.toBe("$0.00");
    expect(mid).not.toBe("$1,500.00");
    act(() => vi.advanceTimersByTime(600));
    expect(container.textContent).toBe("$1,500.00");
    // A refetch with a new value for the same run shows it at once, with no second count.
    rerender(counter(160000n));
    expect(container.textContent).toBe("$1,600.00");
    expect(hidden()).toBeNull();
    // Another route is another run.
    rerender(counter(160000n, "/home"));
    expect(hidden()?.textContent).toBe("$0.00");
  });

  test("under reduced motion CountUp shows only the final value", () => {
    const { container } = render(counter(150000n));
    expect(container.textContent).toBe("$1,500.00");
    expect(container.querySelector("[aria-hidden='true']")).toBeNull();
  });
});
