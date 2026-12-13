import { withPgTransaction, lockPlayers } from "./postgres-transaction.js";

export async function claimCooperativeWeeklyReward(pool, {
  playerId, week, now, goal = 10_000, minDaysMs = 86_400_000,
  reward = { harv: 500, aguas: 3, remedios: 1 },
}) {
  const player = Number(playerId);
  if (!Number.isSafeInteger(player) || player <= 0) throw new TypeError("playerId inválido");
  if (!Number.isSafeInteger(week) || week < 0) throw new TypeError("week inválida");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  if (!Number.isSafeInteger(goal) || goal <= 0) throw new TypeError("goal inválido");
  if (!Number.isSafeInteger(minDaysMs) || minDaysMs < 0) throw new TypeError("minDaysMs inválido");
  for (const key of ["harv", "aguas", "remedios"]) {
    if (!Number.isSafeInteger(reward?.[key]) || reward[key] < 0) throw new TypeError(`reward.${key} inválido`);
  }

  return withPgTransaction(pool, async (client) => {
    const locked = await lockPlayers(client, [player]);
    if (locked.length !== 1) throw new Error("No existe el jugador");

    const membership = await client.query(
      "SELECT coop_id,joined FROM coop_members WHERE player_id=$1 FOR UPDATE",
      [player],
    );
    if (!membership.rowCount) throw new Error("No estás en una cooperativa");
    const coopId = Number(membership.rows[0].coop_id);

    const coop = await client.query("SELECT id FROM coops WHERE id=$1 FOR UPDATE", [coopId]);
    if (!coop.rowCount) throw new Error("La cooperativa no existe");

    const state = await client.query(
      "SELECT harv, COALESCE(extra::jsonb,'{}'::jsonb)->>'cw' AS claimed_week FROM players WHERE id=$1",
      [player],
    );
    const playerState = state.rows[0];
    if (playerState.claimed_week !== null && Number(playerState.claimed_week) === week) {
      throw new Error("Ya cobraste el premio de esta semana");
    }
    if (now - Number(membership.rows[0].joined) < minDaysMs) {
      throw new Error("Tenés que llevar al menos un día en la cooperativa");
    }

    const score = await client.query(
      "SELECT COALESCE(SUM(w.score),0)::double precision AS score FROM coop_members m JOIN weekly w ON w.player_id=m.player_id AND w.week=$1 WHERE m.coop_id=$2",
      [week, coopId],
    );
    const total = Number(score.rows[0].score);
    if (total < goal) throw new Error("Todavía no alcanzaron la meta");

    const updated = await client.query(
      `UPDATE players
       SET harv=harv+$1,
           extra=jsonb_set(
             jsonb_set(
               jsonb_set(COALESCE(extra::jsonb,'{}'::jsonb),'{cw}',to_jsonb($4::bigint),true),
               '{ag}',to_jsonb(COALESCE((COALESCE(extra::jsonb,'{}'::jsonb)->>'ag')::numeric,0)+$2),true
             ),
             '{rm}',to_jsonb(COALESCE((COALESCE(extra::jsonb,'{}'::jsonb)->>'rm')::numeric,0)+$3),true
           )::text
       WHERE id=$5
       RETURNING harv,extra`,
      [reward.harv, reward.aguas, reward.remedios, week, player],
    );
    if (updated.rowCount !== 1) throw new Error("No se pudo acreditar el premio");
    return { claimed: true, week, coopId, score: total, reward: { ...reward }, player: updated.rows[0] };
  });
}
