// API list prices, used only to estimate a run's cost when the provider doesn't report one.
// Prices as of 2026-11-22. OpenAI's default model (`gpt-6.2-astra`) is the one the OpenAI PDF guide's examples used on
// 2026-11-22; OpenAI runs record no cost (`reportsCost: false`), so it has no row here.
import type { AiUsage, ProviderId } from "./types.ts";

export const PRICES_AS_OF = "2026-11-22";

/** Micro-USD per million tokens (so the estimate is `tokens × price / 1 000 000`, in micro-USD). */
type Price = { inputPerMillion: bigint; outputPerMillion: bigint };

const PRICES: Partial<Record<ProviderId, Record<string, Price>>> = {
  anthropic: {
    "claude-opus-5-5": { inputPerMillion: 4_000_000n, outputPerMillion: 20_000_000n },
    "claude-sonnet-5-5": { inputPerMillion: 2_000_000n, outputPerMillion: 10_000_000n },
    "claude-haiku-5-5": { inputPerMillion: 100_000n, outputPerMillion: 500_000n },
  },
};

/** The run's estimated cost in micro-USD (rounded down); null for an unknown model or unknown token counts. */
export function estimateCostMicroUsd(providerId: ProviderId, model: string | null, usage: AiUsage): bigint | null {
  const price = model === null ? undefined : PRICES[providerId]?.[model];
  if (!price || usage.inputTokens === null || usage.outputTokens === null) return null;
  const total = BigInt(usage.inputTokens) * price.inputPerMillion + BigInt(usage.outputTokens) * price.outputPerMillion;
  return total / 1_000_000n;
}
