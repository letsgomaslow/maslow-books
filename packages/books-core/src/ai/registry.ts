import type { DbOrTx } from "../ledger/audit.ts";
import { getAiSettings, providerKeyLast4 } from "../settings/app-settings.ts";
import type { AiProvider, ProviderDescriptor, ProviderId, ProviderStatus } from "./types.ts";
import { aiUsageSummary, emptyUsage, type ProviderUsageSummary } from "./usage.ts";

export type ProviderListing = {
  descriptor: ProviderDescriptor;
  status: ProviderStatus;
  enabled: boolean;
  hasKey: boolean;
  keyLast4: string | null;
  /** All runs so far. */
  usage: ProviderUsageSummary;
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
}

export function createAiRegistry(providers: AiProvider[]): AiRegistry {
  const byId = new Map(providers.map((p) => [p.descriptor.id, p]));
  if (byId.size !== providers.length) throw new Error("Two AI providers share an id");
  const checked = new Map<ProviderId, ProviderStatus>();
  const statusOf = async (p: AiProvider, enabled: boolean): Promise<ProviderStatus> =>
    enabled ? p.status({ probe: true }) : (checked.get(p.descriptor.id) ?? p.status({ probe: false }));
  return {
    providers,
    get: (id) => byId.get(id),
    async listProviders(db) {
      const [settings, keys, usage] = await Promise.all([getAiSettings(db), providerKeyLast4(db), aiUsageSummary(db)]);
      return Promise.all(
        providers.map(async (p) => {
          const { id } = p.descriptor;
          const enabled = settings.enabled.includes(id);
          const keyLast4 = keys.get(id) ?? null;
          return {
            descriptor: p.descriptor,
            status: await statusOf(p, enabled),
            enabled,
            hasKey: keyLast4 !== null,
            keyLast4,
            usage: usage.find((u) => u.providerId === id) ?? emptyUsage(id),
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
  };
}
