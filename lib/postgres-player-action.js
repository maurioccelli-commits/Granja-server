import { lockPlayers, withPgTransaction } from "./postgres-transaction.js";

/**
 * Transactional equivalent of server.js act().
 * All game-specific work remains in injected domain callbacks; callbacks must
 * use this transaction's client for SQL and must not perform network effects.
 */
export async function runPgPlayerAction(pool, {
  playerId,
  name,
  now,
  admin = false,
}, action, adapters = {}) {
  const id = Number(playerId);
  const timestamp = Number(now);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("now inválido");
  if (typeof action !== "function") throw new TypeError("action debe ser una función");
  for (const key of ["ensurePlayer", "hydratePlayer", "normalizeLevel", "preparePlayer", "savePlayer", "buildView"]) {
    if (typeof adapters[key] !== "function") throw new TypeError(`Falta adaptador ${key}`);
  }

  return withPgTransaction(pool, async (client) => {
    await adapters.ensurePlayer(client, id, name, timestamp);
    await lockPlayers(client, [id]);
    const selected = await client.query("SELECT * FROM players WHERE id=$1", [id]);
    const row = selected.rows[0];
    if (!row) throw new Error("No se encontró la granja");
    const player = await adapters.hydratePlayer(row);

    await adapters.normalizeLevel(player);
    if (player.banned && !admin) {
      const error = new Error("Tu cuenta está suspendida");
      error.status = 400;
      throw error;
    }
    if (name && name !== player.name && !admin) player.name = name;

    // Must preserve the exact SQLite act() ordering inside this callback:
    // granjeroTrabaja -> accrue -> roll -> fmLimpiar -> fn -> pedidosSemana -> refCheck.
    await adapters.preparePlayer(player, timestamp, client);
    const result = await action(player, client, timestamp);
    if (typeof adapters.markSeen === "function") await adapters.markSeen(player, timestamp);
    await adapters.savePlayer(client, player);
    return adapters.buildView(player, { client, result, now: timestamp });
  });
}
