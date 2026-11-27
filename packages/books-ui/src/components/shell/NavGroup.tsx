import { useEffect, useId, useState } from "react";
import { NavLink, useLocation } from "react-router";
import { useReceipts, useTasks } from "../../api/hooks";
import { Icon } from "../icons";
import { isGroupCurrent, type NavItem } from "./nav";

/** The nav as one list: plain links, and groups (shared by the sidebar and the narrow-width menu). */
export function NavList({ items }: { items: NavItem[] }) {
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
