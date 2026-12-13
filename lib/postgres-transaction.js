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


/**
 * Atomically claim a Telegram Stars charge. The unique charge_id is the
 * durable idempotency boundary: callers may credit the player only when this
 * function returns true, and must do so in the same transaction.
 */
export async function claimTelegramPayment(client, { chargeId, playerId, stars, created }) {
  if (!client || typeof client.query !== "function") throw new TypeError("Se requiere un cliente PostgreSQL");
  if (typeof chargeId !== "string" || chargeId.length < 1 || chargeId.length > 255) {
    throw new TypeError("chargeId inválido");
  }
  const player = Number(playerId);
  const amount = Number(stars);
  const timestamp = Number(created);
  if (!Number.isSafeInteger(player) || player <= 0) throw new TypeError("playerId inválido");
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new TypeError("stars inválido");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("created inválido");

  const result = await client.query(
    "INSERT INTO payments(charge_id,player_id,stars,created) VALUES($1,$2,$3,$4) ON CONFLICT(charge_id) DO NOTHING RETURNING charge_id",
    [chargeId, player, amount, timestamp],
  );
  return result.rowCount === 1;
}


/**
 * Atomically reserve a market request ID. Must run inside the same transaction
 * as the market mutation and final result update. A false result means another
 * transaction already committed this request ID; callers should load and
 * return its stored result without repeating the mutation.
 */
export async function claimMarketRequest(client, { requestId, actorId, action, created }) {
  if (!client || typeof client.query !== "function") throw new TypeError("Se requiere un cliente PostgreSQL");
  if (typeof requestId !== "string" || requestId.length < 1 || requestId.length > 160) {
    throw new TypeError("requestId inválido");
  }
  const actor = Number(actorId);
  const timestamp = Number(created);
  if (!Number.isSafeInteger(actor) || actor <= 0) throw new TypeError("actorId inválido");
  if (!["publish", "buy", "cancel", "review"].includes(action)) throw new TypeError("action inválida");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("created inválido");

  const result = await client.query(
    "INSERT INTO market_requests(request_id,actor_id,action,result,created) VALUES($1,$2,$3,$4,$5) ON CONFLICT(request_id) DO NOTHING RETURNING request_id",
    [requestId, actor, action, JSON.stringify({ pending: true }), timestamp],
  );
  return result.rowCount === 1;
}
