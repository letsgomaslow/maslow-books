import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has no layout engine: give the browser APIs the components call harmless implementations.
class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver ??= NoopResizeObserver;
// Scrolling sets scrollTop and fires `scroll`, so a virtualizer that scrolls to an index renders it.
Element.prototype.scrollTo = function scrollTo(this: Element, x?: ScrollToOptions | number, y?: number) {
  const top = typeof x === "object" ? x.top : y;
  if (top !== undefined) this.scrollTop = top;
  this.dispatchEvent(new Event("scroll"));
};
Element.prototype.scrollIntoView ??= () => {};

afterEach(() => {
  cleanup();
  localStorage.clear();
});
