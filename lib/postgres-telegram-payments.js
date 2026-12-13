import { withPgTransaction, lockPlayers, claimTelegramPayment } from "./postgres-transaction.js";

/**
 * Apply a Telegram Stars credit exactly once.
 *
 * applyCredit must perform SQL-only work using the supplied transaction client.
 * It must not call Telegram, TON, AdsGram, HTTP services, or mutate process
 * state. The payment claim, player lock, and credit all commit or roll back
 * together. Duplicate charge delivery never invokes applyCredit.
 */
export async function processTelegramStarsPayment(pool, payment, applyCredit) {
  if (typeof applyCredit !== "function") {
    throw new TypeError("applyCredit debe ser una función");
  }

  return withPgTransaction(pool, async (client) => {
    const claimed = await claimTelegramPayment(client, payment);
    if (!claimed) return { applied: false, reason: "duplicate" };

    const locked = await lockPlayers(client, [payment.playerId]);
    if (locked.length !== 1) {
      throw new Error("No existe el jugador asociado al pago de Telegram");
    }

    const result = await applyCredit(client, payment);
    return { applied: true, result };
  });
}
