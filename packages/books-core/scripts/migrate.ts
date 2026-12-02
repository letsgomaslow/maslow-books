// Deploy-time migrations for a hosted books database. Reads the direct (unpooled) connection string from
// DATABASE_URL_DIRECT and never prints it. Run: `npm run db:migrate -w @maslow/books-core`.

import { describeDbError, migratePostgres } from "../src/db/postgres.ts";

const url = process.env.DATABASE_URL_DIRECT;
if (url === undefined || url === "") {
  console.error("books: DATABASE_URL_DIRECT is not set; nothing was migrated.");
  process.exit(1);
}

try {
  const { applied } = await migratePostgres({ url });
  console.log(`books: ${applied.length} migration(s) applied.`);
} catch (e) {
  console.error(`books: migration failed (${describeDbError(e)}).`);
  process.exit(1);
}
