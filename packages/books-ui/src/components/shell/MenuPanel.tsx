import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { useFocusTrap } from "../focus";
import { NavList } from "./NavGroup";
import type { NavItem } from "./nav";

export interface MenuPanelProps {
  /** The visible nav: the same items the sidebar shows. */
  items: NavItem[];
  onClose: () => void;
}

/**
 * The nav as a panel over the page, for narrow windows. Focus moves to its first link and stays inside; Esc (heard
 * on the panel only, so a dialog's Esc is the dialog's), a click on the scrim, a click on a link, or any navigation
 * closes it. Closing hands focus back to the Menu button.
 */
export function MenuPanel({ items, onClose }: MenuPanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const opened = useRef(pathname);
  useFocusTrap(ref, true, onClose);
  useEffect(() => {
    if (pathname !== opened.current) onClose();
  });
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    // The trap leaves Esc alone while an expanded element has focus (a combobox); here that is the accountant
    // disclosure button, which is no popup, so Esc still closes the menu.
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    // A link click closes the menu even when it goes to the page already open. Heard on the document, after the
    // router has seen the click: closing first would unmount the link before the router could handle it, and the
    // browser would then load the address as a new page.
    const onClick = (e: MouseEvent): void => {
      if (e.target instanceof Element && panel.contains(e.target) && e.target.closest("a")) onClose();
    };
    panel.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onClick);
    return () => {
      panel.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onClick);
    };
  }, [onClose]);
  return (
    <div className="mb-navmenu">
      <div className="mb-navmenu__scrim" onClick={onClose} aria-hidden="true" />
      <div ref={ref} className="mb-navmenu__panel" tabIndex={-1}>
        <nav aria-label="Books" className="mb-nav">
          <NavList items={items} />
        </nav>
      </div>
    </div>
  );
}
