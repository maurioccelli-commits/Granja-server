import { withPgTransaction } from "./postgres-transaction.js";

/** A single independent player-scoped counter, stored in market_rate_limits. */
export async function consumePgScopedRateLimit(pool, {
  playerId,
  bucket,
  now = Date.now(),
  max,
  windowMs,
} = {}) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (typeof bucket !== "string" || !/^[a-z0-9:_-]{1,80}$/i.test(bucket)) throw new TypeError("bucket inválido");
  if (!Number.isSafeInteger(now) || now < 0) throw new TypeError("now inválido");
  if (!Number.isSafeInteger(max) || max < 1) throw new TypeError("max inválido");
  if (!Number.isSafeInteger(windowMs) || windowMs < 1) throw new TypeError("windowMs inválido");

  return withPgTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO market_rate_limits(player_id,bucket,window_start,request_count)
       VALUES($1,$2,$3,0) ON CONFLICT(player_id,bucket) DO NOTHING`,
      [id, bucket, now],
    );
    const selected = await client.query(
      `SELECT window_start,request_count FROM market_rate_limits
        WHERE player_id=$1 AND bucket=$2 FOR UPDATE`,
      [id, bucket],
    );
    const row = selected.rows[0];
    const active = row && now >= Number(row.window_start) &&
      now - Number(row.window_start) < windowMs;
    const start = active ? Number(row.window_start) : now;
    const count = active ? Number(row.request_count) : 0;
    if (count >= max) {
      return {
        allowed: false,
        retryAfter: Math.max(1, Math.ceil((start + windowMs - now) / 1000)),
        count,
      };
    }
    const nextCount = count + 1;
    await client.query(
      `UPDATE market_rate_limits SET window_start=$1,request_count=$2
        WHERE player_id=$3 AND bucket=$4`,
      [start, nextCount, id, bucket],
    );
    return {
      allowed: true,
      retryAfter: Math.max(1, Math.ceil((start + windowMs - now) / 1000)),
      count: nextCount,
    };
  });
}

/** Clears a player's named bucket after a successful operation (e.g. code redemption). */
export async function clearPgScopedRateLimit(pool, { playerId, bucket } = {}) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (typeof bucket !== "string" || !/^[a-z0-9:_-]{1,80}$/i.test(bucket)) throw new TypeError("bucket inválido");
  return withPgTransaction(pool, async (client) => {
    const result = await client.query(
      "DELETE FROM market_rate_limits WHERE player_id=$1 AND bucket=$2 RETURNING player_id",
      [id, bucket],
    );
    return result.rowCount === 1;
  });
}

/** Undo a preflight reservation when the attempted operation failed for a non-domain reason. */
export async function releasePgScopedRateLimit(pool, { playerId, bucket } = {}) {
  const id = Number(playerId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new TypeError("playerId inválido");
  if (typeof bucket !== "string" || !/^[a-z0-9:_-]{1,80}$/i.test(bucket)) throw new TypeError("bucket inválido");
  return withPgTransaction(pool, async (client) => {
    const selected = await client.query(
      "SELECT request_count FROM market_rate_limits WHERE player_id=$1 AND bucket=$2 FOR UPDATE",
      [id, bucket],
    );
    if (!selected.rowCount) return false;
    const count = Number(selected.rows[0].request_count);
    if (count <= 1) {
      await client.query("DELETE FROM market_rate_limits WHERE player_id=$1 AND bucket=$2", [id, bucket]);
    } else {
      await client.query(
        "UPDATE market_rate_limits SET request_count=$1 WHERE player_id=$2 AND bucket=$3",
        [count - 1, id, bucket],
      );
    }
    return true;
  });
}
