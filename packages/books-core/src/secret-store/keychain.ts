import { type CommandResult, type CommandRunner, runCommand } from "./run-command.ts";
import { assertSecretAccount, assertSecretValue, SECRET_SERVICE, type SecretStore, SecretStoreError } from "./store.ts";

const SECURITY = "/usr/bin/security";
const TIMEOUT_MS = 15_000;
/** `security`'s exit code for "The specified item could not be found in the keychain." */
const NOT_FOUND = 44;

/** A failed `security` run, described without its output: stderr may echo the command, secret included. */
function assertOk(r: CommandResult, op: "read" | "write" | "delete"): void {
  if (r.timedOut) throw new SecretStoreError("SECRET_STORE_FAILED", `The Keychain ${op} timed out`);
  if (r.code !== 0) {
    throw new SecretStoreError("SECRET_STORE_FAILED", `The Keychain ${op} failed (exit ${r.code ?? "none"})`);
  }
}

/**
 * The macOS login Keychain through `/usr/bin/security`. A write sends its command on stdin to `security -i`, so
 * the secret never appears in any process's argv, then reads the item back (an interactive session exits 0 even
 * when its command failed). Under tests it refuses to exist unless a fake `run` is injected.
 */
export function createKeychainSecretStore(opts: { run?: CommandRunner } = {}): SecretStore {
  if (!opts.run && process.env.VITEST) {
    throw new Error("The real Keychain is never used by tests: inject a CommandRunner");
  }
  const run = opts.run ?? runCommand;
  const get = async (account: string): Promise<string | null> => {
    assertSecretAccount(account);
    const r = await run(SECURITY, ["find-generic-password", "-s", SECRET_SERVICE, "-a", account, "-w"], {
      timeoutMs: TIMEOUT_MS,
    });
    if (r.code === NOT_FOUND) return null;
    assertOk(r, "read");
    return r.stdout.replace(/\r?\n$/, "");
  };
  return {
    get,
    async set(account, value) {
      assertSecretAccount(account);
      assertSecretValue(value);
      const stdin = `add-generic-password -U -s "${SECRET_SERVICE}" -a "${account}" -w "${value}"\n`;
      assertOk(await run(SECURITY, ["-i"], { stdin, timeoutMs: TIMEOUT_MS }), "write");
      if ((await get(account)) !== value) {
        throw new SecretStoreError("SECRET_STORE_FAILED", "The Keychain did not keep the secret");
      }
    },
    async delete(account) {
      assertSecretAccount(account);
      const r = await run(SECURITY, ["delete-generic-password", "-s", SECRET_SERVICE, "-a", account], {
        timeoutMs: TIMEOUT_MS,
      });
      if (r.code !== NOT_FOUND) assertOk(r, "delete");
    },
  };
}
