import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema.ts";

export type BooksDb = ReturnType<typeof drizzle<typeof schema, PGlite>>;

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));

/** Open (and migrate) the books database. No `dataDir` means in-memory. */
export async function openDatabase(opts: { dataDir?: string } = {}): Promise<BooksDb> {
  const client = new PGlite(opts.dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return db;
}
