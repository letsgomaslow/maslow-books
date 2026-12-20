import { createContext, type ReactNode, useContext, useEffect } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router";
import { useOptionalCompany } from "../../api/provider";
import { Term } from "../coach/Term";
import { AreaNav } from "./AreaNav";
import { classicShowsPeriod } from "./classicNav";
import { showsPeriod } from "./nav";
import { PeriodPicker } from "./PeriodPicker";
import { useAccountingFirst, useBooksStyle } from "./style";

/**
 * Set by the AppShell, null outside it: tells the narrow header which page is open (its title). Inside the shell the
 * page header also carries the area's pills and, on the pages that use it, the period picker.
 */
export const PageNameContext = createContext<((name: string) => void) | null>(null);

/**
 * Classic beside its sidebar (F3, D3): the top bar's title slot, as on 2026-11-27. Set, the page's h1 (with the plain
 * words under it), meta and actions go into the top bar, and the period bar is the shell's; `slot` is null for the
 * one render before the bar mounts. Null everywhere else (Coach, narrow Classic, onboarding, outside the shell), where
 * the header renders on the page.
 */
export const ClassicTitleSlot = createContext<{ slot: HTMLElement | null } | null>(null);

export interface PageHeaderProps {
  /** The screen's single `h1`; also the document title (with the business name). */
  title: string;
  /** The accounting name, set small under a plain title (spec §9), e.g. "Profit & loss". */
  term?: string;
  /**
   * Classic only: the accounting name for a page whose Coach header has no `term` (e.g. "Chart of accounts"). In
   * Classic it leads, with `title` under it, so the h1 matches the sidebar link that opened the page; Coach ignores it.
   */
  classicTitle?: string;
  /** One line under the title saying what the page is for. */
  subtitle?: string;
  /** Small text beside the title, e.g. a period or a count. */
  meta?: ReactNode;
  /** Header buttons for this screen; at most one primary. */
  actions?: ReactNode;
}

/**
 * The area's pills, then the period picker where the page covers a range (spec §5.2, §6.4; ruling R12). Classic has
 * no pills (its sidebar lists every page) but keeps the period picker, on Home too (`classicShowsPeriod`, F4).
 */
function AreaParts() {
  const { pathname } = useLocation();
  const company = useOptionalCompany()?.company;
  const classic = useBooksStyle() === "classic";
  return (
    <>
      {classic ? null : <AreaNav />}
      {company && (classic ? classicShowsPeriod(pathname) : showsPeriod(pathname)) ? (
        <div className="mb-page-header__period">
          <PeriodPicker booksStartDate={company.booksStartDate} />
        </div>
      ) : null}
    </>
  );
}

/**
 * Names the page: the document title (with the business name) and, in the app, the narrow header. A page that leaves
 * clears the narrow header's name, so a page without a name never shows the one before it. Returns whether the page
 * is inside the shell.
 */
export function usePageTitle(title: string): boolean {
  const business = useOptionalCompany()?.company?.name;
  const setPageName = useContext(PageNameContext);
  useEffect(() => {
    document.title = business ? `${title} · ${business} · Maslow Books` : `${title} · Maslow Books`;
  }, [title, business]);
  useEffect(() => {
    setPageName?.(title);
    return () => setPageName?.("");
  }, [title, setPageName]);
  return setPageName !== null;
}

/**
 * Classic beside its sidebar (F3): the original's header row (the name, its dates and buttons) goes into the top bar;
 * the purpose line, if any, stays at the top of the page, and nothing else does.
 */
function InTopBar({ slot, head, subtitle }: { slot: HTMLElement | null; head: ReactNode; subtitle: ReactNode }) {
  return (
    <>
      {slot ? createPortal(head, slot) : null}
      {subtitle ? <div className="mb-page-header">{subtitle}</div> : null}
    </>
  );
}

/**
 * The top of the page: title, meta and actions, the purpose line, then (in the app) the pills and the period. The
 * title also names the page in the narrow header.
 */
export function PageHeader({ title, term: coachTerm, classicTitle, subtitle, meta, actions }: PageHeaderProps) {
  // Classic leads with the accounting name and puts the plain title under it (R4).
  const accountingFirst = useAccountingFirst();
  const term = coachTerm ?? (accountingFirst ? classicTitle : undefined);
  const first = accountingFirst && term ? term : title;
  const inShell = usePageTitle(first);
  // Focusable by script, e.g. when a dialog closes and its opener is gone.
  const heading = (
    <h1 className="mb-page-header__title" tabIndex={-1}>
      {first}
    </h1>
  );
  const top = useContext(ClassicTitleSlot);
  const name = term ? (
    <div className="mb-page-header__name">
      {heading}
      <Term>{accountingFirst ? title : term}</Term>
    </div>
  ) : (
    heading
  );
  const metaPart = meta ? <span className="mb-page-header__meta">{meta}</span> : null;
  const actionsPart = actions ? <div className="mb-page-header__actions">{actions}</div> : null;
  const subtitlePart = subtitle ? <p className="mb-page-header__subtitle">{subtitle}</p> : null;
  if (top) {
    const head = (
      <div className="mb-page-header">
        {name}
        {metaPart}
        {actionsPart}
      </div>
    );
    return <InTopBar slot={top.slot} head={head} subtitle={subtitlePart} />;
  }
  return (
    <div className="mb-page-header">
      {name}
      {metaPart}
      {actionsPart}
      {subtitlePart}
      {inShell ? <AreaParts /> : null}
    </div>
  );
}
