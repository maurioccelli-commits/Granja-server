import assert from "node:assert/strict";
import { openDb, createGame, RULES, COOP } from "./server.js";

const oldWeather = RULES.weather;
const oldDoubleChance = RULES.doubleChance;
RULES.weather = false;
RULES.doubleChance = 0;
let now = 1_800_000_000_000;
const t = now;
const db = openDb(":memory:");
const game = createGame(db, () => now, () => 1);

try {
  game.estado(900, "Dueño de granja");
  game.estado(901, "Ayudante");
  game.coopCrear(900, "Dueño de granja", { nombre: "Huerta Unida" });
  game.coopUnirse(901, "Ayudante", { coop: 1 });
  game.sembrar(900, "Dueño de granja", { plot: 0, crop: 0 });

  const owner = db.prepare("SELECT plots,extra FROM players WHERE id=?").get(900);
  const plots = JSON.parse(owner.plots), extra = JSON.parse(owner.extra);
  plots[0].en = t;
  extra.wa[0] = t - 1;
  db.prepare("UPDATE players SET plots=?,extra=? WHERE id=?").run(JSON.stringify(plots), JSON.stringify(extra), 900);

  const helper = db.prepare("SELECT extra FROM players WHERE id=?").get(901);
  const helperExtra = JSON.parse(helper.extra);
  helperExtra.ag = 4;
  helperExtra.rm = 1;
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(helperExtra), 901);

  assert.throws(() => game.coopVisita(902, "Ajeno", { ownerId: 900 }), /cooperativa/);
  assert.throws(() => game.coopAyuda(902, "Ajeno", { ownerId: 900, action: "regar", plot: 0 }), /cooperativa/);

  let farm = game.coopVisita(901, "Ayudante", { ownerId: 900 });
  assert.equal(farm.plots[0].sick, true);
  assert.equal(farm.helpRemaining, COOP.helpDailyLimit);
  assert.equal("harv" in farm, false, "la visita no expone el saldo del propietario");

  game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "curar", plot: 0 });
  let helperAfter = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(901).extra);
  assert.equal(helperAfter.rm, 0, "la curación consume el remedio del ayudante");
  let ownerAfter = JSON.parse(db.prepare("SELECT plots FROM players WHERE id=?").get(900).plots);
  assert.equal(!!ownerAfter[0].en, false, "la curación modifica la planta del propietario");

  farm = game.coopVisita(901, "Ayudante", { ownerId: 900 });
  assert.equal(farm.plots[0].dry, true);
  game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 });
  let ownerExtra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(900).extra);
  assert.ok(ownerExtra.wa[0] > t, "el riego añade agua a la parcela del propietario");
  helperAfter = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(901).extra);
  assert.equal(helperAfter.ag, 3, "el riego consume el agua del ayudante");

  // Las curaciones y los riegos comparten el mismo cupo diario.
  for (let i = 0; i < 3; i++) {
    ownerExtra.wa[0] = t - 1;
    db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(ownerExtra), 900);
    game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 });
    ownerExtra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(900).extra);
  }
  farm = game.coopVisita(901, "Ayudante", { ownerId: 900 });
  assert.equal(farm.helpUsed, 5);
  assert.equal(farm.helpRemaining, 0);
  assert.throws(() => game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 }), /límite de ayudas de hoy/);

  game.coopSalir(901, "Ayudante");
  assert.throws(() => game.coopVisita(901, "Ayudante", { ownerId: 900 }), /cooperativa/);
  assert.throws(() => game.coopAyuda(901, "Ayudante", { ownerId: 900, action: "regar", plot: 0 }), /cooperativa/);
  console.log("Cooperative farm help integration tests: OK");
} finally {
  db.close();
  RULES.weather = oldWeather;
  RULES.doubleChance = oldDoubleChance;
}
