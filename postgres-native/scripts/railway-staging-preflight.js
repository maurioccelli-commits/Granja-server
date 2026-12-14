import pg from "pg";

const connectionString=process.env.PG_URL||process.env.DATABASE_URL;
if(process.env.PG_IMPORT_TARGET!=="isolated-staging"||process.env.PG_ALLOW_RAILWAY_STAGING!=="YES")
  throw new Error("Preflight bloqueado: faltan las dos autorizaciones explícitas de staging.");
if(!connectionString)throw new Error("Falta PG_URL/DATABASE_URL.");
const url=new URL(connectionString);
if(!url.hostname.toLowerCase().endsWith(".railway.internal"))
  throw new Error("Preflight solo acepta PostgreSQL interno de Railway.");
const pool=new pg.Pool({connectionString,max:1,connectionTimeoutMillis:8000,statement_timeout:15000});
try {
 const identity=await pool.query(`
  SELECT current_database() AS database_name,
         current_user AS database_user,
         r.rolcreatedb AS can_create_database,
         r.rolsuper AS is_superuser,
         current_setting('server_version') AS server_version
  FROM pg_roles r WHERE r.rolname=current_user
 `);
 const tables=await pool.query(`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema='public' AND table_type='BASE TABLE'
  ORDER BY table_name
 `);
 const counts=await pool.query(`
  SELECT relname AS table_name, n_live_tup::bigint AS estimated_rows
  FROM pg_stat_user_tables ORDER BY relname
 `);
 process.stdout.write(JSON.stringify({
  result:"RAILWAY_STAGING_PREFLIGHT_READ_ONLY",
  identity:identity.rows[0],
  publicTableCount:tables.rowCount,
  publicTables:tables.rows.map(r=>r.table_name),
  estimatedRows:counts.rows
 })+"\n");
} finally {
 await pool.end();
}
