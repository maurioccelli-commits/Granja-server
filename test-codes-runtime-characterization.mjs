import assert from "node:assert/strict";
import { openDb, createGame, RULES, CROPS } from "./server.js";

const HOUR = 60 * 60 * 1000;
let now = 1_900_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => now, () => 0.4);

try {
  const first = 880001, second = 880002, third = 880003, fourth = 880004;
  for (const [id, name] of [[first, "Canje 1"], [second, "Canje 2"], [third, "Canje 3"], [fourth, "Canje 4"]]) {
    game.estado(id, name);
  }

  // Baseline for all five supported reward dimensions in one real SQLite action.
  const before = db.prepare("SELECT harv,seeds,plots,extra FROM players WHERE id=?").get(first);
  const beforeSeeds = JSON.parse(before.seeds);
  const beforePlots = JSON.parse(before.plots);
  const beforeExtra = JSON.parse(before.extra);
  const code = game.adminCodigoCrear({
    code: "FULLREWARD1", harv: 75, crop: 0, qty: 3,
    aguas: 2, remedios: 4, parcelas: 2, maxUses: 2, durationH: 24,
  });
  const redeemed = game.canjear(first, "Canje 1", { code });
  assert.equal(redeemed.premio, "75 🌾 · 3 × " + CROPS[0].name + " · 2 💧 · 4 💊 · 2 parcelas");
  const after = db.prepare("SELECT harv,seeds,plots,extra FROM players WHERE id=?").get(first);
  const afterSeeds = JSON.parse(after.seeds);
  const afterPlots = JSON.parse(after.plots);
  const afterExtra = JSON.parse(after.extra);
  assert.equal(after.harv, before.harv + 75);
  assert.equal(afterSeeds[0], beforeSeeds[0] + 3);
  assert.equal(afterPlots.length, beforePlots.length + 2);
  assert.equal(afterExtra.ag, (beforeExtra.ag || 0) + 2);
  assert.equal(afterExtra.rm, (beforeExtra.rm || 0) + 4);
  assert.ok(afterExtra.wa[beforePlots.length] > now, "new parcel receives its configured initial watering");
  assert.ok(afterExtra.wa[beforePlots.length + 1] > now, "each new parcel receives initial watering");
  assert.equal(db.prepare("SELECT seed_eligible FROM codes WHERE code=?").get(code).seed_eligible, 0,
    "manually created code rewards remain excluded from MGR conversion");

  // A player can redeem a code once; the failed attempt must not mutate inventory or consume a global use.
  const snapshot = db.prepare("SELECT harv,seeds,plots,extra FROM players WHERE id=?").get(first);
  assert.throws(() => game.canjear(first, "Canje 1", { code }), /Ya canjeaste|agotó/i);
  assert.deepEqual(db.prepare("SELECT harv,seeds,plots,extra FROM players WHERE id=?").get(first), snapshot);
  assert.equal(db.prepare("SELECT used FROM codes WHERE code=?").get(code).used, 1);

  // The second distinct player may consume the final global use; a third cannot.
  game.canjear(second, "Canje 2", { code });
  assert.equal(db.prepare("SELECT used FROM codes WHERE code=?").get(code).used, 2);
  const thirdBefore = db.prepare("SELECT harv,seeds,plots,extra FROM players WHERE id=?").get(third);
  assert.throws(() => game.canjear(third, "Canje 3", { code }), /agotó/i);
  assert.deepEqual(db.prepare("SELECT harv,seeds,plots,extra FROM players WHERE id=?").get(third), thirdBefore);

  // Scheduled activation and expiry boundaries.
  const scheduled = game.adminCodigoCrear({
    code: "SCHEDULED1", harv: 1, maxUses: 1, startAt: now + HOUR, durationH: 1,
  });
  assert.throws(() => game.canjear(third, "Canje 3", { code: scheduled }), /todavía no está activo/i);
  now += HOUR;
  const scheduledBefore = game.estado(third).harv;
  assert.equal(game.canjear(third, "Canje 3", { code: scheduled }).harv, scheduledBefore + 1);
  now += HOUR;
  const expired = game.adminCodigoCrear({
    code: "EXPIRETEST1", harv: 1, maxUses: 1, durationH: 1,
  });
  now += HOUR;
  assert.throws(() => game.canjear(second, "Canje 2", { code: expired }), /venció/i);

  // Five consecutive invalid domain attempts persist an alert; the next is throttled.
  for (let i = 0; i < 5; i++) {
    assert.throws(() => game.canjear(third, "Canje 3", { code: "NOEXISTE" + i }), /Código inválido/i);
  }
  const failureAlert = db.prepare("SELECT COUNT(*) AS n FROM alerts WHERE player_id=? AND kind='códigos'").get(third).n;
  assert.equal(failureAlert, 1);
  assert.throws(() => game.canjear(third, "Canje 3", { code: "ANOTHERBAD" }), /Demasiados intentos fallidos/i);

  // A successful redemption clears the failure counter; a subsequent bad code counts again.
  const reset = game.adminCodigoCrear({ code: "RESETFAIL1", harv: 1, maxUses: 1 });
  assert.throws(() => game.canjear(fourth, "Canje 4", { code: "BADBEFORERESET" }), /Código inválido/i);
  game.canjear(fourth, "Canje 4", { code: reset });
  assert.throws(() => game.canjear(fourth, "Canje 4", { code: "BADAFTEROK" }), /Código inválido/i);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM redemptions WHERE player_id=? AND code=?").get(fourth, reset).n, 1);

  console.log("SQLite promo-code characterization: all reward types, seed eligibility, plot watering, one-use/global cap, schedule/expiry, rollback, throttling and alert behavior: OK");
} finally {
  db.close();
}
