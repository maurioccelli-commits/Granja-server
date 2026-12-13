import {createInitialPlayerState} from "./application/player-state.js";
export async function getPlayer(client, playerId, { forUpdate = false } = {}) {
  const suffix = forUpdate ? " FOR UPDATE" : "";
  const result = await client.query(
    `SELECT id,telegram_user_id,name,banned,state,version,created_at,updated_at FROM players WHERE id=$1${suffix}`,
    [String(playerId)],
  );
  return result.rows[0] || null;
}

export async function createPlayer(client, { id, telegramUserId = id, name = "", now = Date.now(), initialState } = {}) {
  const state = initialState ?? createInitialPlayerState(now);
  const result = await client.query(
    `INSERT INTO players(id,telegram_user_id,name,state,created_at,updated_at)
     VALUES($1,$2,$3,$4::jsonb,$5,$5)
     ON CONFLICT(id) DO UPDATE SET name=EXCLUDED.name
     RETURNING id,telegram_user_id,name,banned,state,version,created_at,updated_at`,
    [String(id), String(telegramUserId), String(name).slice(0,120), JSON.stringify(state), now],
  );
  return result.rows[0];
}

export async function savePlayerState(client, playerId, state, now = Date.now()) {
  const result = await client.query(
    "UPDATE players SET state=$2::jsonb,version=version+1,updated_at=$3 WHERE id=$1 RETURNING version",
    [String(playerId), JSON.stringify(state), now],
  );
  if (!result.rowCount) throw new Error("Jugador no encontrado al guardar");
  return Number(result.rows[0].version);
}
