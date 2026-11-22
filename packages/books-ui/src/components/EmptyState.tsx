import type { ReactNode } from "react";

export interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  /** Usually one Button. */
  action?: ReactNode;
}

export function EmptyState({ title, description, action }: EmptyStateProps) {
  return (
    <div className="mb-empty">
      <p className="mb-empty__title">{title}</p>
      {description ? <p className="mb-empty__description">{description}</p> : null}
      {action ? <div className="mb-empty__action">{action}</div> : null}
    </div>
  );
}
