// Lets an address create a business on the hosted app. Reads the direct (unpooled) connection string from
// DATABASE_URL_DIRECT and never prints it. Run: `npm run approve -w @maslow/books-core -- <email>`.

import { closeDatabase } from "../src/db/client.ts";
import { describeDbError, openPostgres } from "../src/db/postgres.ts";
import { approveCreator } from "../src/members/creators.ts";
import { normalizeEmail } from "../src/members/email.ts";

const url = process.env.DATABASE_URL_DIRECT;
if (url === undefined || url === "") {
  console.error("books: DATABASE_URL_DIRECT is not set; nobody was approved.");
  process.exit(1);
}

const [given = "", ...rest] = process.argv.slice(2);
const email = normalizeEmail(given);
// No `:` or `/`, so a connection string pasted by mistake isn't stored, and the message never repeats what was given.
if (rest.length > 0 || !/^[^\s@:/]+@[^\s@:/]+$/.test(email)) {
  console.error("books: give one email address: npm run approve -w @maslow/books-core -- <email>");
  process.exit(1);
}

try {
  const db = await openPostgres({ url, max: 1 });
  try {
    await approveCreator(db, email);
  } finally {
    await closeDatabase(db);
  }
  console.log(`${email} approved`);
  console.log("If they have no account yet, invite them from the Invitations page in Clerk's dashboard.");
} catch (e) {
  console.error(`books: approving failed (${describeDbError(e)}).`);
  process.exit(1);
}
