import { withTransaction } from "../db.js";
import { isValidPlayerId } from "../player-actions.js";
import { parseTelegramStarsPayload, isTelegramStarsPayment } from "./telegram-stars.js";

function paymentError(message, status = 400) {
  return Object.assign(new Error(message), { status });
}
function validateEnvelope({ playerId, invoicePayload, totalAmount, currency = "XTR" }) {
  if (!isValidPlayerId(playerId)) throw paymentError("Jugador inválido");
  if (currency !== "XTR") throw paymentError("La moneda del pago no es Telegram Stars");
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) throw paymentError("Importe de Stars inválido");
  const invoice = parseTelegramStarsPayload(invoicePayload);
  if (!invoice) throw paymentError("Factura Stars desconocida o inválida");
  return invoice;
}

// Both callbacks run inside the transaction. Validation must re-check current price,
// stock and eligibility; applyPurchase must return { state, result }.
export function createTelegramStarsPaymentService({ pool, validateInvoice, applyPurchase, now = () => Date.now() }) {
  if (!pool || typeof validateInvoice !== "function" || typeof applyPurchase !== "function") {
    throw new TypeError("Telegram Stars requiere pool, validateInvoice y applyPurchase");
  }
  async function validatePreCheckout({ playerId, invoicePayload, totalAmount, currency = "XTR" }) {
    const invoice = validateEnvelope({ playerId, invoicePayload, totalAmount, currency });
    return withTransaction(pool, async client => {
      const locked = await client.query("SELECT id,banned,state FROM players WHERE id=$1 FOR UPDATE", [String(playerId)]);
      const player = locked.rows[0];
      if (!player) return { ok: false, error: "Jugador no encontrado" };
      if (player.banned) return { ok: false, error: "Cuenta suspendida" };
      const verdict = await validateInvoice({ client, player, invoice, totalAmount, currency, now: now() });
      return verdict === true || verdict?.ok === true
        ? { ok: true }
        : { ok: false, error: String(verdict?.error || "La compra ya no está disponible").slice(0, 180) };
    });
  }
  async function confirmPayment({ playerId, payment }) {
    if (!isTelegramStarsPayment(payment)) throw paymentError("Confirmación de pago Stars incompleta");
    const invoice = validateEnvelope({ playerId, invoicePayload: payment.invoice_payload, totalAmount: payment.total_amount, currency: payment.currency });
    const timestamp = now();
    return withTransaction(pool, async client => {
      const locked = await client.query("SELECT id,banned,state FROM players WHERE id=$1 FOR UPDATE", [String(playerId)]);
      const player = locked.rows[0];
      if (!player) throw paymentError("Jugador no encontrado", 404);
      if (player.banned) throw paymentError("Cuenta suspendida", 403);
      const existing = await client.query(
        "SELECT player_id,payment_type,amount,currency,status,payload FROM payment_events WHERE provider='telegram_stars' AND external_id=$1 FOR UPDATE",
        [payment.telegram_payment_charge_id],
      );
      if (existing.rowCount) {
        const row = existing.rows[0];
        const same = String(row.player_id) === String(playerId)
          && row.payment_type === invoice.type
          && Number(row.amount) === payment.total_amount
          && row.currency === payment.currency
          && row.payload?.invoice_payload === payment.invoice_payload;
        if (!same) throw paymentError("El identificador de cobro ya está asociado a otra compra", 409);
        return { ok: true, duplicate: true, result: row.payload?.result ?? null };
      }
      const verdict = await validateInvoice({ client, player, invoice, totalAmount: payment.total_amount, currency: payment.currency, now: timestamp, confirming: true });
      if (!(verdict === true || verdict?.ok === true)) {
        throw paymentError(String(verdict?.error || "La compra ya no es válida").slice(0, 180), 409);
      }
      const applied = await applyPurchase({ client, player, state: structuredClone(player.state), invoice, payment, now: timestamp });
      if (!applied || typeof applied !== "object" || !("state" in applied)) throw new TypeError("applyPurchase debe devolver { state, result }");
      await client.query("UPDATE players SET state=$2::jsonb,version=version+1,updated_at=$3 WHERE id=$1", [String(playerId), JSON.stringify(applied.state), timestamp]);
      const safePayload = { invoice_payload: payment.invoice_payload, result: applied.result ?? null };
      await client.query(
        "INSERT INTO payment_events(provider,external_id,player_id,payment_type,amount,currency,status,payload,created_at,updated_at) VALUES('telegram_stars',$1,$2,$3,$4,'XTR','completed',$5::jsonb,$6,$6)",
        [payment.telegram_payment_charge_id, String(playerId), invoice.type, payment.total_amount, JSON.stringify(safePayload), timestamp],
      );
      await client.query("INSERT INTO farm_activity(player_id,event_type,description,created_at) VALUES($1,'compra','Compra confirmada con Telegram Stars',$2)", [String(playerId), timestamp]);
      return { ok: true, duplicate: false, result: applied.result ?? null };
    });
  }
  return Object.freeze({ validatePreCheckout, confirmPayment });
}
