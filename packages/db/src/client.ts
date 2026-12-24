import { fileURLToPath } from "node:url";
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

/** Use Supabase's session pooler for IPv4. Never log connection strings. */
export function postgresOptions(env: NodeJS.ProcessEnv) {
  const pooler = env.SUPABASE_POOLER_URL;
  const connectionString = pooler || env.DATABASE_URL;
  if (!connectionString) return null;
  const url = URL.parse(connectionString);
  if (!url || !["postgresql:", "postgres:"].includes(url.protocol) || !url.hostname) {
    throw new Error("Invalid PostgreSQL connection URL");
  }
  if (pooler && (!url.hostname.endsWith(".pooler.supabase.com") || (url.port || "5432") !== "5432")) {
    throw new Error("SUPABASE_POOLER_URL requires the Supabase session pooler on port 5432");
  }
  if (pooler || /\.supabase\.(com|co)$/.test(url.hostname)) {
    url.searchParams.set("sslmode", "verify-full");
    // Supabase signs with its own root, which Node does not trust by default. Expires April 2031.
    url.searchParams.set("sslrootcert", fileURLToPath(new URL("./supabase-ca.crt", import.meta.url)));
  }
  return { connectionString: url.href, max: 4, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000 };
}

/**
 * Connects to DATABASE_URL (e.g. the Supabase connection string) when set,
 * otherwise to a local PGlite database stored in .local-db/ so development needs no account.
 */
export async function connect(): Promise<Db> {
  loadDotEnv();
  const options = postgresOptions(process.env);
  if (!options) {
    const { PGlite } = await import("@electric-sql/pglite");
    return fromPglite(new PGlite(process.env.LOCAL_DB_DIR ?? ".local-db"));
  }

  const pg = await import("pg");
  const pool = new pg.default.Pool(options);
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
