// "Categorize for you" after a statement file is added, and on the owner's ask from Questions: the same step Mercury's
// sync runs (spec §5.2). Rows waiting in Uncategorized take the payee's last approved category, then AI suggests the
// rest when "Categorize new transactions with AI" is on. Every write stays `unreviewed` for the owner's OK.
import type { AiRegistry } from "../ai/registry.ts";
import { type CategorizeOutcome, categorizeWaiting } from "../categorize/categorize.ts";
import { detectCleanupTasks } from "../cleanup/detectors.ts";
import type { BooksDb } from "../db/client.ts";

/**
 * Categorizes the company's waiting rows (the demo business's included) and runs the cleanup detectors again. It never
 * throws: adding a file already succeeded, so an unexpected failure reads as `aiFailed` (`PROVIDER_ERROR`) with the
 * counts it had, or zero.
 */
export async function categorizeWaitingRows(
  db: BooksDb,
  registry: AiRegistry | null,
  companyId: string,
  opts: { today: string },
  actor: string,
): Promise<CategorizeOutcome> {
  let outcome: CategorizeOutcome | null = null;
  try {
    // The owner asked (a file they added, or "Suggest categories"), so the demo business takes part too.
    outcome = await categorizeWaiting(db, registry, companyId, { ...opts, includeDemo: true }, actor);
    await detectCleanupTasks(db, companyId, { asOf: opts.today });
    return outcome;
  } catch {
    return outcome ?? { status: "aiFailed", code: "PROVIDER_ERROR", sameAsLast: 0, left: 0 };
  }
}
