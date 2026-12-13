// Telegram Stars invoice payload parser. This module never credits a purchase.
// Prices, availability and reward rules remain in the corresponding application handlers.
const patterns = [
  ["accelerator", /^acel:(\\d+)$/, m => ({ plot: Number(m[1]) })],
  ["seed", /^sem:(\\d+)(?::(\\d+))?$/, m => ({ crop: Number(m[1]), qty: m[2] ? Number(m[2]) : null })],
  ["animal", /^ani:(\\d+)(?::(\\d+))?$/, m => ({ animal: Number(m[1]), qty: m[2] ? Number(m[2]) : 1 })],
  ["water_quantity", /^agq:(\\d+)$/, m => ({ qty: Number(m[1]) })],
  ["plot_watering", /^rie:(12|24):(\\d+|todas)$/, m => ({ hours: Number(m[1]), plot: m[2] === "todas" ? "todas" : Number(m[2]) })],
  ["water", /^agu:(12|24)$/, m => ({ hours: Number(m[1]) })],
  ["farmer", /^grj:(\\d+)$/, m => ({ days: Number(m[1]) })],
  ["animal_watering", /^ria:(12|24):(\\d+)$/, m => ({ hours: Number(m[1]), animal: Number(m[2]) })],
  ["remedy", /^rmd:(\\d+)$/, m => ({ qty: Number(m[1]) })],
  ["decoration", /^adn:([a-z]+)$/, m => ({ decorationId: m[1] })],
];

export function parseTelegramStarsPayload(value) {
  if (value === "wel") return Object.freeze({ type: "welcome", params: Object.freeze({}) });
  if (value === "semillas10") return Object.freeze({ type: "legacy_seeds", params: Object.freeze({}) });
  if (typeof value !== "string" || value.length > 128) return null;
  for (const [type, regex, decode] of patterns) {
    const match = regex.exec(value);
    if (!match) continue;
    const params = decode(match);
    if (Object.values(params).some(v => typeof v === "number" && (!Number.isSafeInteger(v) || v < 0))) return null;
    return Object.freeze({ type, params: Object.freeze(params) });
  }
  return null;
}

export function isTelegramStarsPayment(payment) {
  return !!payment
    && payment.currency === "XTR"
    && typeof payment.telegram_payment_charge_id === "string"
    && payment.telegram_payment_charge_id.length > 0
    && typeof payment.invoice_payload === "string"
    && Number.isSafeInteger(payment.total_amount)
    && payment.total_amount > 0;
}
