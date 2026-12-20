import { useId } from "react";
import { Link } from "react-router";
import { Badge } from "../Badge";
import { Icon } from "../icons";
import type { ClassicNavEntry, ClassicNavGroup, ClassicNavLink } from "./classicNav";
import { usePeriodSearch } from "./period";
import { useQuestionsCount, useQuestionsSummary } from "./useQuestionsCount";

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

/** A group: its label is a plain label, not a link, that also names its list; the group is always open. */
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

type EntryProps = { link: ClassicNavLink; current: boolean; nested?: boolean };

/** A link that keeps the selected period; To review carries the waiting count, Receipts the receipts to match. */
export function NavEntry(props: EntryProps) {
  if (props.link.badge === "questions") return <QuestionsEntry {...props} />;
  if (props.link.badge === "receipts") return <ReceiptsEntry {...props} />;
  return <EntryLink {...props} count={null} />;
}

function QuestionsEntry(props: EntryProps) {
  const count = useQuestionsCount();
  return <EntryLink {...props} count={count ? { badge: String(count), name: `${count} waiting` } : null} />;
}

/** The receipts waiting for a match (the same list To review counts), shown as on 2026-11-27: "2 to match". */
function ReceiptsEntry(props: EntryProps) {
  const waiting = useQuestionsSummary().receipts;
  const text = waiting ? `${waiting} to match` : null;
  return <EntryLink {...props} count={text ? { badge: text, name: text } : null} />;
}

function EntryLink({
  link,
  current,
  nested = false,
  count,
}: EntryProps & {
  /** The badge's text and the words it adds to the link's name; null for no badge. */
  count: { badge: string; name: string } | null;
}) {
  const search = usePeriodSearch();
  return (
    <Link
      to={{ pathname: link.to, search }}
      className={`mb-nav__link${nested ? " mb-nav__link--nested" : ""}`}
      aria-current={current ? "page" : undefined}
      aria-label={count ? `${link.label}, ${count.name}` : undefined}
    >
      {link.icon ? <Icon name={link.icon} /> : null}
      <span className="mb-nav__label">{link.label}</span>
      {count ? <Badge tone="count">{count.badge}</Badge> : null}
    </Link>
  );
}
