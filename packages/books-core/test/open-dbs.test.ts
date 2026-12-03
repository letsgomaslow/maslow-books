import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { BooksDb } from "../src/db/client.ts";
import { newTestDb } from "./helpers.ts";

describe("open-dbs setup file", () => {
  let shared: BooksDb;
  let left: BooksDb;
  beforeAll(async () => {
    shared = await newTestDb();
  });

  it("a test may leave its database open", async () => {
    left = await newTestDb();
    await left.execute(sql`select 1`);
  });

  it("it is closed once that test ends; one opened in beforeAll stays open", async () => {
    await expect(left.execute(sql`select 1`)).rejects.toThrow();
    await expect(shared.execute(sql`select 1`)).resolves.toBeDefined();
  });
});
