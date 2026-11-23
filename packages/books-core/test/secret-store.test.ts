import { describe, expect, it } from "vitest";
import { createMemorySecretStore, mercuryTokenAccount, SecretStoreError } from "../src/index.ts";

describe("memory secret store", () => {
  it("round-trips a value, and delete removes it", async () => {
    const store = createMemorySecretStore();
    const account = mercuryTokenAccount("0b3c9d1e-aaaa-4bbb-8ccc-123456789abc");
    expect(await store.get(account)).toBeNull();
    await store.set(account, "secret-token:TEST-roundtrip");
    expect(await store.get(account)).toBe("secret-token:TEST-roundtrip");
    await store.set(account, "secret-token:TEST-replaced");
    expect(await store.get(account)).toBe("secret-token:TEST-replaced");
    await store.delete(account);
    expect(await store.get(account)).toBeNull();
    await store.delete(account);
  });

  it("refuses a value with a double quote as INVALID_SECRET, and the message lacks the value", async () => {
    const store = createMemorySecretStore();
    const value = 'secret-token:has"quote';
    const err = await store.set("mercury-token:abc", value).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SecretStoreError);
    expect((err as SecretStoreError).code).toBe("INVALID_SECRET");
    expect((err as Error).message).not.toContain(value);
    expect((err as Error).message).not.toContain("has");
  });

  it.each([["short"], ["has space inside"], ["back\\slash-value"], ["x".repeat(513)]])("refuses %j", async (value) => {
    const err = await createMemorySecretStore()
      .set("mercury-token:abc", value)
      .catch((e: unknown) => e);
    expect((err as SecretStoreError).code).toBe("INVALID_SECRET");
  });

  it("refuses an account outside [a-z0-9:.-]", async () => {
    const err = await createMemorySecretStore()
      .get("Mercury Token")
      .catch((e: unknown) => e);
    expect((err as SecretStoreError).code).toBe("INVALID_ACCOUNT");
  });
});
