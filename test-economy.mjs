import assert from "node:assert/strict";
import { openDb, createGame, CROPS, RULES, CFG, starsSemillas } from "./server.js";
const HOUR = 60 * 60 * 1000;
const original = { weather: RULES.weather, doubleChance: RULES.doubleChance, cooldown: CFG.stakeCooldownH };
RULES.weather = false; RULES.doubleChance = 0; CFG.stakeCooldownH = 6;
  assert.equal(CFG.adHourlyLimit, 30); assert.equal(CFG.adDailyLimit, 120);
  assert.equal(CFG.monetagHourlyLimit, 30); assert.equal(CFG.monetagDailyLimit, 120);
try {
  assert.equal(CROPS.length, 25);
  assert.equal(CROPS[0].hours, 6); assert.equal(CROPS[24].hours, 78);
  assert.equal(CROPS[0].reward, 120); assert.equal(CROPS[24].reward, 3000);
  assert.ok(Math.abs(CROPS[0].rate - 0.0005) < 1e-12);
  assert.ok(Math.abs(CROPS[24].rate - 0.00098) < 1e-12);
  for (let i = 0; i < CROPS.length; i++) {
    const crop = CROPS[i], multiple = crop.reward / crop.price;
    assert.ok(multiple >= 1.29 && multiple <= 2.01, `${crop.name}: harvest multiple out of range`);
    assert.equal(starsSemillas(i, RULES.packSize), crop.starsPack, `${crop.name}: Stars pack mismatch`);
    if (i > 0) { assert.ok(crop.hours > CROPS[i - 1].hours); assert.ok(crop.rate > CROPS[i - 1].rate); }
  }
  let now = 1_900_000_000_000;
  const db = openDb(":memory:"); const game = createGame(db, () => now, () => 1);
  try {
    game.estado(801, "Economía");
    game.adminDar(801, { crop: 0, qty: 3, nota: "fixture de pruebas económicas" });
    game.stake(801, "Economía", { crop: 0, qty: 1 });
    now += 10 * HOUR;
    let state = game.estado(801);
    assert.ok(Math.abs(state.earned[0] - 0.005) < 1e-8, "1 carrot at 0.05%/h for 10h = 0.005");
    state = game.unstake(801, "Economía", { crop: 0, qty: 1 });
    assert.equal(state.stakes[0], 0);
    assert.ok(state.seedsF[0] >= 10, "principal returns to inventory");
    assert.ok(Math.abs(state.earned[0] - 0.005) < 1e-8, "unstaking preserves accrued earnings");
    state = game.cobrar(801, "Economía", { crop: 0 });
    assert.ok(state.seedsF[0] > 10, "fractional earnings are credited");
    assert.equal(state.earned[0], 0);
    game.stake(801, "Economía", { crop: 0, qty: 1 });
    now += 5 * HOUR;
    assert.throws(() => game.cobrar(801, "Economía", { crop: 0 }), /de nuevo|enfriamiento/i);
    now += HOUR;
    state = game.cobrar(801, "Economía", { crop: 0 });
    assert.ok(state.seedsF[0] > 10); assert.equal(state.earned[0], 0);
  } finally { db.close(); }
} finally { RULES.weather = original.weather; RULES.doubleChance = original.doubleChance; CFG.stakeCooldownH = original.cooldown; }
console.log("Economy tests: crop values, Stars packs, fractional staking, principal withdrawal and cooldown: OK");
