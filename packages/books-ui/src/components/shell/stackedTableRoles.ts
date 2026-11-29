import { useEffect } from "react";

/**
 * A stacked owner table (`table.mb-stack`) changes `display` on its table, rows and cells on a phone, and WebKit then
 * drops their table semantics for VoiceOver. Stating the roles keeps them. They are set here, on the DOM, because
 * in JSX the linter strips roles equal to the element's own (`noRedundantRoles`), and one place covers every table.
 */
const ROLES: [selector: string, role: string][] = [
  ["table.mb-stack", "table"],
  ["table.mb-stack > thead, table.mb-stack > tbody, table.mb-stack > tfoot", "rowgroup"],
  ["table.mb-stack tr", "row"],
  ['table.mb-stack th[scope="col"]', "columnheader"],
  ['table.mb-stack th[scope="row"]', "rowheader"],
  ["table.mb-stack td", "cell"],
];

/** Gives every stacked table under `root` its explicit roles (an element that already has a role keeps it). */
export function applyStackedTableRoles(root: ParentNode): void {
  for (const [selector, role] of ROLES) {
    for (const el of root.querySelectorAll(selector)) {
      if (!el.hasAttribute("role")) el.setAttribute("role", role);
    }
  }
}

/** Keeps the roles on every stacked table under `root`, including tables and rows rendered later. */
export function useStackedTableRoles(root: HTMLElement | null): void {
  useEffect(() => {
    if (!root) return;
    applyStackedTableRoles(root);
    // Only added nodes matter (setting a role is an attribute change, so this never feeds itself).
    const observer = new MutationObserver(() => applyStackedTableRoles(root));
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [root]);
}
