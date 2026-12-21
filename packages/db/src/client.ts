import type { PGlite } from "@electric-sql/pglite";
import { loadDotEnv } from "./env";

/** Minimal database surface shared by Supabase/Postgres (pg) and local PGlite. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Runs fn inside a single transaction on a single connection. */
  transaction<R>(fn: (tx: Db) => Promise<R>): Promise<R>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export function fromPglite(pg: PGlite): Db {
  const wrap = (q: Pick<PGlite, "query" | "exec">): Db => ({
    query: async (sql, params) => ({ rows: (await q.query(sql, params)).rows as never[] }),
    exec: async (sql) => {
      await q.exec(sql);
    },
    transaction: (fn) => pg.transaction((tx) => fn(wrap(tx as never))),
    close: () => pg.close(),
  });
  return wrap(pg);
}

/**
 * Connects to DATABASE_URL (e.g. the Supabase connection string) when set,
 * otherwise to a local PGlite database stored in .local-db/ so development needs no account.
 */
export async function connect(): Promise<Db> {
  loadDotEnv();
  const url = process.env.DATABASE_URL;
  if (!url) {
    const { PGlite } = await import("@electric-sql/pglite");
    return fromPglite(new PGlite(process.env.LOCAL_DB_DIR ?? ".local-db"));
  }

  const pg = await import("pg");
  const pool = new pg.default.Pool({ connectionString: url });
  // A hosted database closes idle connections now and then. Without a listener that would stop the server.
  pool.on("error", (e) => console.error("Idle database connection closed:", e.message));
  const db: Db = {
    query: async (sql, params) => ({ rows: (await pool.query(sql, params as unknown[])).rows }),
    exec: async (sql) => {
      await pool.query(sql);
    },
    transaction: async (fn) => {
      const client = await pool.connect();
      const tx: Db = {
        query: async (sql, params) => ({ rows: (await client.query(sql, params as unknown[])).rows }),
        exec: async (sql) => {
          await client.query(sql);
        },
        transaction: () => Promise.reject(new Error("nested transactions are not supported")),
        close: async () => {},
      };
      try {
        await client.query("begin");
        const result = await fn(tx);
        await client.query("commit");
        return result;
      } catch (err) {
        await client.query("rollback");
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
  return db;
}
