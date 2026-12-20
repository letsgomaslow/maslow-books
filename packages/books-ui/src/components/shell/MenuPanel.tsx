import { type ReactNode, useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { useFocusTrap } from "../focus";

export interface MenuPanelProps {
  /** The panel's content: the same body the Classic sidebar shows (`ClassicNavBody`). */
  children: ReactNode;
  /** The panel's id, for the Menu button's `aria-controls`. */
  id: string;
  onClose: () => void;
}

/**
 * The Classic nav as a panel over the page, for narrow windows. Focus moves to its first link and stays inside; Esc
 * (heard on the panel only, so a dialog's Esc is the dialog's), a click on the scrim, a click on a link, or any
 * navigation closes it. Closing hands focus back to the Menu button. It is a modal dialog named "Menu", and the page
 * under it is inert while it is open, so a screen reader stays inside it too.
 */
export function MenuPanel({ children, id, onClose }: MenuPanelProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  const opened = useRef(pathname);
  useFocusTrap(ref, true, onClose);
  useEffect(() => {
    const main = document.getElementById("main");
    if (!main) return;
    main.setAttribute("inert", "");
    return () => main.removeAttribute("inert");
  }, []);
  useEffect(() => {
    if (pathname !== opened.current) onClose();
  });
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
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
      <div
        ref={ref}
        id={id}
        className="mb-navmenu__panel"
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        tabIndex={-1}
      >
        {children}
      </div>
    </div>
  );
}
