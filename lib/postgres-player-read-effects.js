/**
 * PostgreSQL read/write effects used by the player action and view pipeline.
 * All functions accept the caller's transaction client so farm state and
 * associated scores/referral state can commit or roll back together.
 */

function safeId(value, field) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0) throw new TypeError(`${field} inválido`);
  return n;
}

function finite(value, field, { min = 0 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) throw new TypeError(`${field} inválido`);
  return n;
}

function count(value) {
  const n = Number(value || 0);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("Conteo PostgreSQL fuera de rango");
  return n;
}

export async function addPgWeeklyAndMonthlyScore(client, {
  playerId, points, week, month,
}) {
  const id = safeId(playerId, "playerId");
  const score = finite(points, "points");
  if (score === 0) return false;
  const w = safeId(week, "week");
  const m = safeId(month, "month");
  await client.query(
    `INSERT INTO monthly(month,player_id,score) VALUES($1,$2,$3)
     ON CONFLICT(month,player_id) DO UPDATE SET score=monthly.score+EXCLUDED.score`,
    [m, id, score],
  );
  await client.query(
    `INSERT INTO weekly(week,player_id,score) VALUES($1,$2,$3)
     ON CONFLICT(week,player_id) DO UPDATE SET score=weekly.score+EXCLUDED.score`,
    [w, id, score],
  );
  return true;
}

export async function completePgReferral(client, { invitee, eligible }) {
  const id = safeId(invitee, "invitee");
  if (eligible !== true) return false;
  const result = await client.query(
    "UPDATE referrals SET done=1 WHERE invitee=$1 AND done=0 RETURNING invitee",
    [id],
  );
  return result.rowCount === 1;
}

export async function getPgReferralView(client, {
  playerId, enabled, appLink, meta, max, porAmigo, hitos, invitado, progress,
  claimed = [], created = null, now = null, newWindowHours = 0,
}) {
  const id = safeId(playerId, "playerId");
  const [totals, own] = await Promise.all([
    client.query(
      "SELECT COUNT(*)::text AS total, COALESCE(SUM(done),0)::text AS qualified FROM referrals WHERE inviter=$1",
      [id],
    ),
    client.query("SELECT inviter,done FROM referrals WHERE invitee=$1", [id]),
  ]);
  const total = count(totals.rows[0]?.total);
  const qualified = count(totals.rows[0]?.qualified);
  const mine = own.rows[0];
  return {
    on: !!enabled,
    link: appLink ? `${appLink}${appLink.includes("?") ? "&" : "?"}startapp=r_${id}` : "",
    meta, max, invitados: total, calificados: qualified, porAmigo,
    pendientes: Math.max(0, qualified - Number(progress || 0)),
    hitos: (hitos || []).map((h) => ({
      n: h.n, r: h.r, ok: qualified >= h.n, claimed: claimed.includes(h.n),
    })),
    invitado: invitado || null,
    mio: mine ? { done: !!Number(mine.done), prog: Math.min(meta, Number(progress || 0)) } : null,
    puede: !mine && created !== null && now !== null
      ? finite(created, "player created") > finite(now, "now") - finite(newWindowHours, "newWindowHours") * 60 * 60 * 1000
      : false,
  };
}

export async function getPgAdState(client, {
  playerId, provider = "adsgram", now, dailyLimit, hourlyLimit, cooldownSec,
}) {
  const id = safeId(playerId, "playerId");
  const t = finite(now, "now");
  const dayLimit = finite(dailyLimit, "dailyLimit");
  const hourLimit = finite(hourlyLimit, "hourlyLimit");
  const cooldown = finite(cooldownSec, "cooldownSec");
  if (!["adsgram", "monetag"].includes(provider)) throw new TypeError("Proveedor de anuncios inválido");
  const [usage, last] = await Promise.all([
    client.query(
      `SELECT COUNT(*) FILTER (WHERE ts>$2)::text AS day_count,
              COUNT(*) FILTER (WHERE ts>$3)::text AS hour_count
         FROM ad_log
        WHERE player_id=$1
          AND (($4='monetag' AND prov='monetag') OR
               ($4='adsgram' AND (prov IS NULL OR prov<>'monetag')))`,
      [id, t - 24 * 60 * 60 * 1000, t - 60 * 60 * 1000, provider],
    ),
    client.query(
      "SELECT MAX(ts)::text AS last FROM ad_log WHERE player_id=$1 AND ts>$2",
      [id, t - 24 * 60 * 60 * 1000],
    ),
  ]);
  const usedDay = count(usage.rows[0]?.day_count);
  const usedHour = count(usage.rows[0]?.hour_count);
  const leftDay = Math.max(0, dayLimit - usedDay);
  const leftHour = Math.max(0, hourLimit - usedHour);
  const lastAny = last.rows[0]?.last == null ? null : finite(last.rows[0].last, "lastAd");
  const cool = lastAny
    ? Math.max(0, Math.ceil((lastAny + cooldown * 1000 - t) / 1000))
    : 0;
  return { leftDay, leftHour, left: Math.min(leftDay, leftHour), cool };
}

