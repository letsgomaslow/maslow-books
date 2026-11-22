// Child process for the multi-process lock test: waits for a barrier file, then tries to take the lock
// in `dir`, prints OWNER or LOCKED, and (as owner) holds the lock for `holdMs` so the other takeovers overlap.
import { existsSync } from "node:fs";
import { acquireLock, DatabaseLockedError } from "../src/db/client.ts";

const [dir, barrier, holdMs] = process.argv.slice(2);
if (!dir || !barrier || !holdMs) throw new Error("usage: lock-child <dir> <barrier> <holdMs>");
const pause = new Int32Array(new SharedArrayBuffer(4));
while (!existsSync(barrier)) Atomics.wait(pause, 0, 0, 1);
try {
  const release = acquireLock(dir);
  console.log("OWNER");
  Atomics.wait(pause, 0, 0, Number(holdMs));
  release();
} catch (e) {
  console.log(e instanceof DatabaseLockedError ? "LOCKED" : `ERROR ${String(e)}`);
}
