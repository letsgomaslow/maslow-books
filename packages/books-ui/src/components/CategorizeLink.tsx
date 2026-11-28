import { Link } from "react-router";
import { useTransactions } from "../api/hooks";
import type { IsoDate } from "../api/types";

export interface CategorizeLinkProps {
  /** The window to look at: the same dates the check counted. */
  from: IsoDate;
  to: IsoDate;
  className?: string;
  /** What to show instead when the window has no uncategorized transactions to open (or while that loads). */
  fallback?: { to: string; label: string };
}

/**
 * "Categorize {n} transactions": All transactions filtered to the ones still uncategorized in a window (A10). The
 * count is asked of the transactions list itself, so it is the number of rows the link opens. With none to open
 * (activity that only the accounting view shows) or while it loads, the `fallback` link shows, or nothing.
 */
export function CategorizeLink({ from, to, className, fallback }: CategorizeLinkProps) {
  const found = useTransactions({ from, to, badges: ["uncategorized"], limit: 1 });
  const n = found.data?.total ?? 0;
  if (n === 0) {
    return fallback ? (
      <Link className={className} to={fallback.to}>
        {fallback.label}
      </Link>
    ) : null;
  }
  return (
    <Link className={className} to={`/transactions?method=uncategorized&from=${from}&to=${to}`}>
      {`Categorize ${n} ${n === 1 ? "transaction" : "transactions"}`}
    </Link>
  );
}
