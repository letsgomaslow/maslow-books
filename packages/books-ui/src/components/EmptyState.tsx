import { isValidElement, type ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "./Button";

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

/** Why a list is empty: still finding out, nothing at all, the filters, or only the chosen period. */
export type EmptyCase = "loading" | "yet" | "filters" | "period";

/**
 * `period`: how many rows the chosen period has with no filters (only needed when filters are on); `all`: how many
 * the business has in any period (only needed once the period is empty). A count not asked for may be undefined.
 */
export function emptyCase(filtersActive: boolean, period: number | undefined, all: number | undefined): EmptyCase {
  if (filtersActive) {
    if (period === undefined) return "loading";
    if (period > 0) return "filters";
  }
  if (all === undefined) return "loading";
  return all > 0 ? "period" : "yet";
}
