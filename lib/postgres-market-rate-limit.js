import { withPgTransaction } from "./postgres-transaction.js";

export const MARKET_RATE_LIMITS = Object.freeze({
  all: { max: 60, windowMs: 60_000 },
  "mercado/estado": { max: 30, windowMs: 60_000 },
  "mercado/publicar": { max: 5, windowMs: 10 * 60_000 },
  "mercado/comprar": { max: 20, windowMs: 60_000 },
  "mercado/cancelar": { max: 10, windowMs: 60_000 },
  "mercado/calificar": { max: 10, windowMs: 60_000 },
});

function validate({ playerId, route, now, limits }) {
  if (!Number.isSafeInteger(Number(playerId)) || Number(playerId) <= 0) throw new TypeError("playerId inválido");
  if (typeof route !== "string" || !route.trim()) throw new TypeError("route inválida");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  if (!limits || !limits.all || !Number.isSafeInteger(limits.all.max) || limits.all.max < 1 ||
      !Number.isSafeInteger(limits.all.windowMs) || limits.all.windowMs < 1) {
    throw new TypeError("Límite global inválido");
  }
}

export async function checkPgMarketRateLimit(pool, {
  playerId,
  route,
  now = Date.now(),
  limits = MARKET_RATE_LIMITS,
} = {}) {
  validate({ playerId, route, now, limits });
  const id = Number(playerId);
  const rules = [["all", limits.all]];
  if (limits[route]) rules.push([route, limits[route]]);
  for (const [bucket, rule] of rules) {
    if (!Number.isSafeInteger(rule.max) || rule.max < 1 ||
        !Number.isSafeInteger(rule.windowMs) || rule.windowMs < 1) {
      throw new TypeError(`Límite inválido para ${bucket}`);
    }
  }

  return withPgTransaction(pool, async (client) => {
    const ordered = [...rules].sort(([a], [b]) => a.localeCompare(b));
    for (const [bucket] of ordered) {
      await client.query(
        `INSERT INTO market_rate_limits(player_id,bucket,window_start,request_count)
         VALUES($1,$2,$3,0) ON CONFLICT(player_id,bucket) DO NOTHING`,
        [id, bucket, now],
      );
    }
    const selected = await client.query(
      `SELECT bucket,window_start,request_count
         FROM market_rate_limits
        WHERE player_id=$1 AND bucket=ANY($2::text[])
        ORDER BY bucket
        FOR UPDATE`,
      [id, ordered.map(([bucket]) => bucket)],
    );
    const byBucket = new Map(selected.rows.map((row) => [row.bucket, row]));
    const states = rules.map(([bucket, rule]) => {
      const row = byBucket.get(bucket);
      const active = row && now >= Number(row.window_start) &&
        now - Number(row.window_start) < rule.windowMs;
      return {
        bucket,
        rule,
        start: active ? Number(row.window_start) : now,
        count: active ? Number(row.request_count) : 0,
      };
    });
    const blocked = states.filter((state) => state.count >= state.rule.max);
    if (blocked.length) {
      const retryAfter = Math.max(...blocked.map((state) =>
        Math.max(1, Math.ceil((state.start + state.rule.windowMs - now) / 1000))));
      const reason = blocked.map((state) => state.bucket).join(",");
      await client.query(
        "INSERT INTO market_abuse_events(player_id,route,reason,occurred) VALUES($1,$2,$3,$4)",
        [id, route.slice(0, 80), reason, now],
      );
      await client.query(
        "DELETE FROM market_abuse_events WHERE occurred < $1",
        [now - 30 * 24 * 60 * 60_000],
      );
      return { allowed: false, retryAfter };
    }

    for (const state of states) {
      await client.query(
        `UPDATE market_rate_limits
            SET window_start=$1,request_count=$2
          WHERE player_id=$3 AND bucket=$4`,
        [state.start, state.count + 1, id, state.bucket],
      );
    }
    return { allowed: true, retryAfter: 0 };
  });
}
