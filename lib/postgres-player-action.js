import { lockPlayers, withPgTransaction } from "./postgres-transaction.js";

/**
 * Transactional equivalent of server.js act().
 * Domain callbacks use this transaction's client and must not perform
 * external/network effects that cannot be rolled back.
 *
 * SQLite act() commits the player mutation before constructing its response
 * view. Keep that boundary: response reads must not hold the player's write
 * lock or make a committed action appear to have failed if view construction
 * encounters a transient read error.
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
  for (const key of ["ensurePlayer", "hydratePlayer", "normalizeLevel", "preparePlayer", "finalizePlayer", "savePlayer", "buildView"]) {
    if (typeof adapters[key] !== "function") throw new TypeError(`Falta adaptador ${key}`);
  }

  const committed = await withPgTransaction(pool, async (client) => {
    await adapters.ensurePlayer(client, id, name, timestamp);
    await lockPlayers(client, [id]);
    const selected = await client.query("SELECT * FROM players WHERE id=$1", [id]);
    const row = selected.rows[0];
    if (!row) throw new Error("No se encontró la granja");
    const player = await adapters.hydratePlayer(row);

    // Optional pre-level initialization mirrors SQLite act() setup hooks (e.g. isolated preview farms).
    if (typeof adapters.initializePlayer === "function") {
      await adapters.initializePlayer(player, { client, timestamp, admin });
    }
    await adapters.normalizeLevel(player);
    if (player.banned && !admin) {
      const error = new Error("Tu cuenta está suspendida");
      error.status = 400;
      throw error;
    }
    if (name && name !== player.name && !admin) player.name = name;

    // Exact SQLite act() ordering:
    // nivelGranjero -> ban/name checks -> granjeroTrabaja -> accrue -> roll
    // -> fmLimpiar -> action callback -> pedidosSemana -> refCheck -> extra.nl -> put.
    await adapters.preparePlayer(player, timestamp, client);
    const result = await action(player, client, timestamp);
    await adapters.finalizePlayer(player, timestamp, client);
    player.extra = player.extra || {};
    player.extra.nl = timestamp;
    await adapters.savePlayer(client, player);
    return { player, result };
  });

  // Deliberately outside the transaction, matching SQLite act()'s post-COMMIT
  // view construction. The adapter may perform fresh reads using the pool.
  return adapters.buildView(committed.player, {
    pool,
    result: committed.result,
    now: timestamp,
  });
}
