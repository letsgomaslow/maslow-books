import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { type BooksDb, closeDatabase, DatabaseLockedError, openDatabase } from "@maslow/books-core";
import { createApp } from "./app.ts";

const HOST = "127.0.0.1";
const DEFAULT_PORT = 5180;
/** `<maslow-books>/.data/books.db`, resolved from this file so it does not depend on the cwd. */
const DEFAULT_DATA_DIR = fileURLToPath(new URL("../../../.data/books.db", import.meta.url));
const CLIENT_DIR = fileURLToPath(new URL("../dist", import.meta.url));

function portFromEnv(): number {
  const raw = process.env.BOOKS_PORT;
  if (raw === undefined || raw === "") return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`BOOKS_PORT must be 0-65535, got "${raw}"`);
  return port;
}

function listen(db: BooksDb, port: number): Promise<Server> {
  const staticDir = process.env.NODE_ENV === "production" ? CLIENT_DIR : undefined;
  return new Promise((resolve, reject) => {
    const server = createApp(db, { staticDir }).listen(port, HOST, () => resolve(server));
    server.once("error", reject);
  });
}

function shutdownOnSignal(server: Server, db: BooksDb): void {
  let closing = false;
  const stop = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase(db);
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

/** Open the database (taking its lock), serve the API on 127.0.0.1, close cleanly on SIGINT/SIGTERM. */
export async function main(): Promise<void> {
  const dataDir = process.env.BOOKS_DATA_DIR ?? DEFAULT_DATA_DIR;
  let db: BooksDb;
  try {
    db = await openDatabase({ dataDir });
  } catch (e) {
    if (e instanceof DatabaseLockedError) {
      console.error(`books: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
  try {
    const server = await listen(db, portFromEnv());
    shutdownOnSignal(server, db);
    console.log(`Maslow Books API listening on http://${HOST}:${(server.address() as AddressInfo).port}`);
  } catch (e) {
    await closeDatabase(db);
    throw e;
  }
}

if (import.meta.main) {
  main().catch((e: unknown) => {
    console.error(`books: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  });
}
