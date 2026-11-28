import { createContext, type ReactNode, useContext, useEffect } from "react";
import { useOptionalCompany } from "../../api/provider";

/** Set by the AppShell: tells the narrow header which page is open (its title). */
export const PageNameContext = createContext<((name: string) => void) | null>(null);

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

/** The screen's title, meta and actions at the top of the page; the title also names the page in the narrow header. */
export function PageHeader({ title, subtitle, meta, actions }: PageHeaderProps) {
  const business = useOptionalCompany()?.company?.name;
  const setPageName = useContext(PageNameContext);
  useEffect(() => {
    document.title = business ? `${title} · ${business} · Maslow Books` : `${title} · Maslow Books`;
  }, [title, business]);
  useEffect(() => setPageName?.(title), [title, setPageName]);
  return (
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
}
