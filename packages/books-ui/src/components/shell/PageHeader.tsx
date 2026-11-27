import { createContext, type ReactNode, useContext, useEffect } from "react";
import { createPortal } from "react-dom";
import { useOptionalCompany } from "../../api/provider";

/** The AppShell header element that screen titles render into. */
export const PageTitleSlot = createContext<HTMLElement | null>(null);

export interface PageHeaderProps {
  /** The screen's single `h1`; also the document title (with the business name). */
  title: string;
  /** One line under the title saying what the page is for. */
  subtitle?: string;
  /** Small text beside the title, e.g. a period or a count. */
  meta?: ReactNode;
  /** Header buttons for this screen; at most one primary. */
  actions?: ReactNode;
}

/** Puts the screen's title and actions into the shell header (or renders in place outside a shell). */
export function PageHeader({ title, subtitle, meta, actions }: PageHeaderProps) {
  const slot = useContext(PageTitleSlot);
  const business = useOptionalCompany()?.company?.name;
  useEffect(() => {
    document.title = business ? `${title} · ${business} · Maslow Books` : `${title} · Maslow Books`;
  }, [title, business]);
  const content = (
    <div className="mb-page-header">
      {/* Focusable by script, e.g. when a dialog closes and its opener is gone. */}
      <h1 className="mb-page-header__title" tabIndex={-1}>
        {title}
      </h1>
      {meta ? <span className="mb-page-header__meta">{meta}</span> : null}
      {actions ? <div className="mb-page-header__actions">{actions}</div> : null}
      {subtitle ? <p className="mb-page-header__subtitle">{subtitle}</p> : null}
    </div>
  );
  return slot ? createPortal(content, slot) : content;
}
