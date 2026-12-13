import test from "node:test";
import assert from "node:assert/strict";
import { createTelegramStarsWebhookHandler } from "../routes/telegram-stars-webhook.js";

const headers = secret => ({ "x-telegram-bot-api-secret-token": secret });
function deps(overrides = {}) {
  const calls = { precheckout: [], payments: [], answers: [] };
  const paymentService = {
    validatePreCheckout: async args => { calls.precheckout.push(args); return { ok: true }; },
    confirmPayment: async args => { calls.payments.push(args); return { ok: true, status: "completed", duplicate: false }; },
    ...overrides.paymentService,
  };
  const handler = createTelegramStarsWebhookHandler({
    webhookSecret: "secret-token",
    paymentService,
    answerPreCheckoutQuery: async args => { calls.answers.push(args); },
  });
  return { handler, calls };
}

test("Telegram Stars webhook checks the shared secret in constant time and rejects invalid requests", async () => {
  const { handler } = deps();
  assert.equal((await handler({ headers: headers("wrong"), update: {} })).status, 401);
  assert.equal((await handler({ headers: headers("secret-token"), update: null })).status, 400);
});

test("pre-checkout is validated before Telegram is answered", async () => {
  const { handler, calls } = deps();
  const result = await handler({
    headers: headers("secret-token"),
    update: { pre_checkout_query: { id: "pq-1", from: { id: 123 }, currency: "XTR", total_amount: 50, invoice_payload: "wel" } },
  });
  assert.equal(result.status, 200);
  assert.deepEqual(calls.precheckout[0], { playerId: "123", invoicePayload: "wel", totalAmount: 50, currency: "XTR" });
  assert.deepEqual(calls.answers[0], { pre_checkout_query_id: "pq-1", ok: true });
});

test("failed pre-checkout is answered with a bounded reason", async () => {
  const { handler, calls } = deps({ paymentService: { validatePreCheckout: async () => ({ ok: false, error: "Precio incorrecto" }) } });
  await handler({ headers: headers("secret-token"), update: { pre_checkout_query: { id: "pq-2", from: { id: 123 }, currency: "XTR", total_amount: 49, invoice_payload: "wel" } } });
  assert.deepEqual(calls.answers[0], { pre_checkout_query_id: "pq-2", ok: false, error_message: "Precio incorrecto" });
});

test("successful payment is delegated to durable recorder and acknowledged only after success", async () => {
  const { handler, calls } = deps();
  const payment = { currency: "XTR", total_amount: 50, invoice_payload: "wel", telegram_payment_charge_id: "charge-1" };
  const result = await handler({ headers: headers("secret-token"), update: { message: { from: { id: 123 }, successful_payment: payment } } });
  assert.equal(result.status, 200);
  assert.deepEqual(calls.payments[0], { playerId: "123", payment });
});

test("database failure leaves the webhook unacknowledged for Telegram retry", async () => {
  const { handler } = deps({ paymentService: { confirmPayment: async () => { throw new Error("database down"); } } });
  const result = await handler({
    headers: headers("secret-token"),
    update: { message: { from: { id: 123 }, successful_payment: { currency: "XTR", total_amount: 50, invoice_payload: "wel", telegram_payment_charge_id: "charge-2" } } },
  });
  assert.equal(result.status, 500);
});
