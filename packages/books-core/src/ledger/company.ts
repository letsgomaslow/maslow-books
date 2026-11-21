import type { BooksDb } from "../db/client.ts";
import { companies } from "../db/schema.ts";

export async function createCompany(
  db: BooksDb,
  input: { name: string; booksStartDate: string; kind?: "working" | "mirror" },
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(companies).values({
    id,
    name: input.name,
    booksStartDate: input.booksStartDate,
    kind: input.kind ?? "working",
  });
  return { id };
}
