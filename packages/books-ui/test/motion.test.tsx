import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { usePrefersReducedMotion, usePresence } from "../src/components/motion";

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

describe("usePresence", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test("stays mounted as closing for exitMs + 50, then unmounts, when motion is allowed", () => {
    stubMotionAllowed();
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 320), { initialProps: { open: true } });
    expect(result.current).toEqual({ mounted: true, state: "open" });
    rerender({ open: false });
    expect(result.current).toEqual({ mounted: true, state: "closing" });
    act(() => vi.advanceTimersByTime(369));
    expect(result.current.mounted).toBe(true);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current.mounted).toBe(false);
  });

  test("unmounts at once without matchMedia", () => {
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 320), { initialProps: { open: true } });
    rerender({ open: false });
    expect(result.current.mounted).toBe(false);
  });

  test("mounts again when reopened during the exit", () => {
    stubMotionAllowed();
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 320), { initialProps: { open: true } });
    rerender({ open: false });
    rerender({ open: true });
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current).toEqual({ mounted: true, state: "open" });
  });
});

describe("usePrefersReducedMotion", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("is true without matchMedia", () => {
    expect(renderHook(() => usePrefersReducedMotion()).result.current).toBe(true);
  });

  test("is false when the reduced-motion query does not match", () => {
    stubMotionAllowed();
    expect(renderHook(() => usePrefersReducedMotion()).result.current).toBe(false);
  });
});
