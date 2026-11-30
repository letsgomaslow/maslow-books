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

  test("never reports unmounted at any render when reopened during the exit", () => {
    stubMotionAllowed();
    const seen: { mounted: boolean; state: string }[] = [];
    const { rerender } = renderHook(
      ({ open }) => {
        const presence = usePresence(open, 320);
        seen.push(presence);
        return presence;
      },
      { initialProps: { open: true } },
    );
    rerender({ open: false });
    act(() => vi.advanceTimersByTime(200));
    rerender({ open: true });
    act(() => vi.advanceTimersByTime(1000));
    expect(seen.map((p) => p.state)).toContain("closing");
    expect(seen.every((p) => p.mounted)).toBe(true);
  });

  test("clears its timer when unmounted while closing", () => {
    stubMotionAllowed();
    const { rerender, unmount } = renderHook(({ open }) => usePresence(open, 320), { initialProps: { open: true } });
    rerender({ open: false });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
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

  test("follows a change of the reduced-motion setting", () => {
    const listeners = new Set<() => void>();
    const state = { matches: false };
    vi.stubGlobal(
      "matchMedia",
      (query: string): MediaQueryList =>
        ({
          get matches() {
            return state.matches;
          },
          media: query,
          addEventListener: (_: string, fn: () => void) => listeners.add(fn),
          removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
        }) as unknown as MediaQueryList,
    );
    const { result, unmount } = renderHook(() => usePrefersReducedMotion());
    expect(result.current).toBe(false);
    act(() => {
      state.matches = true;
      for (const fn of listeners) fn();
    });
    expect(result.current).toBe(true);
    unmount();
    expect(listeners.size).toBe(0);
  });
});
