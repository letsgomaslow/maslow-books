import type { DbOrTx } from "../ledger/audit.ts";
import { getAiSettings, providerKeyLast4 } from "../settings/app-settings.ts";
import type { AiProvider, ProviderDescriptor, ProviderId, ProviderStatus } from "./types.ts";
import { aiUsageSummary, emptyUsage, type LastRun, lastRuns, type ProviderUsageSummary } from "./usage.ts";

export type ProviderListing = {
  descriptor: ProviderDescriptor;
  status: ProviderStatus;
  /**
   * True when `status` came from a probe (the provider is on, or the owner clicked "Check again"); false when it was
   * built without contacting anyone, so a sign-in or key it shows is not confirmed yet (ruling E-4).
   */
  checked: boolean;
  enabled: boolean;
  hasKey: boolean;
  keyLast4: string | null;
  /** All runs so far. */
  usage: ProviderUsageSummary;
  /**
   * The latest run (`ai_runs`), or null before the first. "Connected" is only a sign-in or key check, so Settings
   * shows a failed last run beside it (P5-16).
   */
  lastRun: LastRun | null;
};

export interface AiRegistry {
  readonly providers: readonly AiProvider[];
  get(id: ProviderId): AiProvider | undefined;
  /**
   * Every provider with its status, settings, key and usage. A provider that is on is probed; one that is off is
   * not (ruling P17): it shows its last "Check again" result, or what can be told without contacting anyone.
   */
  listProviders(db: DbOrTx): Promise<ProviderListing[]>;
  /** "Check again": a fresh status that may contact the vendor; remembered while the provider is off. */
  check(id: ProviderId): Promise<ProviderStatus | undefined>;
  /** Drops the provider's "Check again" result (its key was saved or removed, so the result no longer holds). */
  forgetCheck(id: ProviderId): void;
}

export function createAiRegistry(providers: AiProvider[]): AiRegistry {
  const byId = new Map(providers.map((p) => [p.descriptor.id, p]));
  if (byId.size !== providers.length) throw new Error("Two AI providers share an id");
  const checked = new Map<ProviderId, ProviderStatus>();
  const statusOf = async (p: AiProvider, enabled: boolean): Promise<{ status: ProviderStatus; checked: boolean }> => {
    if (enabled) return { status: await p.status({ probe: true }), checked: true };
    const cached = checked.get(p.descriptor.id);
    return cached ? { status: cached, checked: true } : { status: await p.status({ probe: false }), checked: false };
  };
  return {
    providers,
    get: (id) => byId.get(id),
    async listProviders(db) {
      const [settings, keys, usage, last] = await Promise.all([
        getAiSettings(db),
        providerKeyLast4(db),
        aiUsageSummary(db),
        lastRuns(db),
      ]);
      return Promise.all(
        providers.map(async (p) => {
          const { id } = p.descriptor;
          const enabled = settings.enabled.includes(id);
          const keyLast4 = keys.get(id) ?? null;
          return {
            descriptor: p.descriptor,
            ...(await statusOf(p, enabled)),
            enabled,
            hasKey: keyLast4 !== null,
            keyLast4,
            usage: usage.find((u) => u.providerId === id) ?? emptyUsage(id),
            lastRun: last.get(id) ?? null,
          };
        }),
      );
    },
    async check(id) {
      const p = byId.get(id);
      if (!p) return undefined;
      const status = await p.status({ probe: true });
      checked.set(id, status);
      return status;
    },
    forgetCheck(id) {
      checked.delete(id);
    },
  };
}
