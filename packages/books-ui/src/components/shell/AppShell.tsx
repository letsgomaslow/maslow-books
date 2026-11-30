import type { ReactNode, RefObject } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { useCompany } from "../../api/provider";
import { Icon } from "../icons";
import { ToastProvider } from "../Toast";
import { BottomTabs } from "./BottomTabs";
import { CoachHeader } from "./CoachHeader";
import { DemoBanner } from "./DemoBanner";
import { PageNameContext } from "./PageHeader";
import { PageSettle } from "./PageSettle";
import { UnreachableBanner } from "./UnreachableBanner";
import { useNarrow } from "./useNarrow";

export const MIRROR_BANNER = "Mercury mirror — read-only copy for comparison";

export interface AppShellProps {
  children?: ReactNode;
}

/** Paths that work with no business at all (the welcome screen and onboarding); never redirected. */
const NO_BUSINESS_PATHS = ["/welcome", "/onboarding"];

/** The onboarding wizard: shown without the tabs, so setup has one way forward. */
const isOnboarding = (pathname: string): boolean => pathname === "/onboarding" || pathname.startsWith("/onboarding/");

/**
 * A new page opens at its top: `<main>` is the page's scroller and would otherwise keep the last page's offset. Only a
 * change of pathname resets it (a query or hash change on the same page keeps the place). The reset is a layout
 * effect, and every layout effect of a commit runs before any passive effect; `useHashTarget` scrolls to a linked item
 * in a passive effect (`useEffect`), so it always runs after the reset and its scroll is kept.
 */
function useTopOnNewPage(main: RefObject<HTMLElement | null>, pathname: string): void {
  const last = useRef(pathname);
  useLayoutEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    if (main.current) main.current.scrollTop = 0;
  }, [main, pathname]);
}

/**
 * App frame (spec §6.2, §6.3): the mirror or demo banner, the header with the five tabs, then the page; below 800px
 * the tabs move to a bottom bar after the page. With no business at all (the list loaded, and empty) it sends the user
 * to `/welcome`. Onboarding shows without the tabs.
 */
export function AppShell({ children }: AppShellProps) {
  const { company, isLoading, error } = useCompany();
  const { pathname } = useLocation();
  const [pageName, setPageName] = useState("");
  const noBusiness = !isLoading && !error && company === null;
  const bare = isOnboarding(pathname);
  const narrow = useNarrow();
  const main = useRef<HTMLElement>(null);
  useTopOnNewPage(main, pathname);
  if (noBusiness && !NO_BUSINESS_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return <Navigate to="/welcome" replace />;
  }
  return (
    <ToastProvider resetKey={company?.id ?? null}>
      <div className={`mb-app${narrow ? " mb-app--narrow" : ""}`}>
        <a className="mb-skip" href="#main">
          Skip to content
        </a>
        <UnreachableBanner />
        {company?.kind === "mirror" ? (
          <div className="mb-banner" role="note">
            <Icon name="lock" />
            <span>{MIRROR_BANNER}</span>
          </div>
        ) : null}
        {company?.isDemo ? <DemoBanner /> : null}
        <CoachHeader narrow={narrow} tabs={!bare} pageName={pageName} />
        <main ref={main} id="main" className="mb-content" tabIndex={-1}>
          <PageNameContext.Provider value={setPageName}>
            <PageSettle>{children}</PageSettle>
          </PageNameContext.Provider>
        </main>
        {narrow && !bare ? <BottomTabs /> : null}
      </div>
    </ToastProvider>
  );
}
