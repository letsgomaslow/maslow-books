import type { ReactNode, RefObject } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { useCompany } from "../../api/provider";
import { Icon } from "../icons";
import { ToastProvider } from "../Toast";
import { BottomTabs } from "./BottomTabs";
import { ClassicSidebar, ClassicTopBar } from "./ClassicShell";
import { CoachHeader } from "./CoachHeader";
import { DemoBanner } from "./DemoBanner";
import { PageNameContext } from "./PageHeader";
import { PageSettle } from "./PageSettle";
import { StyleFromUrl, useBooksStyle } from "./style";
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

/** The banners over the page in both styles: the server can't be reached, the read-only mirror, the demo. */
function Banners({ mirror, demo }: { mirror: boolean; demo: boolean }) {
  return (
    <>
      <UnreachableBanner />
      {mirror ? (
        <div className="mb-banner" role="note">
          <Icon name="lock" />
          <span>{MIRROR_BANNER}</span>
        </div>
      ) : null}
      {demo ? <DemoBanner /> : null}
    </>
  );
}

function SkipLink() {
  return (
    <a className="mb-skip" href="#main">
      Skip to content
    </a>
  );
}

interface FrameProps {
  narrow: boolean;
  /** Onboarding: no tabs, sidebar or Menu, so setup has one way forward. */
  bare: boolean;
  pageName: string;
  banners: ReactNode;
  page: ReactNode;
}

/** Coach (spec §6.2, §6.3): banners, the header with the five tabs, the page; below 800px the tabs go to a bottom bar. */
function CoachFrame({ narrow, bare, pageName, banners, page }: FrameProps) {
  return (
    <div className={`mb-app${narrow ? " mb-app--narrow" : ""}`}>
      <SkipLink />
      {banners}
      <CoachHeader narrow={narrow} tabs={!bare} pageName={pageName} />
      {page}
      {narrow && !bare ? <BottomTabs /> : null}
    </div>
  );
}

/** Classic (spec R3, R8): the sidebar (wide, not onboarding) beside a column of banners, the top bar and the page. */
function ClassicFrame({ narrow, bare, pageName, banners, page }: FrameProps) {
  return (
    <div className={`mb-app mb-app--classic${narrow ? " mb-app--narrow" : ""}`}>
      <SkipLink />
      {narrow || bare ? null : <ClassicSidebar />}
      <div className="mb-main">
        {banners}
        <ClassicTopBar narrow={narrow} menu={!bare} pageName={pageName} />
        {page}
      </div>
    </div>
  );
}

/**
 * App frame, shared by both styles (the skip link, the banners, the page and its toasts), with the chrome chosen by
 * the style: Coach's header and tabs, or Classic's sidebar and top bar. With no business at all (the list loaded, and
 * empty) it sends the user to `/welcome`. Onboarding shows without the tabs or the sidebar.
 */
export function AppShell({ children }: AppShellProps) {
  const { company, isLoading, error } = useCompany();
  const { pathname } = useLocation();
  const [pageName, setPageName] = useState("");
  const style = useBooksStyle();
  const noBusiness = !isLoading && !error && company === null;
  const narrow = useNarrow();
  const main = useRef<HTMLElement>(null);
  useTopOnNewPage(main, pathname);
  if (noBusiness && !NO_BUSINESS_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return <Navigate to="/welcome" replace />;
  }
  const Frame = style === "classic" ? ClassicFrame : CoachFrame;
  return (
    <ToastProvider resetKey={company?.id ?? null}>
      <StyleFromUrl />
      <Frame
        narrow={narrow}
        bare={isOnboarding(pathname)}
        pageName={pageName}
        banners={<Banners mirror={company?.kind === "mirror"} demo={company?.isDemo === true} />}
        page={
          <main ref={main} id="main" className="mb-content" tabIndex={-1}>
            <PageNameContext.Provider value={setPageName}>
              <PageSettle>{children}</PageSettle>
            </PageNameContext.Provider>
          </main>
        }
      />
    </ToastProvider>
  );
}
