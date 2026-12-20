import type { ReactNode, RefObject } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation } from "react-router";
import { useCompany } from "../../api/provider";
import { Icon } from "../icons";
import { ToastProvider } from "../Toast";
import { BottomTabs } from "./BottomTabs";
import { ClassicPeriodBar, ClassicSidebar, ClassicTopBar } from "./ClassicShell";
import { CoachHeader } from "./CoachHeader";
import { DemoBanner } from "./DemoBanner";
import { ClassicTitleSlot, PageNameContext } from "./PageHeader";
import { PageSettle } from "./PageSettle";
import { StyleFromUrl, takeSwitchFocus, useBooksStyle } from "./style";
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
 * After a switch button changed the style, focus goes to the new shell's switch button ("Coach view" in Classic's
 * sidebar, "Classic view" in Coach's wide header), so keyboard and screen-reader users keep their place. Where the new
 * shell shows none (Coach below 800px) it goes to the page. A style change from elsewhere (Settings, a link, another
 * tab) leaves focus alone.
 */
function useFocusAfterSwitch(classic: boolean): void {
  const last = useRef(classic);
  useEffect(() => {
    if (last.current === classic) return;
    last.current = classic;
    if (!takeSwitchFocus()) return;
    const button = document.querySelector<HTMLElement>(classic ? ".mb-sidebar__style" : ".mb-header__style");
    (button ?? document.getElementById("main"))?.focus();
  }, [classic]);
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

/** The frame's classes: Classic adds its scope, and room for the sidebar when it shows. */
function frameClass(classic: boolean, sidebar: boolean, narrow: boolean): string {
  const classes = [
    "mb-app",
    classic ? "mb-app--classic" : "",
    sidebar ? "mb-app--sidebar" : "",
    narrow ? "mb-app--narrow" : "",
  ];
  return classes.filter(Boolean).join(" ");
}

/**
 * App frame, shared by both styles: the skip link, the banners, the page (one `<main>` that stays mounted when the
 * style changes, so the open page keeps its state) and its toasts. Only the chrome follows the style: Coach's header
 * with the five tabs (below 800px a bottom bar after the page, spec §6.2, §6.3), or Classic's sidebar (wide) and top
 * bar (spec R3, R8). With no business at all (the list loaded, and empty) it sends the user to `/welcome`.
 * Onboarding shows without the tabs, the sidebar or the Menu, so setup has one way forward.
 */
export function AppShell({ children }: AppShellProps) {
  const { company, isLoading, error } = useCompany();
  const { pathname } = useLocation();
  const [pageName, setPageName] = useState("");
  const classic = useBooksStyle() === "classic";
  const noBusiness = !isLoading && !error && company === null;
  const bare = isOnboarding(pathname);
  const narrow = useNarrow();
  const sidebar = classic && !narrow && !bare;
  const main = useRef<HTMLElement>(null);
  // Beside the sidebar the page's header goes into the top bar, as on 2026-11-27 (F3).
  const [titleSlot, setTitleSlot] = useState<HTMLElement | null>(null);
  const top = useMemo(() => (sidebar ? { slot: titleSlot } : null), [sidebar, titleSlot]);
  useTopOnNewPage(main, pathname);
  useFocusAfterSwitch(classic);
  if (noBusiness && !NO_BUSINESS_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    return <Navigate to="/welcome" replace />;
  }
  return (
    <ToastProvider resetKey={company?.id ?? null}>
      <StyleFromUrl />
      <div className={frameClass(classic, sidebar, narrow)}>
        <SkipLink />
        {sidebar ? <ClassicSidebar /> : null}
        <Banners mirror={company?.kind === "mirror"} demo={company?.isDemo === true} />
        {classic ? (
          <ClassicTopBar
            narrow={narrow}
            menu={!bare}
            brand={!sidebar}
            pageName={pageName}
            titleSlot={sidebar ? setTitleSlot : undefined}
          />
        ) : (
          <CoachHeader narrow={narrow} tabs={!bare} pageName={pageName} />
        )}
        {sidebar ? <ClassicPeriodBar /> : null}
        <main ref={main} id="main" className="mb-content" tabIndex={-1}>
          <PageNameContext.Provider value={setPageName}>
            <ClassicTitleSlot.Provider value={top}>
              <PageSettle>{children}</PageSettle>
            </ClassicTitleSlot.Provider>
          </PageNameContext.Provider>
        </main>
        {!classic && narrow && !bare ? <BottomTabs /> : null}
      </div>
    </ToastProvider>
  );
}
