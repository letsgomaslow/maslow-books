import { useId, useState } from "react";
import { Link, useLocation } from "react-router";
import { useOptionalCompany } from "../../api/provider";
import { Icon } from "../icons";
import { MaslowLogo } from "../MaslowLogo";
import { useNavConditions } from "./AreaNav";
import { CompanySwitcher } from "./CompanySwitcher";
import { activeClassicLink, CLASSIC_FOOTER_HELP, classicNav } from "./classicNav";
import { MenuPanel } from "./MenuPanel";
import { NavEntry, NavList } from "./NavGroup";
import { showsPeriod } from "./nav";
import { PeriodPicker } from "./PeriodPicker";
import { SyncButton } from "./SyncButton";
import { switchStyle } from "./style";

/**
 * The Classic sidebar's body, shared by the sidebar and the narrow Menu panel: the grouped links (spec R3), then the
 * footer with Help and the Coach view button. Exactly one link is current, Help included.
 */
export function ClassicNavBody() {
  const { pathname } = useLocation();
  const entries = classicNav(useNavConditions());
  const current = activeClassicLink([...entries, CLASSIC_FOOTER_HELP], pathname);
  return (
    <>
      <nav aria-label="Books" className="mb-nav">
        <NavList entries={entries} current={current} />
      </nav>
      <div className="mb-sidebar__footer">
        <NavEntry link={CLASSIC_FOOTER_HELP} current={current === CLASSIC_FOOTER_HELP} />
        <button type="button" className="mb-sidebar__style" onClick={() => switchStyle("coach")}>
          Coach view
        </button>
      </div>
    </>
  );
}

/** The wide Classic sidebar: the logo, then the nav body. */
export function ClassicSidebar() {
  return (
    <aside className="mb-sidebar">
      <span className="mb-sidebar__brand">
        <MaslowLogo />
      </span>
      <ClassicNavBody />
    </aside>
  );
}

/** Below 800px: the top bar's Menu button, and the nav panel it opens over the page. */
function MenuButton() {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <>
      <button
        type="button"
        className="mb-menu-button"
        aria-label="Open menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="menu" />
        Menu
      </button>
      {open ? (
        <MenuPanel id={panelId} onClose={() => setOpen(false)}>
          <ClassicNavBody />
        </MenuPanel>
      ) : null}
    </>
  );
}

export interface ClassicTopBarProps {
  /** Below 800px: the Menu button (unless `menu` is off), the mark and the page's name. */
  narrow: boolean;
  /** Onboarding: no Menu, so setup has one way forward. */
  menu: boolean;
  /** No sidebar beside the page (narrow, or onboarding): the bar carries the logo (the mark when narrow). */
  brand: boolean;
  /** The open page's title, shown beside the mark when narrow. */
  pageName: string;
  /** Beside the sidebar (F3): receives the title slot the page's header goes into (`ClassicTitleSlot`). */
  titleSlot?: (slot: HTMLElement | null) => void;
}

/**
 * Classic's top bar over the page. Beside the sidebar it is the 2026-11-27 original's header row: the page's h1, its
 * dates and buttons on the left (the title slot), then Sync, the business with its closed-periods note and Businesses,
 * and `?` (Help). Below 800px: the Menu, the mark and the page's name, then the compact switcher, Sync and `?`.
 */
export function ClassicTopBar({ narrow, menu, brand, pageName, titleSlot }: ClassicTopBarProps) {
  return (
    <header className={`mb-header mb-header--classic${narrow ? " mb-header--narrow" : ""}`}>
      {narrow && menu ? <MenuButton /> : null}
      {brand ? (
        <span className="mb-brand">
          <MaslowLogo variant={narrow ? "mark" : "full"} />
        </span>
      ) : null}
      {narrow ? <span className="mb-header__page">{pageName}</span> : null}
      {titleSlot ? <div className="mb-header__title" ref={titleSlot} /> : null}
      <div className="mb-header__tools">
        {narrow ? null : <SyncButton />}
        <CompanySwitcher compact={narrow} />
        {narrow ? <SyncButton compact /> : null}
        <Link className="mb-header__help" to="/help" aria-label="Help">
          <span aria-hidden="true">?</span>
        </Link>
      </div>
    </header>
  );
}

/**
 * Beside the sidebar (F3): the original's period bar under the top bar, outside the page's scroller, on the pages
 * that cover a range: the presets, the month strip with its year, and the dates at the right.
 */
export function ClassicPeriodBar() {
  const { pathname } = useLocation();
  const company = useOptionalCompany()?.company;
  if (!company || !showsPeriod(pathname)) return null;
  return (
    <div className="mb-period-bar">
      <PeriodPicker booksStartDate={company.booksStartDate} />
    </div>
  );
}
