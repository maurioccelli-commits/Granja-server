import test from "node:test";
import assert from "node:assert/strict";
import { isTelegramStarsPayment, parseTelegramStarsPayload } from "../application/telegram-stars.js";

test("parses every legacy Stars invoice family without assigning prices", () => {
  const cases = [
    ["wel", "welcome", {}],
    ["semillas10", "legacy_seeds", {}],
    ["acel:4", "accelerator", { plot: 4 }],
    ["sem:3:25", "seed", { crop: 3, qty: 25 }],
    ["sem:3", "seed", { crop: 3, qty: null }],
    ["ani:2:4", "animal", { animal: 2, qty: 4 }],
    ["ani:2", "animal", { animal: 2, qty: 1 }],
    ["agq:12", "water_quantity", { qty: 12 }],
    ["rie:24:todas", "plot_watering", { hours: 24, plot: "todas" }],
    ["rie:12:3", "plot_watering", { hours: 12, plot: 3 }],
    ["agu:24", "water", { hours: 24 }],
    ["grj:7", "farmer", { days: 7 }],
    ["ria:12:1", "animal_watering", { hours: 12, animal: 1 }],
    ["rmd:10", "remedy", { qty: 10 }],
    ["adn:roble", "decoration", { decorationId: "roble" }],
  ];
  for (const [payload, type, params] of cases) {
    assert.deepEqual(parseTelegramStarsPayload(payload), { type, params }, payload);
  }
});

test("rejects unknown, oversized, negative, unsafe and malformed payloads", () => {
  for (const payload of [null, {}, "", "wel:extra", "sem:-1", "sem:1:99999999999999999", "adn:Mayus", "x".repeat(129)]) {
    assert.equal(parseTelegramStarsPayload(payload), null);
  }
});

test("accepts only structurally valid Telegram Stars payment confirmations", () => {
  const valid = { currency: "XTR", telegram_payment_charge_id: "charge-1", invoice_payload: "wel", total_amount: 50 };
  assert.equal(isTelegramStarsPayment(valid), true);
  for (const patch of [
    { currency: "USD" }, { telegram_payment_charge_id: "" }, { invoice_payload: null },
    { total_amount: 0 }, { total_amount: 1.5 }, { total_amount: Number.MAX_SAFE_INTEGER + 1 },
  ]) assert.equal(isTelegramStarsPayment({ ...valid, ...patch }), false);
});

test("parsed invoice descriptors are immutable", () => {
  const parsed = parseTelegramStarsPayload("sem:2:5");
  assert.equal(Object.isFrozen(parsed), true);
  assert.equal(Object.isFrozen(parsed.params), true);
});
