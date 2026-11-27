import type { ReactNode } from "react";
import { useState } from "react";
import { Navigate, NavLink, useLocation } from "react-router";
import { useMercuryConnection, useReceipts, useTasks } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { Icon } from "../icons";
import { ToastProvider } from "../Toast";
import { CompanySwitcher } from "./CompanySwitcher";
import { DemoBanner } from "./DemoBanner";
import { activeNavItem, type NavItem } from "./nav";
import { PageTitleSlot } from "./PageHeader";
import { PeriodPicker } from "./PeriodPicker";
import { SyncButton } from "./SyncButton";
import { UnreachableBanner } from "./UnreachableBanner";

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
  if (noBusiness && !NO_BUSINESS_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return <Navigate to="/welcome" replace />;
  }
  return (
    <ToastProvider resetKey={company?.id ?? null}>
      <div className={`mb-app${bare ? " mb-app--bare" : ""}`}>
        <a className="mb-skip" href="#main">
          Skip to content
        </a>
        {bare ? null : <Sidebar items={shown} />}
        <div className="mb-main">
          <UnreachableBanner />
          {company?.kind === "mirror" ? (
            <div className="mb-banner" role="note">
              <Icon name="lock" />
              <span>{MIRROR_BANNER}</span>
            </div>
          ) : null}
          {company?.isDemo ? <DemoBanner /> : null}
          <header className="mb-header">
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

/** The nav without conditional items whose condition doesn't hold (Mercury comparison: connected or compared). */
function useVisibleNav(nav: NavItem[]): NavItem[] {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working).data;
  const comparison = working && (connection?.connected === true || connection?.hasComparison === true);
  return nav.filter((item) => item.when !== "mercuryComparison" || comparison);
}

function NavList({ items }: { items: NavItem[] }) {
  return (
    <ul className="mb-nav__list">
      {items.map((item) =>
        item.children ? (
          <li key={item.to} className="mb-nav__group">
            <span className="mb-nav__group-label">
              {item.icon ? <Icon name={item.icon} /> : null}
              {item.label}
            </span>
            <ul className="mb-nav__sublist">
              {item.children.map((child) => (
                <li key={child.to}>
                  <NavEntry item={child} nested />
                </li>
              ))}
            </ul>
          </li>
        ) : (
          <li key={item.to}>
            <NavEntry item={item} />
          </li>
        ),
      )}
    </ul>
  );
}

/** `?from=…&to=…` of the current URL, so moving between screens keeps the selected period. */
function usePeriodSearch(): string {
  const { search } = useLocation();
  const current = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const key of ["from", "to"]) {
    const value = current.get(key);
    if (value) kept.set(key, value);
  }
  const qs = kept.toString();
  return qs ? `?${qs}` : "";
}

function NavEntry({ item, nested = false }: { item: NavItem; nested?: boolean }) {
  const search = usePeriodSearch();
  return (
    <NavLink
      to={{ pathname: item.to, search }}
      end={item.to === "/"}
      className={`mb-nav__link${nested ? " mb-nav__link--nested" : ""}`}
    >
      {item.icon ? <Icon name={item.icon} /> : null}
      <span className="mb-nav__label">{item.label}</span> {item.badge === "openTasks" ? <OpenTaskCount /> : null}
      {item.badge === "receiptsInbox" ? <ReceiptInboxCount /> : null}
    </NavLink>
  );
}

/** Receipts waiting for a match. */
function ReceiptInboxCount() {
  const count = useReceipts("needsReview").data?.length ?? 0;
  if (count === 0) return null;
  return <span className="mb-nav__count">{`${count} to match`}</span>;
}

function OpenTaskCount() {
  const tasks = useTasks({ status: "open" });
  const count = tasks.data?.length ?? 0;
  if (count === 0) return null;
  return <span className="mb-nav__count">{`${count} open`}</span>;
}
