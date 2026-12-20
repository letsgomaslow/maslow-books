import { useId, useState } from "react";
import { Link, useLocation } from "react-router";
import { Icon } from "../icons";
import { MaslowLogo } from "../MaslowLogo";
import { useNavConditions } from "./AreaNav";
import { CompanySwitcher } from "./CompanySwitcher";
import { activeClassicLink, CLASSIC_FOOTER_HELP, classicNav } from "./classicNav";
import { MenuPanel } from "./MenuPanel";
import { NavEntry, NavList } from "./NavGroup";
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
}

/** Classic's top bar over the page: the Menu (narrow), the logo, then the business switcher, Sync and `?` (Help). */
export function ClassicTopBar({ narrow, menu, brand, pageName }: ClassicTopBarProps) {
  return (
    <header className={`mb-header mb-header--classic${narrow ? " mb-header--narrow" : ""}`}>
      {narrow && menu ? <MenuButton /> : null}
      {brand ? (
        <span className="mb-brand">
          <MaslowLogo variant={narrow ? "mark" : "full"} />
        </span>
      ) : null}
      {narrow ? <span className="mb-header__page">{pageName}</span> : null}
      <div className="mb-header__tools">
        <CompanySwitcher compact={narrow} />
        <SyncButton compact={narrow} />
        <Link className="mb-header__help" to="/help" aria-label="Help">
          <span aria-hidden="true">?</span>
        </Link>
      </div>
    </header>
  );
}
