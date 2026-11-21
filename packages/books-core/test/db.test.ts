import { sql } from "drizzle-orm";
import { expect, it } from "vitest";
import { openDatabase } from "../src/db/client.ts";

it("opens an in-memory database with migrations applied", async () => {
  const db = await openDatabase();
  const result = await db.execute(sql`select count(*)::int as n from companies`);
  expect(result.rows[0]).toEqual({ n: 0 });
});
