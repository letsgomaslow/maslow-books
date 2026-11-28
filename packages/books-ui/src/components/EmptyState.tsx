import { isValidElement, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "./Button";
import { type LoadableQuery, loadState } from "./loadState";

/** The one next step: a link to another page, or a button that does something here. */
export type EmptyAction = { label: string; to: string } | { label: string; onClick: () => void };

/**
 * One sentence (`message`) and at most one next step (`action`). The older shape (`title`, optional `description`,
 * and an `action` that is already a node) still works for the pages that haven't moved to it.
 */
export type EmptyStateProps = { action?: EmptyAction | ReactNode } & (
  | { message: string; title?: never; description?: never }
  | { title: string; description?: ReactNode; message?: never }
);

function isEmptyAction(action: EmptyAction | ReactNode): action is EmptyAction {
  return typeof action === "object" && action !== null && !isValidElement(action) && "label" in action;
}

function ActionButton({ action }: { action: EmptyAction }) {
  if ("to" in action) {
    return (
      <Link className="mb-button mb-button--primary" to={action.to}>
        {action.label}
      </Link>
    );
  }
  return (
    <Button variant="primary" onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

export function EmptyState({ message, title, description, action }: EmptyStateProps) {
  return (
    <div className="mb-empty">
      <p className="mb-empty__title">{message ?? title}</p>
      {description ? <p className="mb-empty__description">{description}</p> : null}
      {action ? (
        <div className="mb-empty__action">{isEmptyAction(action) ? <ActionButton action={action} /> : action}</div>
      ) : null}
    </div>
  );
}

/** Why a list is empty: still finding out, a count failed, nothing at all, the filters, or only the chosen period. */
export type EmptyCase = "loading" | "failed" | "yet" | "filters" | "period";

/** A count of rows: its number once known, and its error (a count that wasn't asked for has neither). */
export type CountQuery = LoadableQuery<number>;

/** The count, or why there isn't one: still loading (or the server can't be reached: `loadState`), or failed. */
function countOf(q: CountQuery): number | "loading" | "failed" {
  const state = loadState(q);
  return state.kind === "ready" ? state.data : state.kind;
}

/**
 * `period`: how many rows the chosen period has with no filters (only needed when filters are on); `all`: how many
 * the business has in any period (only needed once the period is empty). A count not asked for has no data. A count
 * that failed is "failed", never "loading" forever; one that failed because the server can't be reached stays
 * "loading" (the app-wide banner says why, spec H3).
 */
export function emptyCase(filtersActive: boolean, period: CountQuery, all: CountQuery): EmptyCase {
  if (filtersActive) {
    const inPeriod = countOf(period);
    if (typeof inPeriod !== "number") return inPeriod;
    if (inPeriod > 0) return "filters";
  }
  const anywhere = countOf(all);
  if (typeof anywhere !== "number") return anywhere;
  return anywhere > 0 ? "period" : "yet";
}
