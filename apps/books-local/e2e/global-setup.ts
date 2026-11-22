import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const APP_DIR = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);

/** Builds the client once per run (what `npm start` builds), quietly; its output is shown only if it fails. */
export default async function globalSetup(): Promise<void> {
  try {
    await run("npm", ["run", "build"], { cwd: APP_DIR });
  } catch (e) {
    const { stdout = "", stderr = "" } = e as { stdout?: string; stderr?: string };
    throw new Error(`client build failed:\n${stdout}\n${stderr}`);
  }
}
