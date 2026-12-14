import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required for isolated drill cleanup");

const pool = new pg.Pool({ connectionString, max: 1, connectionTimeoutMillis: 8000 });
try {
  const { rows } = await pool.query(
    "SELECT datname FROM pg_database WHERE datistemplate = false AND datname LIKE 'mgr_r2_restore_%' ORDER BY datname"
  );
  for (const { datname } of rows) {
    if (!/^mgr_r2_restore_\\d{14}$/.test(datname)) {
      throw new Error(`Refusing unexpected drill database name: ${datname}`);
    }
    await pool.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
    process.stdout.write(`R2_RESTORE_DRILL_DATABASE_REMOVED=${datname}\\n`);
  }
  process.stdout.write(`R2_RESTORE_DRILL_CLEANUP_OK=${rows.length}\\n`);
} finally {
  await pool.end();
}
