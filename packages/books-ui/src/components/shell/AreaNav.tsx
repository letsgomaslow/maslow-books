import { useRef } from "react";
import { Link, useLocation } from "react-router";
import { useInvoices, useMercuryConnection } from "../../api/hooks";
import { useCompany } from "../../api/provider";
import { markerStyle, useSlidingMarker } from "../useSlidingMarker";
import { type AreaId, activeArea, activeNavItem, areaPages, type NavItem } from "./nav";
import { usePeriodSearch } from "./period";

type Conditions = Parameters<typeof areaPages>[1];

const NO_CONDITIONS: Conditions = { mercuryComparison: false, invoices: false };

/**
 * Whether the conditional nav links show, in both shells (Coach's Money pills and the Classic sidebar): Mercury
 * comparison once connected to Mercury or a comparison exists, and Invoices with an invoice or a saved Mercury token.
 */
export function useNavConditions(): Conditions {
  const { company } = useCompany();
  const working = company?.kind === "working" && !company.isDemo;
  const connection = useMercuryConnection(working).data;
  const invoices = useInvoices().data;
  return {
    mercuryComparison: working && (connection?.connected === true || connection?.hasComparison === true),
    invoices: (invoices?.length ?? 0) > 0 || connection?.connected === true,
  };
}

/** The pill links, the current one marked (a marker slides under it, even across screens: each screen renders its own pills); each keeps the selected
 * period. */
function Pills({ area, pages, pathname }: { area: AreaId; pages: NavItem[]; pathname: string }) {
  const current = activeNavItem(pages, pathname);
  const search = usePeriodSearch();
  const nav = useRef<HTMLElement>(null);
  const marker = useSlidingMarker(nav, '[aria-current="page"]', [current, pages.length], area);
  return (
    <nav
      ref={nav}
      aria-label="In this section"
      className="mb-pills"
      data-sliding={marker ? "" : undefined}
      data-arriving={marker?.arriving ? "" : undefined}
    >
      {pages.map((page) => (
        <Link
          key={page.to}
          to={{ pathname: page.to, search }}
          className="mb-pills__link"
          aria-current={page === current ? "page" : undefined}
        >
          <span className="mb-marker-label">{page.label}</span>
        </Link>
      ))}
      {marker ? <span className="mb-marker mb-pills__marker" aria-hidden="true" style={markerStyle(marker)} /> : null}
    </nav>
  );
}

function MoneyPills({ pathname }: { pathname: string }) {
  return <Pills area="money" pages={areaPages("money", useNavConditions())} pathname={pathname} />;
}

/**
 * The current area's pages as pills under the page title (spec §6.4, §8.9): Money, Taxes and Settings. Home and
 * Questions have none. Only Money reads what its conditional pills need.
 */
export function AreaNav() {
  const { pathname } = useLocation();
  const area = activeArea(pathname);
  if (area === "home" || area === "questions") return null;
  if (area === "money") return <MoneyPills pathname={pathname} />;
  return <Pills area={area} pages={areaPages(area, NO_CONDITIONS)} pathname={pathname} />;
}
