import pg from "pg";

const { Pool } = pg;

function positiveInt(value, fallback, max = 10000) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 && n <= max ? n : fallback;
}

export function createPool(env = process.env) {
  if (!env.DATABASE_URL) throw new Error("Falta DATABASE_URL");
  const max = positiveInt(env.PG_POOL_MAX, 5, 100);
  let connectionString = env.DATABASE_URL;
  if (env.PG_DATABASE_OVERRIDE) {
    if (!/^[a-z0-9_]+$/.test(env.PG_DATABASE_OVERRIDE)) {
      throw new Error("PG_DATABASE_OVERRIDE contiene caracteres no permitidos");
    }
    const url = new URL(connectionString);
    url.pathname = "/" + env.PG_DATABASE_OVERRIDE;
    connectionString = url.toString();
  }
  return new Pool({
    connectionString,
    max,
    idleTimeoutMillis: positiveInt(env.PG_IDLE_TIMEOUT_MS, 30_000),
    connectionTimeoutMillis: positiveInt(env.PG_CONNECT_TIMEOUT_MS, 5_000),
    statement_timeout: positiveInt(env.PG_STATEMENT_TIMEOUT_MS, 15_000),
    query_timeout: positiveInt(env.PG_QUERY_TIMEOUT_MS, 20_000),
    application_name: env.PG_APP_NAME || "mini-granja-native",
    ssl: env.PGSSLMODE === "disable" ? false : undefined,
  });
}

export async function withTransaction(pool, fn, { isolation = "READ COMMITTED" } = {}) {
  if (!["READ COMMITTED", "REPEATABLE READ", "SERIALIZABLE"].includes(isolation)) throw new TypeError("Nivel de aislamiento no permitido");
  const client = await pool.connect();
  let begun = false;
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    begun = true;
    const value = await fn(client);
    await client.query("COMMIT");
    begun = false;
    return value;
  } catch (error) {
    if (begun) {
      try { await client.query("ROLLBACK"); } catch {}
    }
    throw error;
  } finally {
    client.release();
  }
}
