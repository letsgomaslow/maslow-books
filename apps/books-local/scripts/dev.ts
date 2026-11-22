import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";

/**
 * `npm run dev`: the API (127.0.0.1:5180, a child process) plus the Vite client (localhost:5173, in this
 * process, proxying `/api`). Either one stopping stops both, so no orphan keeps the database lock.
 */
const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const CLIENT_URL = "http://localhost:5173";

function startApi(): ChildProcess {
  return spawn(process.execPath, ["server/main.ts"], { cwd: APP_DIR, stdio: ["ignore", "inherit", "inherit"] });
}

/** SIGTERM the API and wait (up to 5s, then SIGKILL) so its port and database lock are released. */
function stopApi(api: ChildProcess): Promise<void> {
  if (api.exitCode !== null || api.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const force = setTimeout(() => api.kill("SIGKILL"), 5000);
    api.once("exit", () => {
      clearTimeout(force);
      resolve();
    });
    api.kill("SIGTERM");
  });
}

async function main(): Promise<void> {
  const api = startApi();
  let vite: ViteDevServer | undefined;
  let stopping = false;
  const stop = async (code: number): Promise<void> => {
    if (stopping) return;
    stopping = true;
    await Promise.all([stopApi(api), vite?.close()]);
    process.exit(code);
  };
  api.on("exit", (code) => {
    if (!stopping) console.error(`books dev: API exited (${code ?? "signal"}); stopping the client`);
    void stop(code ?? 1);
  });
  process.on("SIGINT", () => void stop(0));
  process.on("SIGTERM", () => void stop(0));

  try {
    vite = await createServer({ configFile: join(APP_DIR, "vite.config.ts") });
    await vite.listen();
  } catch (e) {
    // Never leave the API behind holding port 5180 and the database lock.
    console.error(`books dev: client failed to start: ${e instanceof Error ? e.message : String(e)}`);
    await stop(1);
    return;
  }
  console.log(`\n  Maslow Books: ${CLIENT_URL}\n`);
}

main().catch((e: unknown) => {
  console.error(`books dev: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
