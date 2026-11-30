import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { CountUp, forgetCountedFigures } from "../src/components/CountUp";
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

const signed = (c: bigint): string => (c > 0n ? `+${dollars(c)}` : dollars(c));
const counter = (cents: bigint, runKey = "/money", format: (c: bigint) => string = dollars) => (
  <CountUp cents={cents} format={format} runKey={runKey} id="cash" />
);

describe("CountUp", () => {
  beforeEach(() => {
    forgetCountedFigures();
    vi.useFakeTimers();
  });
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

  test("a figure that mounts again on the same visit shows its final value without recounting", () => {
    stubMotionAllowed();
    const first = render(counter(150000n));
    act(() => vi.advanceTimersByTime(1000));
    expect(first.container.textContent).toBe("$1,500.00");
    first.unmount();
    const again = render(counter(150000n));
    expect(again.container.textContent).toBe("$1,500.00");
    expect(again.container.querySelector("[aria-hidden='true']")).toBeNull();
    // Leaving the route lets it count on the next visit.
    again.unmount();
    forgetCountedFigures();
    const next = render(counter(150000n));
    expect(next.container.querySelector("[aria-hidden='true']")?.textContent).toBe("$0.00");
  });

  test("amounts beyond 2^53 and negative signed amounts read exactly", () => {
    stubMotionAllowed();
    const big = render(counter(9007199254740993n));
    expect(screen.getByText("$90,071,992,547,409.93", { selector: ".mb-sr-only" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(big.container.textContent).toBe("$90,071,992,547,409.93");
    big.unmount();
    forgetCountedFigures();
    const negative = render(counter(-15750n, "/money", signed));
    expect(screen.getByText("-$157.50", { selector: ".mb-sr-only" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(450));
    expect(negative.container.querySelector("[aria-hidden='true']")?.textContent).toMatch(/^-\$/);
    act(() => vi.advanceTimersByTime(600));
    expect(negative.container.textContent).toBe("-$157.50");
  });

  test("srFormat words what a screen reader hears, while counting and after; the figure shows format's", () => {
    const lost = (c: bigint): string => (c < 0n ? `Lost ${dollars(-c)}` : dollars(c));
    const kept = (cents: bigint) => <CountUp cents={cents} format={dollars} srFormat={lost} runKey="/" id="kept" />;
    stubMotionAllowed();
    const counting = render(kept(-4000n));
    expect(screen.getByText("Lost $40.00", { selector: ".mb-sr-only" })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByText("Lost $40.00", { selector: ".mb-sr-only" })).toBeTruthy();
    expect(counting.container.querySelector("[aria-hidden='true']")?.textContent).toBe("-$40.00");
    counting.unmount();
    // When the words are the same as the figure, the figure is just the figure.
    vi.unstubAllGlobals();
    const same = render(kept(4000n));
    expect(same.container.innerHTML).toBe("$40.00");
  });
});
