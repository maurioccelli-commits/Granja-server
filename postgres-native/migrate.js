import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

export async function migrate(pool) {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock($1)", [781244901]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const files = (await fs.readdir(path.join(root, "migrations"))).filter(x => /^\d+_.+\.sql$/.test(x)).sort();
    for (const file of files) {
      const version = Number(file.match(/^(\d+)/)[1]);
      const seen = await client.query("SELECT 1 FROM schema_migrations WHERE version=$1", [version]);
      if (seen.rowCount) continue;
      const sql = await fs.readFile(path.join(root, "migrations", file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations(version,name) VALUES($1,$2)", [version, file]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migración ${file} revertida: ${error.message}`, { cause: error });
      }
    }
  } finally {
    try { await client.query("SELECT pg_advisory_unlock($1)", [781244901]); } catch {}
    client.release();
  }
}
