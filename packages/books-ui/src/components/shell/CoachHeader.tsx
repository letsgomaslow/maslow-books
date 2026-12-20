import { useRef } from "react";
import { Link, useLocation } from "react-router";
import { Badge } from "../Badge";
import { Button } from "../Button";
import { Icon } from "../icons";
import { MaslowLogo } from "../MaslowLogo";
import { markerStyle, useSlidingMarker } from "../useSlidingMarker";
import { CompanySwitcher } from "./CompanySwitcher";
import { activeArea, COACH_AREAS } from "./nav";
import { usePeriodSearch } from "./period";
import { SyncButton } from "./SyncButton";
import { setBooksStyle } from "./style";
import { useQuestionsCount } from "./useQuestionsCount";

export interface CoachHeaderProps {
  /** Below 800px: the mark, the page's name, a compact switcher, Sync as an icon and `?`; the tabs go to the bottom bar. */
  narrow: boolean;
  /** Onboarding: no tabs anywhere, so setup has one way forward. */
  tabs: boolean;
  /** The open page's title, shown beside the mark when narrow. */
  pageName: string;
}

/**
 * The five areas as links, in the header (wide) or the bottom bar (narrow); only one of the two is ever rendered.
 * Each keeps the selected period. The current area has `aria-current="page"` and the marker beneath it, which slides
 * to the next current tab; Questions carries the waiting count.
 */
export function MainTabs({ placement }: { placement: "header" | "bottom" }) {
  const { pathname } = useLocation();
  const current = activeArea(pathname);
  const search = usePeriodSearch();
  const waiting = useQuestionsCount();
  const block = placement === "header" ? "mb-tabs" : "mb-bottom-tabs";
  const nav = useRef<HTMLElement>(null);
  const marker = useSlidingMarker(nav, '[aria-current="page"]', [current, placement, waiting ?? 0]);
  return (
    <nav ref={nav} aria-label="Main" className={block} data-sliding={marker ? "" : undefined}>
      {COACH_AREAS.map((area) => {
        const count = area.id === "questions" ? waiting : null;
        return (
          <Link
            key={area.id}
            to={{ pathname: area.to, search }}
            className={`${block}__link`}
            aria-current={area.id === current ? "page" : undefined}
            aria-label={count ? `${area.label}, ${count} waiting` : undefined}
          >
            {placement === "bottom" ? <Icon name={area.icon} size={20} /> : null}
            <span className={`${block}__label`}>{area.label}</span>
            {count ? <Badge tone="count">{String(count)}</Badge> : null}
          </Link>
        );
      })}
      {marker ? <span className={`mb-marker ${block}__marker`} aria-hidden="true" style={markerStyle(marker)} /> : null}
    </nav>
  );
}

/**
 * The sticky header (spec §6.2, §6.3): brand, tabs, then (wide only, not in onboarding) the Classic view switch, the
 * business switcher, Sync and `?` (Help). Phones switch style in Settings › Look.
 */
export function CoachHeader({ narrow, tabs, pageName }: CoachHeaderProps) {
  return (
    <header className={`mb-header${narrow ? " mb-header--narrow" : ""}`}>
      <span className="mb-brand">
        <MaslowLogo variant={narrow ? "mark" : "full"} />
      </span>
      {narrow ? <span className="mb-header__page">{pageName}</span> : null}
      {tabs && !narrow ? <MainTabs placement="header" /> : null}
      <div className="mb-header__tools">
        {tabs && !narrow ? (
          <Button variant="ghost" size="sm" className="mb-header__style" onClick={() => setBooksStyle("classic")}>
            Classic view
          </Button>
        ) : null}
        <CompanySwitcher compact={narrow} />
        <SyncButton compact={narrow} />
        <Link className="mb-header__help" to="/help" aria-label="Help">
          <span aria-hidden="true">?</span>
        </Link>
      </div>
    </header>
  );
}
