import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { Assume } from "drizzle-orm/utils";
import type * as schema from "./schema.ts";

/** The result shape every supported Postgres driver (PGlite, node-postgres) agrees on. */
export interface BooksQueryResult<T> {
  rows: T[];
  rowCount?: number | null;
}

export interface BooksQueryResultHKT extends PgQueryResultHKT {
  type: BooksQueryResult<Assume<this["row"], Record<string, unknown>>>;
}

/** The books database, independent of the driver underneath. */
export type BooksDb = PgDatabase<BooksQueryResultHKT, typeof schema>;
