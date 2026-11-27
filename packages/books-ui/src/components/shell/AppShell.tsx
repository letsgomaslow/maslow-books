import type { ReactNode } from "react";
import { useEffect, useId, useState } from "react";
import { Navigate, NavLink, useLocation } from "react-router";
import { useInvoices, useMercuryConnection, useReceipts, useTasks } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { Icon } from "../icons";
import { ToastProvider } from "../Toast";
import { CompanySwitcher } from "./CompanySwitcher";
import { DemoBanner } from "./DemoBanner";
import { activeNavItem, isGroupCurrent, type NavItem } from "./nav";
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

function NavList({ items }: { items: NavItem[] }) {
  return (
    <ul className="mb-nav__list">
      {items.map((item) =>
        item.children ? (
          <NavGroup key={item.label} item={item} />
        ) : (
          <li key={item.to}>
            <NavEntry item={item} />
          </li>
        ),
      )}
    </ul>
  );
}

/** A group: its label is not a link. A collapsible group's label is the button that shows or hides its items. */
function NavGroup({ item }: { item: NavItem }) {
  const { pathname } = useLocation();
  const current = isGroupCurrent(item, pathname);
  const listId = useId();
  const [open, setOpen] = useRememberedOpen(item.collapsible?.storageKey, current);
  const label = (
    <>
      {item.icon ? <Icon name={item.icon} /> : null}
      {item.label}
    </>
  );
  const shown = !item.collapsible || open;
  return (
    <li className="mb-nav__group" data-current={current ? "true" : undefined}>
      {item.collapsible ? (
        <button
          type="button"
          className="mb-nav__group-label mb-nav__group-toggle"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen(!open)}
        >
          {label}
          <span className="mb-nav__chevron" aria-hidden="true">
            <Icon name={open ? "chevronUp" : "chevronDown"} />
          </span>
        </button>
      ) : (
        <span className="mb-nav__group-label">{label}</span>
      )}
      {/* The accountant's items keep their accounting labels (`data-cpa-word`). */}
      <ul id={listId} className="mb-nav__sublist" hidden={!shown} data-cpa-word={item.collapsible ? "" : undefined}>
        {item.children?.map((child) => (
          <li key={child.to}>
            <NavEntry item={child} nested />
          </li>
        ))}
      </ul>
    </li>
  );
}

/**
 * Open or closed, remembered in `localStorage` under `key` (without one, always open). A group opens on its own when
 * the current page is inside it, whatever was stored.
 */
function useRememberedOpen(key: string | undefined, current: boolean): [boolean, (open: boolean) => void] {
  const [open, setOpenState] = useState(() => current || readOpen(key));
  const setOpen = (next: boolean): void => {
    setOpenState(next);
    writeOpen(key, next);
  };
  useEffect(() => {
    if (current) setOpenState(true);
  }, [current]);
  return [open, setOpen];
}

function readOpen(key: string | undefined): boolean {
  if (!key) return true;
  try {
    return localStorage.getItem(key) === "open";
  } catch {
    return false;
  }
}

function writeOpen(key: string | undefined, open: boolean): void {
  if (!key) return;
  try {
    localStorage.setItem(key, open ? "open" : "closed");
  } catch {
    // Not remembered; the group still works.
  }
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
