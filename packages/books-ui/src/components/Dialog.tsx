import { type ReactNode, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useFocusTrap } from "./focus";
import { Icon } from "./icons";
import { useStyleScoped } from "./shell/style";

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Beside the title, e.g. a `HelpTerm` "?" for the word the title names. */
  titleMeta?: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  /** Action buttons, right-aligned; put the primary action last. */
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
}

/**
 * Modal dialog: traps focus, closes on Esc or the scrim, returns focus to the trigger. It fades and scales in (spec
 * §6 #4); it leaves at once.
 */
export function Dialog(props: DialogProps) {
  const { open, onClose, title, titleMeta, description, children, footer, size = "md" } = props;
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  useFocusTrap(ref, open, onClose);
  const overlayClass = useStyleScoped("mb-overlay");
  if (!open) return null;
  const heading = (
    <h2 id={titleId} className="mb-dialog__title">
      {title}
    </h2>
  );
  return createPortal(
    <div className={overlayClass}>
      <div className="mb-scrim" onClick={onClose} aria-hidden="true" />
      <div
        ref={ref}
        className={`mb-dialog mb-dialog--${size}`}
        data-state="open"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="mb-dialog__header">
          {titleMeta ? (
            <div className="mb-dialog__heading">
              {heading}
              {titleMeta}
            </div>
          ) : (
            heading
          )}
          <button type="button" className="mb-icon-button" onClick={onClose} aria-label="Close dialog">
            <Icon name="close" />
          </button>
        </div>
        {description ? (
          <p id={descriptionId} className="mb-dialog__description">
            {description}
          </p>
        ) : null}
        <div className="mb-dialog__body">{children}</div>
        {footer ? <div className="mb-dialog__footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}
