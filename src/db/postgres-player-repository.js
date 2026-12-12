const PLAYER_COLUMNS = Object.freeze([
  "name", "harv", "seed", "stake", "stake_t", "plots", "created",
  "stake_earned", "seeds", "stakes", "earned", "collect_t", "animals",
  "collects", "extra", "banned", "nt_at", "last_seen", "mgr_balance",
]);
const REQUIRED_JSON_COLUMNS = Object.freeze(["plots", "seeds", "stakes", "earned"]);
const OPTIONAL_JSON_COLUMNS = Object.freeze(["animals", "collects", "extra"]);

function assertClient(client) {
  if (!client || typeof client.query !== "function") {
    throw new TypeError("La operación del jugador requiere un cliente PostgreSQL transaccional.");
  }
}
function assertPlayerId(id) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("El ID del jugador debe ser un entero positivo seguro.");
}
const INTEGER_COLUMNS = Object.freeze(["id", "stake_t", "created", "collect_t", "banned", "nt_at", "last_seen"]);

function normalizePlayerRow(row) {
  const player = { ...row };
  for (const column of INTEGER_COLUMNS) {
    const value = player[column];
    const parsed = typeof value === "bigint" ? Number(value) :
      typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : value;
    if (!Number.isSafeInteger(parsed)) {
      throw new RangeError("El campo entero " + column + " excede el rango seguro del runtime.");
    }
    player[column] = parsed;
  }
  return player;
}

function validatePlayerState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) throw new TypeError("Estado inicial del jugador inválido.");
  const row = {};
  for (const column of PLAYER_COLUMNS) {
    if (!(column in state)) throw new TypeError("Falta el campo obligatorio del jugador: " + column);
    row[column] = state[column];
  }
  for (const column of REQUIRED_JSON_COLUMNS) {
    if (typeof row[column] !== "string") throw new TypeError(column + " debe conservarse como JSON serializado de texto.");
    JSON.parse(row[column]);
  }
  // Legacy SQLite rows may legitimately keep these nullable columns as NULL;
  // createGame.get() already interprets them as empty/default state.
  for (const column of OPTIONAL_JSON_COLUMNS) {
    if (row[column] !== null && typeof row[column] !== "string") throw new TypeError(column + " debe ser JSON serializado o null.");
    if (row[column] !== null) JSON.parse(row[column]);
  }
  for (const column of ["harv", "seed", "stake", "stake_earned", "mgr_balance"]) {
    if (typeof row[column] !== "number" || !Number.isFinite(row[column])) throw new TypeError(column + " debe ser un número finito.");
  }
  for (const column of ["stake_t", "created", "collect_t", "banned", "nt_at", "last_seen"]) {
    if (!Number.isSafeInteger(row[column])) throw new TypeError(column + " debe ser un entero seguro.");
  }
  if (row.name !== null && typeof row.name !== "string") throw new TypeError("name debe ser texto o null.");
  return row;
}

/**
 * Async row-persistence boundary for one player record.
 * All reads and writes run on the same PostgreSQL transaction and the row is
 * locked before the callback executes. JSON columns remain serialized strings,
 * matching the SQLite row shape; this is NOT yet the parsed game-player object
 * returned by createGame.get(). Do not pass these rows directly to game rules.
 * This module is intentionally not wired into the legacy synchronous
 * createGame runtime yet.
 */
export function createPostgresPlayerRepository(database) {
  if (!database || typeof database.withTransaction !== "function") {
    throw new TypeError("Se requiere una base PostgreSQL con withTransaction().");
  }

  return Object.freeze({
    async withPlayer(id, initialState, work) {
      assertPlayerId(id);
      if (typeof work !== "function") throw new TypeError("withPlayer requiere una función de trabajo.");
      const initial = validatePlayerState(initialState);

      return database.withTransaction(async client => {
        assertClient(client);
        await client.query(
          `INSERT INTO players (id, ${PLAYER_COLUMNS.join(", ")})
           VALUES (${["$1", ...PLAYER_COLUMNS.map((_, i) => "$" + (i + 2))].join(", ")})
           ON CONFLICT (id) DO NOTHING`,
          [id, ...PLAYER_COLUMNS.map(column => initial[column])],
        );

        const selected = await client.query("SELECT * FROM players WHERE id = $1 FOR UPDATE", [id]);
        if (selected.rowCount !== 1) throw new Error("No se pudo bloquear el registro del jugador " + id);
        const player = normalizePlayerRow(selected.rows[0]);
        const result = await work(player, client);
        if (player.id !== id) throw new Error("La lógica de juego no puede cambiar el ID del jugador.");
        validatePlayerState(player);

        const assignments = PLAYER_COLUMNS.map((column, i) => column + " = $" + (i + 2)).join(", ");
        const values = PLAYER_COLUMNS.map(column => player[column]);
        const saved = await client.query(
          "UPDATE players SET " + assignments + " WHERE id = $1",
          [id, ...values],
        );
        if (saved.rowCount !== 1) throw new Error("El jugador desapareció durante su transacción: " + id);
        return result;
      });
    },

    async read(id) {
      assertPlayerId(id);
      const result = await database.query("SELECT * FROM players WHERE id = $1", [id]);
      return result.rows[0] ? normalizePlayerRow(result.rows[0]) : null;
    },
  });
}
