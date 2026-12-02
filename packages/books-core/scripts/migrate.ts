// Deploy-time migrations for a hosted books database. Reads the direct (unpooled) connection string from
// DATABASE_URL_DIRECT and never prints it. Run: `npm run db:migrate -w @maslow/books-core`.

import pg from "pg";
import { migratePostgres } from "../src/db/postgres.ts";

const url = process.env.DATABASE_URL_DIRECT;
if (url === undefined || url === "") {
  console.error("books: DATABASE_URL_DIRECT is not set; nothing was migrated.");
  process.exit(1);
}

/**
 * What went wrong, without the URL or host: a server-reported error (SQLSTATE code) keeps its message;
 * a network or driver error is reduced to its code (for example ECONNREFUSED), since its message names the host.
 */
function describe(e: unknown): string {
  // drizzle wraps a failed query (its message is the SQL); the driver's error is its cause.
  if (e instanceof Error && e.cause !== undefined && !(e instanceof pg.DatabaseError)) return describe(e.cause);
  if (e instanceof pg.DatabaseError) return `${e.code ?? "error"}: ${e.message}`;
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" ? code : "could not reach the database or apply migrations";
}

try {
  const { applied } = await migratePostgres({ url });
  console.log(`books: ${applied.length} migration(s) applied.`);
} catch (e) {
  console.error(`books: migration failed (${describe(e)}).`);
  process.exit(1);
}
