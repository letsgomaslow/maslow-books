import type { LedgerNode } from "../../api/types";

/** "Create a rule for 'BLUEBIRD OFFICE SUPPLY' → Office Supplies", after a categorization the owner saved. */
export interface RuleOffer {
  entryId: string;
  payee: string;
  ledgerName: string;
}

export const ruleOfferLabel = (o: RuleOffer): string => `Create a rule for '${o.payee}' → ${o.ledgerName}`;

/** The ledger's name anywhere in the chart, or null. */
export function ledgerNameOf(nodes: readonly LedgerNode[], id: string): string | null {
  for (const n of nodes) {
    if (n.id === id) return n.name;
    const hit = ledgerNameOf(n.children, id);
    if (hit) return hit;
  }
  return null;
}
