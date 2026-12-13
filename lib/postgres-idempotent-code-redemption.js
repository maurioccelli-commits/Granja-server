import { runPgIdempotentPlayerAction } from "./postgres-player-action-idempotency.js";
import { redeemPgCode } from "./postgres-code-redemption.js";
import { consumePgScopedRateLimit, clearPgScopedRateLimit, releasePgScopedRateLimit } from "./postgres-scoped-rate-limit.js";

const FAILURE_BUCKET = "code_failures";
const FAILURE_MAX = 5;
const FAILURE_WINDOW_MS = 10 * 60 * 1000;

/**
 * Promo-code action composed with durable action idempotency and a durable
 * failed-attempt counter. The limiter is incremented before execution: a
 * successful redemption clears it, while a failed 4xx attempt keeps it.
 * The economic mutation and redemption remain one PostgreSQL transaction.
 */
export async function runPgIdempotentCodeRedemption(pool, {
  playerId, name, now, requestId, code, dailyLimit, admin = false,
}, applyReward, adapters = {}) {
  if (typeof applyReward !== "function") throw new TypeError("applyReward debe ser una función");
  const normalizedCode = String(code || "").trim().toUpperCase();
  const id = Number(playerId);
  const timestamp = Number(now);

  const attempt = await consumePgScopedRateLimit(pool, {
    playerId: id,
    bucket: FAILURE_BUCKET,
    now: timestamp,
    max: FAILURE_MAX,
    windowMs: FAILURE_WINDOW_MS,
  });
  if (!attempt.allowed) {
    const error = new Error("Demasiados intentos fallidos. Probá de nuevo en unos minutos");
    error.status = 400;
    error.retryAfter = attempt.retryAfter;
    throw error;
  }

  try {
    const result = await runPgIdempotentPlayerAction(pool, {
      playerId, name, now, admin, requestId,
      route: "codes/redeem",
      payload: { code: normalizedCode },
    }, async (player, client, actionTimestamp) => {
      const redeemed = await redeemPgCode(client, {
        playerId, code: normalizedCode, now: actionTimestamp, dailyLimit,
      }, async (rewards, seedEligible) =>
        applyReward(player, rewards, seedEligible, { client, now: actionTimestamp })
      );
      return {
        code: redeemed.code,
        rewards: redeemed.rewards,
        seedEligible: redeemed.seedEligible,
        used: redeemed.used,
        premio: redeemed.premio,
      };
    }, adapters);

    await clearPgScopedRateLimit(pool, { playerId: id, bucket: FAILURE_BUCKET });
    return result;
  } catch (error) {
    // SQLite counts only 400-level domain failures. Undo reservations for
    // conflicts, malformed request IDs and infrastructure errors.
    if (error?.status === 400) {
      if (attempt.count === FAILURE_MAX) {
        await pool.query(
          `INSERT INTO alerts(ts,player_id,kind,detail)
           SELECT $1,$2,'códigos','5 intentos fallidos de canje seguidos'
            WHERE NOT EXISTS (
              SELECT 1 FROM alerts WHERE player_id=$2 AND kind='códigos' AND ts>$1::bigint-$3::bigint
            )`,
          [timestamp, id, 60 * 60 * 1000],
        );
      }
      if (/máximo de \d+ códigos/.test(String(error.message || ""))) {
        await pool.query(
          `INSERT INTO alerts(ts,player_id,kind,detail)
           SELECT $1,$2,'límite',$4
            WHERE NOT EXISTS (
              SELECT 1 FROM alerts WHERE player_id=$2 AND kind='límite' AND ts>$1-$3
            )`,
          [timestamp, id, 60 * 60 * 1000, String(error.message).slice(0, 160)],
        );
      }
    } else {
      await releasePgScopedRateLimit(pool, { playerId: id, bucket: FAILURE_BUCKET });
    }
    throw error;
  }
}
