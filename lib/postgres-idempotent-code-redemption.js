import { runPgIdempotentPlayerAction } from "./postgres-player-action-idempotency.js";
import { redeemPgCode } from "./postgres-code-redemption.js";

/**
 * Promo-code action composed with the durable player-action request ledger.
 * The request claim, reward mutation, redemption row, usage counter, player
 * persistence and stored result share one PostgreSQL transaction.
 * applyReward must mutate only the hydrated player model. External effects
 * must be deferred to an outbox after commit.
 */
export async function runPgIdempotentCodeRedemption(pool, {
  playerId, name, now, requestId, code, dailyLimit, admin = false,
}, applyReward, adapters = {}) {
  if (typeof applyReward !== "function") throw new TypeError("applyReward debe ser una función");
  const normalizedCode = String(code || "").trim().toUpperCase();

  return runPgIdempotentPlayerAction(pool, {
    playerId, name, now, admin, requestId,
    route: "codes/redeem",
    payload: { code: normalizedCode },
  }, async (player, client, timestamp) => {
    const redeemed = await redeemPgCode(client, {
      playerId, code: normalizedCode, now: timestamp, dailyLimit,
    }, async (rewards, seedEligible) =>
      applyReward(player, rewards, seedEligible, { client, now: timestamp })
    );
    return {
      code: redeemed.code,
      rewards: redeemed.rewards,
      seedEligible: redeemed.seedEligible,
      used: redeemed.used,
      premio: redeemed.premio,
    };
  }, adapters);
}
