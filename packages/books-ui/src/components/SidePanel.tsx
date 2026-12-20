import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router";
import { useFocusTrap } from "./focus";
import { Icon } from "./icons";
import { SHEET_MS, usePresence } from "./motion";
import { useStyleScoped } from "./shell/style";

export interface SidePanelProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Small line under the title, e.g. the date and account. */
  subtitle?: ReactNode;
  /** Toolbar buttons (prev/next, actions) shown beside the close button. */
  actions?: ReactNode;
  children?: ReactNode;
  /** Sticky footer, e.g. Save / Discard. */
  footer?: ReactNode;
  width?: number;
  /** Keys pressed anywhere in the panel (header included), e.g. j/k to move between records. */
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
}

/**
 * Right-hand detail panel (Mercury-style). Traps focus, closes on Esc, returns focus to the trigger. It slides in from
 * the right and, when `open` turns false, slides out before it unmounts (spec §6 #1); focus returns as the exit starts
 * and the closing panel takes no clicks or keys. It shows what it last showed open while it leaves (a caller's
 * content for a cleared selection never flashes in). A caller that unmounts the panel itself gets the entry only.
 */
export function SidePanel(props: SidePanelProps) {
  const { open, onClose } = props;
  const lastOpen = useRef(props);
  if (open) lastOpen.current = props;
  const { title, subtitle, actions, children, footer, width = 520, onKeyDown } = open ? props : lastOpen.current;
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  const presence = usePresence(open, SHEET_MS);
  const closing = presence.mounted && presence.state === "closing";
  useFocusTrap(ref, open, onClose);
  const overlayClass = useStyleScoped("mb-overlay mb-overlay--panel");
  // With nothing to return to (a deep link), focus would sit in the leaving panel: let it go now, so the screen's
  // own close handling (useFocusHeadingOnClose, whose effect runs after this one) sees it free, as before the exit.
  useEffect(() => {
    const active = document.activeElement;
    if (closing && active instanceof HTMLElement && ref.current?.contains(active)) active.blur();
  }, [closing]);
  if (!presence.mounted) return null;
  return createPortal(
    <div className={overlayClass} data-state={presence.state} inert={closing}>
      <div className="mb-scrim mb-scrim--light" onClick={onClose} aria-hidden="true" />
      <aside
        ref={ref}
        className="mb-panel"
        data-state={presence.state}
        style={{ width: `min(${width}px, 100vw)` }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <header className="mb-panel__header">
          <div className="mb-panel__heading">
            <h2 id={titleId} className="mb-panel__title">
              {title}
            </h2>
            {subtitle ? <p className="mb-panel__subtitle">{subtitle}</p> : null}
          </div>
          <div className="mb-panel__actions">
            {actions}
            <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close panel">
              <Icon name="close" />
            </button>
          </div>
        </header>
        <div className="mb-panel__body">{children}</div>
        {footer ? <footer className="mb-panel__footer">{footer}</footer> : null}
      </aside>
    </div>,
    document.body,
  );
}

/**
 * A side panel's open state kept in the URL search param `name` (e.g. `?entry=<id>`), so panels are
 * deep-linkable and Back closes them. Opening while already open replaces the history entry.
 */
export function useSidePanelParam(name: string) {
  const [params, setParams] = useSearchParams();
  const value = params.get(name);
  const open = useCallback(
    (next: string) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          out.set(name, next);
          return out;
        },
        { replace: params.has(name) },
      ),
    [name, params, setParams],
  );
  const close = useCallback(
    () =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev);
          out.delete(name);
          return out;
        },
        { replace: true },
      ),
    [name, setParams],
  );
  return { value, open, close };
}
