/**
 * Production migration runner — applies the SQL files in ./drizzle.
 *
 * Bundled into a single `migrate.cjs` inside the Docker image (see
 * `npm run build:ops`) so it runs without drizzle-kit or dev dependencies:
 *
 *   docker run --rm -e DATABASE_URL=... supstaff node migrate.cjs
 *
 * Safe to run on every deploy: already-applied migrations are skipped, and a
 * Postgres advisory lock stops two replicas migrating at the same time.
 */
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

// Arbitrary constant shared by every Supstaff migrator process.
const LOCK_KEY = 72_465_001;

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const migrationsFolder = process.env.MIGRATIONS_DIR ?? "./drizzle";

  const pool = new Pool({ connectionString, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
    console.log(`Applying migrations from ${migrationsFolder} ...`);
    await migrate(drizzle(client), { migrationsFolder });
    console.log("Migrations up to date.");
  } finally {
    await client.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
