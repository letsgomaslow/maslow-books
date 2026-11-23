import { describe, expect, it } from "vitest";
import {
  type CommandOptions,
  type CommandResult,
  type CommandRunner,
  createKeychainSecretStore,
  SECRET_SERVICE,
  type SecretStoreError,
} from "../src/index.ts";

interface Recorded {
  cmd: string;
  args: string[];
  o: CommandOptions;
}

/** A fake `security`: keeps one in-memory keychain and answers like the real tool (exit 44 = not found). */
function fakeSecurity(overrides: Partial<Record<"find" | "add" | "delete", CommandResult>> = {}) {
  const items = new Map<string, string>();
  const calls: Recorded[] = [];
  const ok = (stdout = ""): CommandResult => ({ code: 0, stdout, stderr: "", timedOut: false });
  const missing: CommandResult = { code: 44, stdout: "", stderr: "", timedOut: false };
  const run: CommandRunner = async (cmd, args, o) => {
    calls.push({ cmd, args, o });
    if (args[0] === "-i") {
      if (overrides.add) return overrides.add;
      const m = /^add-generic-password -U -s "([^"]+)" -a "([^"]+)" -w "([^"]+)"\n$/.exec(o.stdin ?? "");
      if (!m) return { code: 1, stdout: "", stderr: "bad command", timedOut: false };
      items.set(`${m[1]}|${m[2]}`, m[3] ?? "");
      return ok();
    }
    const key = `${args[args.indexOf("-s") + 1]}|${args[args.indexOf("-a") + 1]}`;
    if (args[0] === "find-generic-password") {
      if (overrides.find) return overrides.find;
      const v = items.get(key);
      return v === undefined ? missing : ok(`${v}\n`);
    }
    if (args[0] === "delete-generic-password") {
      if (overrides.delete) return overrides.delete;
      return items.delete(key) ? ok() : missing;
    }
    return { code: 2, stdout: "", stderr: "", timedOut: false };
  };
  return { run, calls, items };
}

const ACCOUNT = "mercury-token:selftest";
const VALUE = "secret-token:TEST-abcdef123456";

describe("keychain secret store (injected runner; never the real security tool)", () => {
  it("set passes the value only on stdin: no argv element of any call contains it", async () => {
    const fake = fakeSecurity();
    const store = createKeychainSecretStore({ run: fake.run });
    await store.set(ACCOUNT, VALUE);
    expect(fake.items.get(`${SECRET_SERVICE}|${ACCOUNT}`)).toBe(VALUE);
    const add = fake.calls.find((c) => c.args[0] === "-i");
    expect(add?.cmd).toBe("/usr/bin/security");
    expect(add?.o.stdin).toBe(`add-generic-password -U -s "ai.maslow.books" -a "${ACCOUNT}" -w "${VALUE}"\n`);
    for (const c of fake.calls) {
      expect(c.cmd).not.toContain("abcdef");
      for (const a of c.args) expect(a).not.toContain("abcdef123456");
      expect(c.o.timeoutMs).toBeGreaterThan(0);
    }
  });

  it("get returns the stored value without the trailing newline, and maps exit 44 to null", async () => {
    const fake = fakeSecurity();
    const store = createKeychainSecretStore({ run: fake.run });
    expect(await store.get(ACCOUNT)).toBeNull();
    await store.set(ACCOUNT, VALUE);
    expect(await store.get(ACCOUNT)).toBe(VALUE);
    const find = fake.calls.find((c) => c.args[0] === "find-generic-password");
    expect(find?.args).toEqual(["find-generic-password", "-s", "ai.maslow.books", "-a", ACCOUNT, "-w"]);
  });

  it("delete removes the item, and a missing item (exit 44) is a no-op", async () => {
    const fake = fakeSecurity();
    const store = createKeychainSecretStore({ run: fake.run });
    await store.set(ACCOUNT, VALUE);
    await store.delete(ACCOUNT);
    expect(await store.get(ACCOUNT)).toBeNull();
    await store.delete(ACCOUNT);
  });

  it("a failed write is SECRET_STORE_FAILED, and the message has neither the value nor the tool's stderr", async () => {
    const fake = fakeSecurity({ add: { code: 1, stdout: "", stderr: `echo ${VALUE}`, timedOut: false } });
    const err = await createKeychainSecretStore({ run: fake.run })
      .set(ACCOUNT, VALUE)
      .catch((e: unknown) => e);
    expect((err as SecretStoreError).code).toBe("SECRET_STORE_FAILED");
    expect((err as Error).message).not.toContain("abcdef");
  });

  it("a write the keychain did not keep (security -i exits 0 regardless) is SECRET_STORE_FAILED", async () => {
    const fake = fakeSecurity({ add: { code: 0, stdout: "", stderr: "", timedOut: false } });
    const err = await createKeychainSecretStore({ run: fake.run })
      .set(ACCOUNT, VALUE)
      .catch((e: unknown) => e);
    expect((err as SecretStoreError).code).toBe("SECRET_STORE_FAILED");
  });

  it("validates the value and account before running anything", async () => {
    const fake = fakeSecurity();
    const store = createKeychainSecretStore({ run: fake.run });
    expect(((await store.set(ACCOUNT, 'a"b-c-d-e-f').catch((e: unknown) => e)) as SecretStoreError).code).toBe(
      "INVALID_SECRET",
    );
    expect(((await store.get('x" -w "y').catch((e: unknown) => e)) as SecretStoreError).code).toBe("INVALID_ACCOUNT");
    expect(fake.calls).toHaveLength(0);
  });

  it("the real keychain store refuses to run under tests", () => {
    expect(process.env.VITEST).toBeTruthy();
    expect(() => createKeychainSecretStore()).toThrow(/tests/);
  });
});