export async function syncPgEvents(client, now) {
  const t = finite(now, "now");
  await client.query(
    "UPDATE events SET status='active',ends=starts+rem,updated=$1 WHERE status='scheduled' AND starts<=$1",
    [t],
  );
  await client.query(
    "UPDATE events SET status='ended',updated=$1 WHERE status='active' AND ends<=$1",
    [t],
  );
}

export async function getPgEventsForModifiers(client, { now, historicalAt = null }) {
  const t = finite(historicalAt ?? now, "event time");
  if (historicalAt === null) {
    await syncPgEvents(client, now);
    const result = await client.query(
      "SELECT type,params FROM events WHERE status='active' ORDER BY id ASC",
    );
    return result.rows.map((row) => ({ ...row, params: parseEventParams(row.params) }));
  }
  const result = await client.query(
    `SELECT type,params FROM events
      WHERE status IN ('active','ended') AND ends-dur<=$1 AND ends>=$1
      ORDER BY id ASC`,
    [t],
  );
  return result.rows.map((row) => ({ ...row, params: parseEventParams(row.params) }));
}

function parseEventParams(value) {
  if (value === null || value === undefined || value === "") return {};
  if (typeof value === "object") return value;
  try { return JSON.parse(value); }
  catch (error) { throw new Error(`Parámetros de evento corruptos: ${error.message}`); }
}

export async function getPgCooperativeView(client, {
  playerId, week, maxMembers, goal, reward, minDays, now, claimed = false, weekEnds = null,
}) {
  const id = safeId(playerId, "playerId");
  const w = safeId(week, "week");
  const membership = await client.query(
    `SELECT m.coop_id AS id,m.joined,c.name,c.owner
       FROM coop_members m JOIN coops c ON c.id=m.coop_id
      WHERE m.player_id=$1`,
    [id],
  );
  const coop = membership.rows[0];
  if (!coop) return null;
  const [scoreResult, countResult, membersResult] = await Promise.all([
    client.query(
      "SELECT COALESCE(SUM(w.score),0)::text AS score FROM coop_members m JOIN weekly w ON w.player_id=m.player_id AND w.week=$1 WHERE m.coop_id=$2",
      [w, coop.id],
    ),
    client.query("SELECT COUNT(*)::text AS total FROM coop_members WHERE coop_id=$1", [coop.id]),
    client.query(
      `SELECT m.player_id AS id,p.name,COALESCE(w.score,0)::text AS score
         FROM coop_members m JOIN players p ON p.id=m.player_id
         LEFT JOIN weekly w ON w.player_id=m.player_id AND w.week=$1
        WHERE m.coop_id=$2
        ORDER BY COALESCE(w.score,0) DESC,m.joined ASC
        LIMIT 20`,
      [w, coop.id],
    ),
  ]);
  const score = Math.floor(finite(scoreResult.rows[0]?.score || 0, "coop score"));
  const members = count(countResult.rows[0]?.total);
  const timestamp = finite(now, "now");
  const joined = finite(coop.joined, "coop joined");
  return {
    id: safeId(coop.id, "coopId"), name: coop.name, owner: Number(coop.owner) === id,
    members, max: maxMembers, score, goal, reward,
    claimed: !!claimed,
    canClaim: score >= goal && !claimed && timestamp - joined >= minDays * 24 * 60 * 60 * 1000,
    ...(weekEnds === null ? {} : { weekEnds }),
    list: membersResult.rows.map((row) => ({
      id: Number(row.id), name: (row.name || "Jugador").slice(0, 16),
      score: Math.floor(finite(row.score, "member score")),
      me: Number(row.id) === id, owner: Number(row.id) === Number(coop.owner),
    })),
  };
}

export async function getPgRedemptionCount(client, playerId) {
  const id = safeId(playerId, "playerId");
  const result = await client.query(
    "SELECT COUNT(*)::text AS total FROM redemptions WHERE player_id=$1",
    [id],
  );
  return count(result.rows[0]?.total);
}

export async function getPgPodium(client, { period, value }) {
  const table = period === "weekly" ? "weekly" : period === "monthly" ? "monthly" : null;
  const key = period === "weekly" ? "week" : period === "monthly" ? "month" : null;
  if (!table || !key) throw new TypeError("Período de podio inválido");
  const n = safeId(value, "period value");
  const result = await client.query(
    `SELECT w.player_id
       FROM ${table} w JOIN players p ON p.id=w.player_id
      WHERE w.${key}=$1 AND w.score>0 AND p.banned=0
      ORDER BY w.score DESC,w.player_id ASC
      LIMIT 3`,
    [n],
  );
  return result.rows.map((row) => safeId(row.player_id, "podium playerId"));
}

export async function getPgPrizeForPlayer(client, {
  playerId, period, currentPeriod, claimedThrough = 0, window, prizes,
}) {
  const id = safeId(playerId, "playerId");
  const cur = safeId(currentPeriod, "currentPeriod");
  const span = safeId(window, "window");
  if (!Array.isArray(prizes) || prizes.length < 3) throw new TypeError("Premios de podio inválidos");
  const start = Math.max(Number(claimedThrough || 0) + 1, cur - span);
  for (let value = start; value < cur; value++) {
    const podium = await getPgPodium(client, { period, value });
    const rank = podium.indexOf(id);
    if (rank >= 0) return { [period === "weekly" ? "week" : "month"]: value, rank: rank + 1, harv: prizes[rank] };
  }
  return null;
}
