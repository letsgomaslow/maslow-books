import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

/**
 * A fresh in-memory PGlite behind a Postgres wire-protocol socket on 127.0.0.1 (an OS-assigned port, never 5180), so
 * node-postgres code can be tested without a real server. Every connection shares the one PGlite session.
 */
export async function startPgServer(): Promise<{ url: string; stop(): Promise<void> }> {
  const db = new PGlite();
  const server = new PGLiteSocketServer({ db, host: "127.0.0.1", port: 0, maxConnections: 10 });
  await server.start();
  return {
    url: `postgres://postgres@${server.getServerConn()}/postgres`,
    stop: async () => {
      await server.stop();
      await db.close();
    },
  };
}
