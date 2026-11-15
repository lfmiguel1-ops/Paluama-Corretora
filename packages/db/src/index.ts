import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema/index";

export * from "./schema/index";
export { schema };

export type Database = NodePgDatabase<typeof schema>;

/**
 * Cria a conexão com o PostgreSQL a partir de DATABASE_URL.
 * Uma única instância por processo é reaproveitada (ver getDb).
 */
export function createDb(connectionString = process.env.DATABASE_URL): { db: Database; pool: pg.Pool } {
  if (!connectionString) {
    throw new Error("DATABASE_URL não está definida. Veja o arquivo .env.example.");
  }
  const pool = new pg.Pool({ connectionString, max: Number(process.env.DATABASE_POOL_MAX ?? 10) });
  const db = drizzle({ client: pool, schema, casing: "snake_case" });
  return { db, pool };
}

const globalForDb = globalThis as unknown as { __paluamaDb?: { db: Database; pool: pg.Pool } };

export function getDb(): Database {
  globalForDb.__paluamaDb ??= createDb();
  return globalForDb.__paluamaDb.db;
}

export function getPool(): pg.Pool {
  globalForDb.__paluamaDb ??= createDb();
  return globalForDb.__paluamaDb.pool;
}
