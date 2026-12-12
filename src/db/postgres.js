import pg from "pg";

const { Pool } = pg;
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

/**
 * Explicit PostgreSQL boundary for isolated migration work.
 * This module is intentionally not imported by server.js yet.
 */
export function createPostgresDatabase({
  connectionString,
  max = 10,
  applicationName = "mini-granja",
  connectionTimeoutMillis = 5000,
  idleTimeoutMillis = 30000,
} = {}) {
  if (typeof connectionString !== "string" || !connectionString.trim()) {
    throw new Error("Se requiere una cadena de conexión PostgreSQL explícita.");
  }
  if (!Number.isInteger(max) || max < 1 || max > 50) {
    throw new RangeError("El tamaño del pool debe estar entre 1 y 50.");
  }

  const pool = new Pool({
    connectionString,
    max,
    application_name: applicationName,
    connectionTimeoutMillis,
    idleTimeoutMillis,
  });

  let closed = false;

  function assertOpen() {
    if (closed) throw new Error("La conexión PostgreSQL ya está cerrada.");
  }

  return Object.freeze({
    async query(text, values = []) {
      assertOpen();
      return pool.query(text, values);
    },

    async healthCheck() {
      assertOpen();
      const result = await pool.query("SELECT 1 AS healthy");
      return result.rows[0]?.healthy === 1;
    },

    async withTransaction(work) {
      assertOpen();
      if (typeof work !== "function") throw new TypeError("La transacción requiere una función.");
      const client = await pool.connect();
      let transactionStarted = false;
      try {
        await client.query("BEGIN");
        transactionStarted = true;
        const result = await work(client);
        await client.query("COMMIT");
        transactionStarted = false;
        return result;
      } catch (error) {
        if (transactionStarted) {
          try {
            await client.query("ROLLBACK");
          } catch (rollbackError) {
            error.rollbackError = rollbackError;
          }
        }
        throw error;
      } finally {
        client.release();
      }
    },

    async close() {
      if (closed) return;
      closed = true;
      await pool.end();
    },
  });
}

/** Accept only exact decimal integer strings for PostgreSQL BIGINT values. */
export function assertInt64String(value, label = "BIGINT") {
  if (typeof value !== "string" || !/^-?(0|[1-9]\\d*)$/.test(value)) {
    throw new TypeError(`${label} debe ser una cadena entera decimal exacta.`);
  }
  const parsed = BigInt(value);
  if (parsed < INT64_MIN || parsed > INT64_MAX) {
    throw new RangeError(`${label} excede el rango admitido de 64 bits.`);
  }
  return value;
}
