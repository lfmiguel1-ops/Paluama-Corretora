/**
 * Aplica as migrações pendentes do banco (pasta migrations/).
 * Uso: npm run db:migrate  (lê DATABASE_URL do ambiente)
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./index";

const here = path.dirname(fileURLToPath(import.meta.url));
const { db, pool } = createDb();
try {
  await migrate(db, { migrationsFolder: path.join(here, "..", "migrations") });
  console.log("Migrações aplicadas com sucesso.");
} finally {
  await pool.end();
}
