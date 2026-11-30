import { type CSSProperties, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export interface MarkerBox {
  left: number;
  width: number;
}

/** Where to draw the marker, and whether it is still at a remembered box waiting for its first measurement. */
export interface PlacedMarker extends MarkerBox {
  /**
   * True from a remount until the marker sets off for the new item: the strip should keep the new item's label in
   * the other items' colour until then (its own ground is not under it yet).
   */
  arriving: boolean;
}

/** The last box each remembered strip showed, so a strip that remounts with its screen can start where it was. */
const remembered = new Map<string, MarkerBox>();

/** Forgets every remembered box (tests only: the memory outlives a render). */
export function resetMarkerMemory(): void {
  remembered.clear();
}

/** `el`'s left edge inside `container`, adding up the offsets of any positioned wrappers in between. */
function leftWithin(el: HTMLElement, container: HTMLElement): number {
  let left = 0;
  for (let node: HTMLElement | null = el; node && node !== container; node = node.offsetParent as HTMLElement | null) {
    left += node.offsetLeft;
  }
  return left;
}

/** Scrolls `root` sideways, only as far as needed, to show the box (never the page: no scrollIntoView). */
function revealInScroller(root: HTMLElement, box: MarkerBox): void {
  if (root.scrollWidth <= root.clientWidth) return;
  const edge = 8;
  if (box.left - edge < root.scrollLeft) root.scrollLeft = box.left - edge;
  else if (box.left + box.width + edge > root.scrollLeft + root.clientWidth) {
    root.scrollLeft = box.left + box.width + edge - root.clientWidth;
  }
}

/**
 * Where the current item sits inside `container` (spec §6 #8): the left edge and width of the first descendant matching
 * `activeSelector` (every strip has one current item, so only the first match counts). The container must be
 * positioned and the marker a child of it, so the marker moves with the container's own scrolling; a scrolling
 * container is scrolled sideways to show the current item. Measured after each render that changes `deps`, and again
 * when the container or its items resize and when fonts finish loading (a font swap changes item widths, not the
 * strip's). Null until there is something to measure (no match, no layout): the item then keeps its own static style.
 * Render the box with `markerStyle`.
 *
 * With `memoryKey`, a strip that remounts (each screen renders its own page header) first draws the marker at the box
 * that key last showed and measures two frames later, so the move from the old item to the new one is a transition.
 * Meanwhile the result is `arriving`.
 */
export function useSlidingMarker(
  container: RefObject<HTMLElement | null>,
  activeSelector: string,
  deps: unknown[],
  memoryKey?: string,
): PlacedMarker | null {
  const [box, setBox] = useState<MarkerBox | null>(() => (memoryKey ? (remembered.get(memoryKey) ?? null) : null));
  // True from a remount with a remembered box until the first deferred measurement: a ref for the measuring
  // callbacks, and state for the strip (the measurement may find the same box and not re-render by itself).
  const deferred = useRef(box !== null);
  const [arriving, setArriving] = useState(box !== null);
  const measure = useCallback(() => {
    const root = container.current;
    const item = root?.querySelector<HTMLElement>(activeSelector);
    let next: MarkerBox | null = null;
    if (root && item && item.offsetWidth > 0) next = { left: leftWithin(item, root), width: item.offsetWidth };
    setBox((prev) => (prev?.left === next?.left && prev?.width === next?.width ? prev : next));
  }, [container, activeSelector]);
  // Resizes and font loads while the first deferred measurement is pending would skip the old position.
  const remeasure = useCallback(() => {
    if (!deferred.current) measure();
  }, [measure]);

  useLayoutEffect(() => {
    if (!deferred.current || typeof requestAnimationFrame !== "function") {
      deferred.current = false;
      setArriving(false);
      measure();
      return;
    }
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => {
        deferred.current = false;
        setArriving(false);
        measure();
      });
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
  }, [measure, ...deps]);

  useEffect(() => {
    const root = container.current;
    window.addEventListener("resize", remeasure);
    document.fonts?.addEventListener?.("loadingdone", remeasure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(remeasure);
    if (root) {
      observer?.observe(root);
      for (const item of Array.from(root.children)) observer?.observe(item);
    }
    return () => {
      window.removeEventListener("resize", remeasure);
      document.fonts?.removeEventListener?.("loadingdone", remeasure);
      observer?.disconnect();
    };
  }, [container, remeasure, ...deps]);

  useLayoutEffect(() => {
    const root = container.current;
    if (!box || deferred.current) return;
    if (memoryKey) remembered.set(memoryKey, box);
    if (root) revealInScroller(root, box);
  }, [container, box, memoryKey]);

  return box ? { ...box, arriving } : null;
}

/** The inline style for a `.mb-marker` placed by `useSlidingMarker`; the stylesheet gives it the transition. */
export function markerStyle(box: MarkerBox): CSSProperties {
  return { transform: `translateX(${box.left}px)`, width: box.width };
}
