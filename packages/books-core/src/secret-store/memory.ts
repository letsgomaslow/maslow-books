import { assertSecretAccount, assertSecretValue, type SecretStore } from "./store.ts";

/** Secrets held in this process only (tests, e2e, and platforms without a Keychain); same rules as the Keychain. */
export function createMemorySecretStore(): SecretStore {
  const items = new Map<string, string>();
  return {
    async get(account) {
      assertSecretAccount(account);
      return items.get(account) ?? null;
    },
    async set(account, value) {
      assertSecretAccount(account);
      assertSecretValue(value);
      items.set(account, value);
    },
    async delete(account) {
      assertSecretAccount(account);
      items.delete(account);
    },
  };
}
