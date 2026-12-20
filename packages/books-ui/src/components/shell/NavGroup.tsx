import { useId } from "react";
import { Link } from "react-router";
import { Badge } from "../Badge";
import { Icon } from "../icons";
import type { ClassicNavEntry, ClassicNavGroup, ClassicNavLink } from "./classicNav";
import { usePeriodSearch } from "./period";
import { useQuestionsCount } from "./useQuestionsCount";

const isGroup = (entry: ClassicNavEntry): entry is ClassicNavGroup => "children" in entry;

/**
 * The Classic nav as one list: plain links, and groups (shared by the sidebar and the narrow-width menu). `current` is
 * the one link marked `aria-current="page"` (from `activeClassicLink`), so a parent path never lights with its child.
 */
export function NavList({ entries, current }: { entries: ClassicNavEntry[]; current: ClassicNavLink | undefined }) {
  return (
    <ul className="mb-nav__list">
      {entries.map((entry) =>
        isGroup(entry) ? (
          <NavGroup key={entry.label} group={entry} current={current} />
        ) : (
          <li key={entry.to}>
            <NavEntry link={entry} current={entry === current} />
          </li>
        ),
      )}
    </ul>
  );
}

/** A group: its label is a plain label, not a link, that also names its list; the group never folds. */
function NavGroup({ group, current }: { group: ClassicNavGroup; current: ClassicNavLink | undefined }) {
  const holdsCurrent = current !== undefined && group.children.includes(current);
  const labelId = useId();
  return (
    <li className="mb-nav__group" data-current={holdsCurrent ? "true" : undefined}>
      <span className="mb-nav__group-label" id={labelId}>
        <Icon name={group.icon} />
        {group.label}
      </span>
      <ul className="mb-nav__sublist" aria-labelledby={labelId}>
        {group.children.map((child) => (
          <li key={child.to}>
            <NavEntry link={child} current={child === current} nested />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** A link that keeps the selected period; To review carries the waiting count. */
export function NavEntry(props: { link: ClassicNavLink; current: boolean; nested?: boolean }) {
  return props.link.badge === "questions" ? <CountedEntry {...props} /> : <EntryLink {...props} count={null} />;
}

function CountedEntry(props: { link: ClassicNavLink; current: boolean; nested?: boolean }) {
  return <EntryLink {...props} count={useQuestionsCount()} />;
}

function EntryLink({
  link,
  current,
  nested = false,
  count,
}: {
  link: ClassicNavLink;
  current: boolean;
  nested?: boolean;
  count: number | null;
}) {
  const search = usePeriodSearch();
  return (
    <Link
      to={{ pathname: link.to, search }}
      className={`mb-nav__link${nested ? " mb-nav__link--nested" : ""}`}
      aria-current={current ? "page" : undefined}
      aria-label={count ? `${link.label}, ${count} waiting` : undefined}
    >
      {link.icon ? <Icon name={link.icon} /> : null}
      <span className="mb-nav__label">{link.label}</span>
      {count ? <Badge tone="count">{String(count)}</Badge> : null}
    </Link>
  );
}
