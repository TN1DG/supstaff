import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

/*
 * Standard node-postgres driver, so Supstaff runs on ANY Postgres 15+:
 *   - Neon (use the pooled connection string, `sslmode=require`)
 *   - Azure Database for PostgreSQL / AWS RDS / Oracle OCI PostgreSQL
 *   - a local or docker-compose Postgres
 * SSL is controlled by the connection string (`?sslmode=require`).
 */

export type Database = ReturnType<typeof createDb>;
export type Transaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];
/** Accepts either the root db handle or an open transaction. */
export type DbOrTx = Database | Transaction;

type Db = Database;

function createDb() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set");
  }
  const pool = new Pool({
    connectionString,
    // Small by default: serverless instances and containers each hold their
    // own pool, so keep the total under the database's connection limit.
    max: Number(process.env.DB_POOL_MAX ?? 5),
    idleTimeoutMillis: 30_000,
  });
  return drizzle(pool, { schema, casing: "snake_case" });
}

// Plain module-level lazy singleton — never wrap in a Proxy (breaks Auth.js
// adapter introspection and produces silent hangs).
let _db: Db | null = null;

export function getDb(): Db {
  if (!_db) _db = createDb();
  return _db;
}

export { schema };
