import assert from "node:assert/strict";
import { openDb, createGame, ANIMALS, NIVELES, REFERIDOS, costoNivel } from "./server.js";
import { MERCADO as __MERCADO } from "./server.js"; __MERCADO.activo = true;   // las pruebas usan el mercado habilitado

// Regresión de mecánicas presentes en main antes de incorporar módulos MGR.
let now = 1_800_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => now);

// Los niveles y nombres son mecánicas exclusivas de main y deben sobrevivir a la integración.
assert.equal(REFERIDOS.on, true, "los referidos deben estar activados");
assert.equal(NIVELES.length, 5);
assert.equal(ANIMALS[0].lv, true);
assert.equal(ANIMALS[1].lv, undefined);

game.estado(701, "Prueba niveles");
game.adminDar(701, { harv: 5000, nota: "fixture de regresión" });
game.comprarAnimal(701, "Prueba niveles", { animal: 0, qty: 1 });
let state = game.estado(701, "Prueba niveles");
assert.equal(state.animals[0].n, 1);
assert.equal(state.animals[0].an[0].lv, 0);
assert.equal(state.animals[0].an[0].nm, "");

const levelCost = costoNivel(ANIMALS[0], 1);
assert.equal(levelCost, 75);
game.nivelAnimal(701, "Prueba niveles", { animal: 0, k: 0 });
game.nombreAnimal(701, "Prueba niveles", { animal: 0, k: 0, nombre: "Luna" });
state = game.estado(701, "Prueba niveles");
assert.equal(state.animals[0].an[0].lv, 1);
assert.equal(state.animals[0].an[0].nm, "Luna");
assert.throws(
  () => game.nivelAnimal(701, "Prueba niveles", { animal: 1, k: 0 }),
  /no tiene niveles/,
  "los animales sin progresión no deben recibir niveles"
);
game.estado(702, "Nuevo jugador");
const referral = game.vincularReferido(702, "Nuevo jugador", { from: 701 });
assert.ok(referral.referidos.mio, "el enlace de referido debe quedar asociado");
assert.equal(db.prepare("SELECT inviter FROM referrals WHERE invitee=?").get(702).inviter, 701);

// La persistencia se comprueba en la misma instancia después de nuevas mutaciones.
game.adminDar(701, { harv: 10, nota: "mutación posterior" });
state = game.estado(701, "Prueba niveles");
assert.equal(state.animals[0].an[0].lv, 1);
assert.equal(state.animals[0].an[0].nm, "Luna");

db.close();
console.log("Main preservation: niveles, nombres y referidos activos: OK");
