import crypto from "node:crypto";

const json = (status, body) => ({ status, body });
function header(headers, name) {
  if (typeof headers?.get === "function") return headers.get(name);
  return headers?.[name] ?? headers?.[name.toLowerCase()];
}
function secretMatches(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string" || !expected) return false;
  const a = Buffer.from(received), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Pure update handler; the HTTP adapter supplies parsed JSON and writes the returned status/body.
// Telegram Bot API calls are injected and always happen after database validation transactions close.
export function createTelegramStarsWebhookHandler({ webhookSecret, paymentService, answerPreCheckoutQuery }) {
  if (!webhookSecret || !paymentService || typeof paymentService.validatePreCheckout !== "function"
    || typeof paymentService.confirmPayment !== "function" || typeof answerPreCheckoutQuery !== "function") {
    throw new TypeError("Webhook Stars requiere secreto, servicio de pagos y answerPreCheckoutQuery");
  }
  return async function handle({ headers, update }) {
    if (!secretMatches(header(headers, "x-telegram-bot-api-secret-token"), webhookSecret)) {
      return json(401, { error: "No autorizado" });
    }
    if (!update || typeof update !== "object" || Array.isArray(update)) {
      return json(400, { error: "Actualización Telegram inválida" });
    }
    try {
      const checkout = update.pre_checkout_query;
      if (checkout) {
        const playerId = checkout.from?.id;
        let verdict = { ok: false, error: "Factura inválida" };
        try {
          verdict = await paymentService.validatePreCheckout({
            playerId: String(playerId ?? ""),
            invoicePayload: checkout.invoice_payload,
            totalAmount: checkout.total_amount,
            currency: checkout.currency,
          });
        } catch (error) {
          verdict = { ok: false, error: String(error?.message || "No se pudo validar la compra").slice(0, 180) };
        }
        await answerPreCheckoutQuery({
          pre_checkout_query_id: checkout.id,
          ok: verdict.ok === true,
          ...(verdict.ok === true ? {} : { error_message: verdict.error || "La compra ya no está disponible" }),
        });
      }

      const payment = update.message?.successful_payment;
      if (payment) {
        const playerId = update.message?.from?.id;
        if (playerId === undefined || playerId === null) return json(400, { error: "Pago sin jugador asociado" });
        const result = await paymentService.confirmPayment({ playerId: String(playerId), payment });
        return json(200, { ok: true, payment: result.status || "completed", duplicate: !!result.duplicate });
      }
      return json(200, { ok: true });
    } catch {
      // A server/database failure must be retried by Telegram; never acknowledge an unrecorded charge.
      return json(500, { error: "No se pudo registrar la actualización de Telegram" });
    }
  };
}
