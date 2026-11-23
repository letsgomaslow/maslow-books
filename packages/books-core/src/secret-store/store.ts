// Where secrets live: never the database, logs, audit rows, error payloads or exports.

/** The Keychain service every Maslow Books secret is filed under. */
export const SECRET_SERVICE = "ai.maslow.books";

/** The one owner on a local install (hosting carry-over: becomes the signed-in user's id). */
export const LOCAL_OWNER_ID = "local-owner";

/** A secret keyed by account (`mercury-token:<companyId>`, and later `ai-key:<providerId>:<ownerId>`). */
export interface SecretStore {
  get(account: string): Promise<string | null>;
  set(account: string, value: string): Promise<void>;
  delete(account: string): Promise<void>;
}

export type SecretStoreCode = "INVALID_SECRET" | "INVALID_ACCOUNT" | "SECRET_STORE_FAILED";

/** A secret store refusal or failure. The message never contains the secret (or the tool output around it). */
export class SecretStoreError extends Error {
  readonly code: SecretStoreCode;
  constructor(code: SecretStoreCode, message: string) {
    super(message);
    this.name = "SecretStoreError";
    this.code = code;
  }
}

const VALUE = /^[\x21-\x7E]{8,512}$/;
const ACCOUNT = /^[a-z0-9:.-]+$/;

/** 8–512 printable ASCII characters with no spaces, `"` or `\` (so the Keychain command line can quote it). */
export function assertSecretValue(value: string): void {
  if (!VALUE.test(value) || value.includes('"') || value.includes("\\")) {
    throw new SecretStoreError(
      "INVALID_SECRET",
      'A secret must be 8–512 printable characters with no spaces, quotes (") or backslashes',
    );
  }
}

export function assertSecretAccount(account: string): void {
  if (!ACCOUNT.test(account)) {
    throw new SecretStoreError("INVALID_ACCOUNT", "A secret account name may only use a–z, 0–9, ':', '.' and '-'");
  }
}

/** The secret store account holding a company's Mercury API token. */
export const mercuryTokenAccount = (companyId: string): string => `mercury-token:${companyId}`;

/** The secret store account holding an AI provider's API key for an owner. */
export const aiKeyAccount = (providerId: string, ownerId: string = LOCAL_OWNER_ID): string =>
  `ai-key:${providerId}:${ownerId}`;
