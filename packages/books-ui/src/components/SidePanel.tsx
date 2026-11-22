import { type KeyboardEvent, type ReactNode, useCallback, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router";
import { useFocusTrap } from "./focus";
import { Icon } from "./icons";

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

/** Right-hand detail panel (Mercury-style). Traps focus, closes on Esc, returns focus to the trigger. */
export function SidePanel(props: SidePanelProps) {
  const { open, onClose, title, subtitle, actions, children, footer, width = 520, onKeyDown } = props;
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useFocusTrap(ref, open, onClose);
  if (!open) return null;
  return createPortal(
    <div className="mb-overlay mb-overlay--panel">
      <div className="mb-scrim mb-scrim--light" onClick={onClose} aria-hidden="true" />
      <aside
        ref={ref}
        className="mb-panel"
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
