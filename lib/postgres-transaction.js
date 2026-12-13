const ISOLATION_LEVELS = new Set([
  "READ COMMITTED",
  "REPEATABLE READ",
  "SERIALIZABLE",
]);

/**
 * Run one PostgreSQL transaction on a dedicated pooled client.
 *
 * The callback must contain database work only. Do not put Telegram, TON,
 * AdsGram, HTTP calls, or other non-transactional side effects inside it.
 * This helper deliberately does not retry: callers must first make their
 * operation idempotent before adding any retry policy.
 */
export async function withPgTransaction(pool, work, { isolation = "READ COMMITTED", readOnly = false } = {}) {
  if (!pool || typeof pool.connect !== "function") {
    throw new TypeError("Se requiere un pool PostgreSQL con connect()");
  }
  if (typeof work !== "function") throw new TypeError("work debe ser una función");
  if (!ISOLATION_LEVELS.has(isolation)) throw new TypeError("Nivel de aislamiento no permitido");

  const client = await pool.connect();
  let began = false;
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${isolation}${readOnly ? " READ ONLY" : ""}`);
    began = true;
    const result = await work(client);
    await client.query("COMMIT");
    began = false;
    return result;
  } catch (error) {
    if (began) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        // Preserve the operation failure while retaining rollback diagnostics.
        error.rollbackError = rollbackError;
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Lock player rows in ascending numeric ID order to avoid lock-order cycles.
 * Missing IDs are returned in the result as absent rows; callers must decide
 * whether their operation requires every requested player to exist.
 */
export async function lockPlayers(client, playerIds) {
  if (!client || typeof client.query !== "function") throw new TypeError("Se requiere un cliente PostgreSQL");
  if (!Array.isArray(playerIds) || playerIds.length === 0) return [];
  const ids = [...new Set(playerIds.map((id) => {
    const n = Number(id);
    if (!Number.isSafeInteger(n) || n <= 0) throw new TypeError("ID de jugador inválido");
    return n;
  }))].sort((a, b) => a - b);

  const result = await client.query(
    "SELECT id FROM players WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE",
    [ids],
  );
  return result.rows;
}

/** Lock one active market listing before checking or changing its quantity. */
export async function lockMarketListing(client, listingId) {
  if (!client || typeof client.query !== "function") throw new TypeError("Se requiere un cliente PostgreSQL");
  if (typeof listingId !== "string" || listingId.length < 1 || listingId.length > 100) {
    throw new TypeError("Identificador de oferta inválido");
  }
  const result = await client.query(
    "SELECT * FROM market_listings WHERE id = $1 FOR UPDATE",
    [listingId],
  );
  return result.rows[0] ?? null;
}
