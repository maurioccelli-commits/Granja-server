import { createHash } from "node:crypto";
import { lockPlayers, withPgTransaction } from "./postgres-transaction.js";

/**
 * Executes one player mutation with a durable, per-player request identity.
 *
 * The request claim, player mutation, and serialized domain result commit in
 * one PostgreSQL transaction. A retry with the same key and same route/payload
 * returns the stored domain result without invoking the action callback again.
 * Reusing a key for another route or payload is rejected.
 *
 * The response view remains post-commit, matching SQLite act(). Therefore the
 * replay rebuilds a fresh view from the current player row, while preserving
 * the original action result. Network effects must remain outside action().
 */
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  return "{" + Object.keys(value).sort().map((key) =>
    JSON.stringify(key) + ":" + canonicalJson(value[key])
  ).join(",") + "}";
}

export async function runPgIdempotentPlayerAction(pool, {
  playerId, name, now, admin = false, requestId, route, payload,
}, action, adapters = {}) {
  const id = Number(playerId);
  const timestamp = Number(now);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("now inválido");
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) throw new TypeError("requestId inválido");
  if (typeof route !== "string" || !route.trim() || route.length > 160) throw new TypeError("route inválida");
  if (typeof action !== "function") throw new TypeError("action debe ser una función");
  for (const key of ["ensurePlayer", "hydratePlayer", "normalizeLevel", "preparePlayer", "finalizePlayer", "savePlayer", "buildView"]) {
    if (typeof adapters[key] !== "function") throw new TypeError(`Falta adaptador ${key}`);
  }

  const canonicalPayload = canonicalJson(payload ?? null);
  if (typeof canonicalPayload !== "string") throw new TypeError("payload debe ser JSON serializable");
  const payloadHash = createHash("sha256").update(canonicalPayload).digest("hex");
  const committed = await withPgTransaction(pool, async (client) => {
    await adapters.ensurePlayer(client, id, name, timestamp);

    // Unique (player_id, request_id) claim. A concurrent duplicate waits for
    // the first transaction, then reads its committed result.
    const inserted = await client.query(
      `INSERT INTO player_action_requests
         (player_id, request_id, route, payload_sha256, status, created_at)
       VALUES ($1,$2,$3,$4,'processing',$5)
       ON CONFLICT (player_id, request_id) DO NOTHING
       RETURNING request_id`,
      [id, requestId, route, payloadHash, timestamp],
    );
    const firstDelivery = inserted.rowCount === 1;
    const claimResult = await client.query(
      `SELECT route, payload_sha256, status, result
         FROM player_action_requests
        WHERE player_id=$1 AND request_id=$2
        FOR UPDATE`,
      [id, requestId],
    );
    const claim = claimResult.rows[0];
    if (!claim) throw new Error("No se pudo recuperar la solicitud idempotente");
    if (claim.route !== route || claim.payload_sha256 !== payloadHash) {
      const error = new Error("requestId reutilizado con otra acción o datos");
      error.status = 409;
      throw error;
    }
    if (!firstDelivery) {
      if (claim.status !== "completed") throw new Error("Solicitud idempotente en estado inconsistente");
      await lockPlayers(client, [id]);
      const selected = await client.query("SELECT * FROM players WHERE id=$1", [id]);
      if (!selected.rows[0]) throw new Error("No se encontró la granja");
      return { player: await adapters.hydratePlayer(selected.rows[0]), result: claim.result, replayed: true };
    }

    await lockPlayers(client, [id]);
    const selected = await client.query("SELECT * FROM players WHERE id=$1", [id]);
    if (!selected.rows[0]) throw new Error("No se encontró la granja");
    const player = await adapters.hydratePlayer(selected.rows[0]);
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
    await adapters.preparePlayer(player, timestamp, client);
    const result = await action(player, client, timestamp);
    await adapters.finalizePlayer(player, timestamp, client);
    player.extra = player.extra || {};
    player.extra.nl = timestamp;
    await adapters.savePlayer(client, player);
    await client.query(
      `UPDATE player_action_requests
          SET status='completed', result=$3::jsonb, completed_at=$4
        WHERE player_id=$1 AND request_id=$2`,
      [id, requestId, JSON.stringify(result ?? null), timestamp],
    );
    return { player, result: result ?? null, replayed: false };
  });

  const view = await adapters.buildView(committed.player, {
    pool, result: committed.result, now: timestamp,
  });
  return { ...view, actionReplayed: committed.replayed };
}
