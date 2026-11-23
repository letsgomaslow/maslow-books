import { gte, sql } from "drizzle-orm";
import { aiRuns } from "../db/schema.ts";
import type { DbOrTx } from "../ledger/audit.ts";
import { assertIsoDate } from "../reports/periods.ts";
import { isProviderId, type ProviderId } from "./types.ts";

export type ProviderUsageSummary = {
  providerId: ProviderId;
  runs: number;
  failures: number;
  inputTokens: number;
  outputTokens: number;
  /** The sum of the costs that are known (reported or estimated); runs without one are counted apart. */
  knownCostMicroUsd: bigint;
  runsWithoutCost: number;
  /** Runs whose cost is our estimate from list prices, not the provider's own figure. */
  estimatedCostRuns: number;
};

/** Every provider's runs (since `since`, a `YYYY-MM-DD` date, when given), by provider id. */
export async function aiUsageSummary(db: DbOrTx, opts: { since?: string } = {}): Promise<ProviderUsageSummary[]> {
  if (opts.since !== undefined) assertIsoDate(opts.since);
  const rows = await db
    .select({
      providerId: aiRuns.providerId,
      runs: sql<string>`count(*)::text`,
      failures: sql<string>`(count(*) filter (where not ${aiRuns.ok}))::text`,
      inputTokens: sql<string>`coalesce(sum(${aiRuns.inputTokens}), 0)::text`,
      outputTokens: sql<string>`coalesce(sum(${aiRuns.outputTokens}), 0)::text`,
      knownCost: sql<string>`coalesce(sum(${aiRuns.costMicroUsd}), 0)::text`,
      runsWithoutCost: sql<string>`(count(*) filter (where ${aiRuns.costMicroUsd} is null))::text`,
      estimatedCostRuns: sql<string>`(count(*) filter (where ${aiRuns.costSource} = 'estimate'))::text`,
    })
    .from(aiRuns)
    .where(opts.since === undefined ? undefined : gte(aiRuns.createdAt, sql`${opts.since}::date`))
    .groupBy(aiRuns.providerId)
    .orderBy(aiRuns.providerId);
  return rows.flatMap((r) =>
    isProviderId(r.providerId)
      ? [
          {
            providerId: r.providerId,
            runs: Number(r.runs),
            failures: Number(r.failures),
            inputTokens: Number(r.inputTokens),
            outputTokens: Number(r.outputTokens),
            knownCostMicroUsd: BigInt(r.knownCost),
            runsWithoutCost: Number(r.runsWithoutCost),
            estimatedCostRuns: Number(r.estimatedCostRuns),
          },
        ]
      : [],
  );
}

/** A provider with no runs. */
export const emptyUsage = (providerId: ProviderId): ProviderUsageSummary => ({
  providerId,
  runs: 0,
  failures: 0,
  inputTokens: 0,
  outputTokens: 0,
  knownCostMicroUsd: 0n,
  runsWithoutCost: 0,
  estimatedCostRuns: 0,
});
