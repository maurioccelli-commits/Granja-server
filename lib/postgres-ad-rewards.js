import { lockPlayers, withPgTransaction } from "./postgres-transaction.js";

const AD_TYPES = new Set(["semillas", "remedio", "agua", "acelerar"]);

export async function createPgAdSessionTicket(pool, {
  playerId,
  ticketId,
  provider = "adsgram",
  tipo,
  plot = null,
  createdAt,
  expiresAt,
}) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (typeof ticketId !== "string" || !ticketId.trim() || ticketId.length > 160) throw new TypeError("ticketId inválido");
  if (provider !== "adsgram") throw new TypeError("provider inválido");
  if (!AD_TYPES.has(tipo)) throw new TypeError("tipo de anuncio inválido");
  if (plot !== null && (!Number.isInteger(plot) || plot < 0 || plot > 100)) throw new TypeError("plot inválido");
  if (!Number.isSafeInteger(createdAt) || createdAt < 0 ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= createdAt) throw new TypeError("vigencia inválida");

  return withPgTransaction(pool, async (client) => {
    const result = await client.query(
      `INSERT INTO ad_session_tickets(
         player_id,ticket_id,provider,tipo,plot,created_at,expires_at,status,claimed_at,result
       ) VALUES($1,$2,$3,$4,$5,$6,$7,'pending',NULL,NULL)
       ON CONFLICT(player_id) DO UPDATE SET
         ticket_id=EXCLUDED.ticket_id,provider=EXCLUDED.provider,tipo=EXCLUDED.tipo,
         plot=EXCLUDED.plot,created_at=EXCLUDED.created_at,expires_at=EXCLUDED.expires_at,
         status='pending',claimed_at=NULL,result=NULL
       RETURNING player_id,ticket_id,provider,tipo,plot,created_at,expires_at,status`,
      [id, ticketId, provider, tipo, plot, createdAt, expiresAt],
    );
    return result.rows[0];
  });
}

/**
 * Atomically consumes an AdsGram ticket and credits its reward.
 * Player state, ad_log, optional farm activity and ticket status commit together.
 */
export async function claimAndApplyPgAdReward(pool, {
  playerId,
  name,
  now,
  provider = "adsgram",
  activityDescription = null,
}, adapters = {}) {
  const id = Number(playerId);
  const timestamp = Number(now);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (!Number.isSafeInteger(timestamp) || timestamp < 0) throw new TypeError("now inválido");
  if (provider !== "adsgram") throw new TypeError("provider inválido");
  for (const key of ["hydratePlayer", "normalizeLevel", "preparePlayer", "applyReward", "finalizePlayer", "savePlayer"]) {
    if (typeof adapters[key] !== "function") throw new TypeError(`Falta adaptador ${key}`);
  }

  return withPgTransaction(pool, async (client) => {
    await lockPlayers(client, [id]);
    const ticketResult = await client.query(
      "SELECT * FROM ad_session_tickets WHERE player_id=$1 FOR UPDATE",
      [id],
    );
    const ticket = ticketResult.rows[0];
    if (!ticket) throw new Error("sin solicitud de video pendiente");
    if (ticket.status === "rewarded") {
      return { ...(ticket.result || {}), duplicate: true };
    }
    if (ticket.provider !== provider) throw new Error("el video pedido era de otro proveedor");
    if (ticket.status !== "pending" || Number(ticket.expires_at) <= timestamp) {
      throw new Error("sin solicitud de video pendiente");
    }

    const playerResult = await client.query("SELECT * FROM players WHERE id=$1", [id]);
    const row = playerResult.rows[0];
    if (!row) throw new Error("No se encontró la granja");
    const player = await adapters.hydratePlayer(row);
    await adapters.normalizeLevel(player);
    if (player.banned) {
      const error = new Error("Tu cuenta está suspendida");
      error.status = 400;
      throw error;
    }
    if (name && name !== player.name) player.name = name;

    await adapters.preparePlayer(player, timestamp, client);
    const reward = await adapters.applyReward(player, ticket, client, timestamp);
    await client.query(
      "INSERT INTO ad_log(player_id,ts,prov) VALUES($1,$2,$3)",
      [id, timestamp, provider],
    );
    await adapters.finalizePlayer(player, timestamp, client);
    player.extra = player.extra || {};
    player.extra.nl = timestamp;
    await adapters.savePlayer(client, player);

    if (activityDescription) {
      await client.query(
        "INSERT INTO farm_activity(player_id,event_type,description,created) VALUES($1,'video',$2,$3)",
        [id, String(activityDescription).slice(0, 240), timestamp],
      );
    }
    const response = typeof adapters.buildResponse === "function"
      ? await adapters.buildResponse(player, reward, ticket, client)
      : { ok: true, reward: reward ?? null };
    await client.query(
      `UPDATE ad_session_tickets
          SET status='rewarded',claimed_at=$1,result=$2::jsonb
        WHERE player_id=$3 AND ticket_id=$4 AND status='pending'`,
      [timestamp, JSON.stringify(response), id, ticket.ticket_id],
    );
    return { ...response, duplicate: false };
  });
}
