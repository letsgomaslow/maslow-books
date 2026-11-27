import type { ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { useInvoices, useMercuryConnection } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { Icon } from "../icons";
import { ToastProvider } from "../Toast";
import { CompanySwitcher } from "./CompanySwitcher";
import { DemoBanner } from "./DemoBanner";
import { MenuPanel } from "./MenuPanel";
import { NavList } from "./NavGroup";
import { activeNavItem, type NavItem } from "./nav";
import { PageTitleSlot } from "./PageHeader";
import { PeriodPicker } from "./PeriodPicker";
import { SyncButton } from "./SyncButton";
import { UnreachableBanner } from "./UnreachableBanner";
import { useNarrow } from "./useNarrow";

export const MIRROR_BANNER = "Mercury mirror — read-only copy for comparison";

export interface AppShellProps {
  nav: NavItem[];
  children?: ReactNode;
}

/** Paths that work with no business at all (the welcome screen and onboarding); never redirected. */
const NO_BUSINESS_PATHS = ["/welcome", "/onboarding"];

/** The onboarding wizard: shown without the left nav, so setup has one way forward. */
const isOnboarding = (pathname: string): boolean => pathname === "/onboarding" || pathname.startsWith("/onboarding/");

/**
 * App frame: left nav, header (title slot, company switcher, period), mirror or demo banner, main content. With no
 * business at all (the list loaded, and empty) it sends the user to `/welcome`. Onboarding shows without the left nav.
 */
export function AppShell({ nav, children }: AppShellProps) {
  const { company, isLoading, error } = useCompany();
  const { pathname } = useLocation();
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const shown = useVisibleNav(nav);
  const showPeriod = activeNavItem(nav, pathname)?.usesPeriod === true && company !== null;
  const noBusiness = !isLoading && !error && company === null;
  const bare = isOnboarding(pathname);
  const frame = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  useBrandFollowsHeader(frame, header);
  const narrow = useNarrow() && !bare;
  if (noBusiness && !NO_BUSINESS_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return <Navigate to="/welcome" replace />;
  }
  return (
    <ToastProvider resetKey={company?.id ?? null}>
      <div ref={frame} className={`mb-app${bare ? " mb-app--bare" : ""}${narrow ? " mb-app--narrow" : ""}`}>
        <a className="mb-skip" href="#main">
          Skip to content
        </a>
        {bare || narrow ? null : <Sidebar items={shown} />}
        <div className="mb-main">
          <UnreachableBanner />
          {company?.kind === "mirror" ? (
            <div className="mb-banner" role="note">
              <Icon name="lock" />
              <span>{MIRROR_BANNER}</span>
            </div>
          ) : null}
          {company?.isDemo ? <DemoBanner /> : null}
          <header ref={header} className="mb-header">
            {narrow ? <MenuButton items={shown} /> : null}
            <div className="mb-header__title" ref={setTitleSlot} />
            <div className="mb-header__tools">
              <SyncButton />
              <CompanySwitcher />
            </div>
          </header>
          {showPeriod && company ? (
            <div className="mb-header__period">
              <PeriodPicker booksStartDate={company.booksStartDate} />
            </div>
          ) : null}
          <main id="main" className="mb-content" tabIndex={-1}>
            <PageTitleSlot.Provider value={titleSlot}>{children}</PageTitleSlot.Provider>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}

function Sidebar({ items }: { items: NavItem[] }) {
  return (
    <aside className="mb-sidebar">
      <div className="mb-brand">
        <span className="mb-brand__mark" aria-hidden="true" />
        <span className="mb-brand__name">Maslow Books</span>
      </div>
      <nav aria-label="Books" className="mb-nav">
        <NavList items={items} />
      </nav>
    </aside>
  );
}

/**
 * The header may wrap onto a second row; the sidebar brand follows its real height (`--mb-brand-height` on the frame)
 * so their bottom borders line up at every width. Without it the brand keeps `--mb-header-height`.
 */
function useBrandFollowsHeader(frame: RefObject<HTMLElement | null>, header: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const [box, head] = [frame.current, header.current];
    if (!box || !head) return;
    const sync = (): void => box.style.setProperty("--mb-brand-height", `${head.getBoundingClientRect().height}px`);
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(head);
    return () => observer.disconnect();
  });
}

/** Below 800px: the header's Menu button, and the nav panel it opens over the page. */
function MenuButton({ items }: { items: NavItem[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="mb-menu-button"
        aria-label="Open menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="menu" />
        Menu
      </button>
      {open ? <MenuPanel items={items} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The nav without conditional items whose condition doesn't hold. */
function useVisibleNav(nav: NavItem[]): NavItem[] {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working).data;
  const invoices = useInvoices().data;
  const holds: Record<NonNullable<NavItem["when"]>, boolean> = {
    // Connected to Mercury, or a comparison exists.
    mercuryComparison: working && (connection?.connected === true || connection?.hasComparison === true),
    // At least one invoice, or a saved Mercury token.
    invoices: (invoices?.length ?? 0) > 0 || connection?.connected === true,
  };
  const keep = (items: NavItem[]): NavItem[] =>
    items
      .filter((item) => item.when === undefined || holds[item.when])
      .map((item) => (item.children ? { ...item, children: keep(item.children) } : item));
  return keep(nav);
}
