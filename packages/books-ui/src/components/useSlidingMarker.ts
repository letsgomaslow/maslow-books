import { type CSSProperties, type RefObject, useCallback, useEffect, useLayoutEffect, useState } from "react";

export interface MarkerBox {
  left: number;
  width: number;
}

/** `el`'s left edge inside `container`, adding up the offsets of any positioned wrappers in between. */
function leftWithin(el: HTMLElement, container: HTMLElement): number {
  let left = 0;
  for (let node: HTMLElement | null = el; node && node !== container; node = node.offsetParent as HTMLElement | null) {
    left += node.offsetLeft;
  }
  return left;
}

/**
 * Where the current item sits inside `container` (spec §6 #8): the left edge and width of the first descendant matching
 * `activeSelector`, to the right edge of the last match (a lone match is just that item). The container must be
 * positioned and the marker a child of it, so the marker moves with the container's own scrolling. Measured after each
 * render that changes `deps`, and again when the container resizes. Null until there is something to measure (no
 * match, no layout): the item then keeps its own static style. Render the box with `markerStyle`.
 */
export function useSlidingMarker(
  container: RefObject<HTMLElement | null>,
  activeSelector: string,
  deps: unknown[],
): MarkerBox | null {
  const [box, setBox] = useState<MarkerBox | null>(null);
  const measure = useCallback(() => {
    const root = container.current;
    const hits = root ? Array.from(root.querySelectorAll<HTMLElement>(activeSelector)) : [];
    const first = hits[0];
    const last = hits[hits.length - 1];
    let next: MarkerBox | null = null;
    if (root && first && last) {
      const left = leftWithin(first, root);
      const width = leftWithin(last, root) + last.offsetWidth - left;
      if (width > 0) next = { left, width };
    }
    setBox((prev) => (prev?.left === next?.left && prev?.width === next?.width ? prev : next));
  }, [container, activeSelector]);

  useLayoutEffect(measure, [measure, ...deps]);

  useEffect(() => {
    const root = container.current;
    window.addEventListener("resize", measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    if (root) observer?.observe(root);
    return () => {
      window.removeEventListener("resize", measure);
      observer?.disconnect();
    };
  }, [container, measure]);

  return box;
}

/** The inline style for a `.mb-marker` placed by `useSlidingMarker`; the stylesheet gives it the transition. */
export function markerStyle(box: MarkerBox): CSSProperties {
  return { transform: `translateX(${box.left}px)`, width: box.width };
}
