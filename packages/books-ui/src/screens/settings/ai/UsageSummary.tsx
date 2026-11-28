import { useAiUsage } from "../../../api/hooks";
import type { AiProviderListing, AiUsageSummary, IsoDate } from "../../../api/types";
import { ErrorAlert } from "../../../components/ErrorAlert";
import { loadState } from "../../../components/loadState";
import { formatCents } from "../../../format/money";

/** Micro-USD as dollars, rounded to the cent ("$0.42"); a cost under half a cent is "under $0.01". */
function dollars(microUsd: string): string {
  const micro = BigInt(microUsd);
  const cents = (micro + 5_000n) / 10_000n;
  return micro > 0n && cents === 0n ? "under $0.01" : `$${formatCents(cents)}`;
}

/**
 * The cost as text: the provider's own figure ("$0.42"), our estimate from list prices ("$0.42 est."), or "not
 * reported". A subscription CLI's estimate is what the runs would cost on the API, not a charge.
 */
export function costText(u: AiUsageSummary, personalUseOnly: boolean): string {
  if (u.runs === 0) return "$0.00";
  if (u.runsWithoutCost === u.runs) return "not reported";
  const estimated = u.estimatedCostRuns > 0;
  const parts = [estimated ? `${dollars(u.knownCostMicroUsd)} est.` : dollars(u.knownCostMicroUsd)];
  if (u.runsWithoutCost > 0) parts.push(`${u.runsWithoutCost} not reported`);
  if (estimated && personalUseOnly) parts.push("included in your subscription");
  return parts.join(" · ");
}

const count = (n: number): string => n.toLocaleString("en-US");

/** Per provider, the runs since `since` (the last 30 days): runs, failures, tokens in and out, and cost. Collapsed. */
export function UsageSummary({ providers, since }: { providers: AiProviderListing[]; since: IsoDate }) {
  const usage = useAiUsage({ since });
  const byId = new Map(providers.map((p) => [p.descriptor.id, p.descriptor]));
  const load = loadState(usage);
  if (load.kind === "failed") return <ErrorAlert message={`Could not load AI usage: ${load.error.message}`} />;
  if (!usage.data) return <p className="mb-report__loading">Loading AI usage…</p>;
  const rows = usage.data.filter((u) => u.runs > 0);
  return (
    <details className="mb-ai__usage">
      <summary>Usage details</summary>
      {rows.length === 0 ? (
        <p className="mb-muted">No AI runs in the last 30 days.</p>
      ) : (
        <table className="mb-mini-table">
          <caption className="mb-mini-table__caption">AI usage, last 30 days</caption>
          <thead>
            <tr>
              <th scope="col">Provider</th>
              <th scope="col">Runs</th>
              <th scope="col">Failures</th>
              <th scope="col">Tokens in</th>
              <th scope="col">Tokens out</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => {
              const descriptor = byId.get(u.providerId);
              return (
                <tr key={u.providerId}>
                  <th scope="row">{descriptor?.label ?? u.providerId}</th>
                  <td>{count(u.runs)}</td>
                  <td>{count(u.failures)}</td>
                  <td>{count(u.inputTokens)}</td>
                  <td>{count(u.outputTokens)}</td>
                  <td>{costText(u, descriptor?.personalUseOnly ?? false)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </details>
  );
}
