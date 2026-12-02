import test from "node:test";
import assert from "node:assert/strict";
import { openDb, createGame, RULES, CFG } from "./server.js";

const fresh = () => {
  const db = openDb(":memory:");
  let clock = 1_800_000_000_000;
  const game = createGame(db, () => clock, () => 0.99);
  return { db, game, advance: (ms) => { clock += ms; } };
};

test("un pack de bienvenida no debe confirmar una segunda factura si ya fue reclamado", () => {
  const { db, game } = fresh();
  const stars = game.estado(701).welcome.stars;
  assert.equal(game.acreditarBienvenida(701, "welcome-1", stars), true);
  assert.equal(game.acreditarBienvenida(701, "welcome-2", stars), false,
    "la segunda factura no debe informarse como premio entregado");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 1,
    "solo la primera factura puede quedar contabilizada");
});

test("un riego pagado sin parcelas regables no debe aceptarse como beneficio entregado", () => {
  const { game } = fresh();
  game.estado(702);
  const ok = game.acreditarRiego(702, "water-empty", RULES.water[12].stars, 12, "todas");
  assert.equal(ok, false, "no debe confirmarse el cobro si no se regó ninguna parcela");
});

test("una aceleración pagada sobre una parcela vacía no debe registrar un pago sin efecto", () => {
  const { db, game } = fresh();
  game.estado(703);
  const before = db.prepare("SELECT COUNT(*) n FROM payments").get().n;
  const applied = game.acelerar(703, 0, "accel-empty", CFG.accelStars);
  const after = db.prepare("SELECT COUNT(*) n FROM payments").get().n;
  assert.equal(applied, false, "la parcela vacía no puede acelerarse");
  assert.equal(after, before, "no debe quedar registrada una factura cobrada sin beneficio");
});

test("una factura Stars repetida no debe duplicar la acreditación", () => {
  const { game } = fresh();
  const before = game.estado(704).seeds[0];
  assert.equal(game.acreditarPago(704, "seed-once", 50), true);
  assert.equal(game.acreditarPago(704, "seed-once", 50), false);
  assert.equal(game.estado(704).seeds[0], before + RULES.packSize);
});

test("una aceleración válida se acredita una sola vez y valida el precio", () => {
  const { db, game } = fresh();
  game.estado(705);
  game.sembrar(705, "tester", { plot: 0, crop: 0 });
  assert.equal(game.acelerar(705, 0, "accel-valid", CFG.accelStars), true);
  assert.equal(game.acelerar(705, 0, "accel-valid", CFG.accelStars), false);
  assert.equal(game.acelerar(705, 0, "accel-wrong-price", CFG.accelStars + 1), false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM payments").get().n, 1);
});
