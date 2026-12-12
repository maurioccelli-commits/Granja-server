import assert from "node:assert/strict";
import { createGame, openDb, RULES } from "../server.js";

const HOUR = 3600000;
const now = 1_800_000_000_000;
const db = openDb(":memory:");
const playerId = 990000321;
const makeAnimal = () => ({
  n: 1, fu: now + 48 * HOUR, pt: now, st: 0, wa: now + 48 * HOUR,
  an: [{ g: now, sk: 10_000 * HOUR }],
});

try {
  let game = createGame(db, () => now, () => 0.5);
  game.estado(playerId, "Pedidos runtime");
  let row = db.prepare("SELECT animals,extra FROM players WHERE id=?").get(playerId);
  let animals = JSON.parse(row.animals);
  animals[0] = makeAnimal();
  db.prepare("UPDATE players SET animals=? WHERE id=?").run(JSON.stringify(animals), playerId);

  const firstView = game.estado(playerId, "Pedidos runtime");
  row = db.prepare("SELECT extra FROM players WHERE id=?").get(playerId);
  let extra = JSON.parse(row.extra);
  const firstOrders = extra.po.l;
  assert.equal(extra.po.generation, 1);
  assert.equal(firstOrders.length, RULES.orders.count);
  assert.match(extra.orderRandomSeed, /^[0-9a-f]{64}$/i);
  assert(firstOrders.every((o) => o.generation === 1 && typeof o.eventKey === "string"));
  assert.equal(new Set(firstOrders.map((o) => o.eventKey)).size, firstOrders.length);

  // Same player, same week and same composition: no order or seed changes.
  const snapshot = structuredClone(extra);
  game.estado(playerId, "Pedidos runtime");
  extra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra);
  assert.deepEqual(extra.po, snapshot.po);
  assert.equal(extra.orderRandomSeed, snapshot.orderRandomSeed);

  // A new game instance simulates a process restart. Orders must remain identical.
  game = createGame(db, () => now, () => 0.5);
  game.estado(playerId, "Pedidos runtime");
  extra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra);
  assert.deepEqual(extra.po, snapshot.po);

  // Completed orders survive an animal-composition change, pending ones are regenerated.
  const legacyOrderSnapshot = structuredClone(extra.po.l);
  extra.po.l[0].dn = true;
  extra.po.l[2].dn = true;
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify(extra), playerId);
  row = db.prepare("SELECT animals FROM players WHERE id=?").get(playerId);
  animals = JSON.parse(row.animals);
  animals[0] = { n: 0, fu: 0, pt: now, st: 0, wa: 0, an: [] };
  animals[1] = makeAnimal();
  db.prepare("UPDATE players SET animals=? WHERE id=?").run(JSON.stringify(animals), playerId);

  game.estado(playerId, "Pedidos runtime");
  extra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra);
  assert.equal(extra.po.generation, 2);
  assert.deepEqual(extra.po.l.slice(0, 2), [
    { ...legacyOrderSnapshot[0], dn: true, id: 0 },
    { ...legacyOrderSnapshot[2], dn: true, id: 1 },
  ]);
  assert.equal(extra.po.l.length, RULES.orders.count);
  assert(extra.po.l.slice(2).every((o) => o.generation === 2 && typeof o.eventKey === "string"));
  assert.equal(new Set(extra.po.l.map((o) => o.eventKey)).size, extra.po.l.length);
  assert.notEqual(extra.po.l[2].eventKey, legacyOrderSnapshot[2].eventKey);

  // Legacy records without a generation or player seed remain byte-for-byte unchanged
  // while their stored animal composition is unchanged.
  const legacyPlayerId = playerId + 1;
  game.estado(legacyPlayerId, "Pedidos legacy");
  let legacyRow = db.prepare("SELECT animals,extra FROM players WHERE id=?").get(legacyPlayerId);
  let legacyAnimals = JSON.parse(legacyRow.animals);
  legacyAnimals[0] = makeAnimal();
  const legacyOrders = legacyOrderSnapshot.map((order) => {
    const copy = { ...order };
    delete copy.generation;
    delete copy.eventKey;
    return copy;
  });
  legacyOrders[0].dn = true;
  const legacyExtra = JSON.parse(legacyRow.extra);
  legacyExtra.po = { w: snapshot.po.w, ty: [0], l: legacyOrders };
  delete legacyExtra.orderRandomSeed;
  db.prepare("UPDATE players SET animals=?,extra=? WHERE id=?")
    .run(JSON.stringify(legacyAnimals), JSON.stringify(legacyExtra), legacyPlayerId);
  game.estado(legacyPlayerId, "Pedidos legacy");
  let afterLegacyRead = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(legacyPlayerId).extra);
  assert.deepEqual(afterLegacyRead.po, legacyExtra.po, "Los pedidos antiguos no deben regenerarse si su composición no cambió");
  assert.equal(afterLegacyRead.orderRandomSeed, undefined, "No se crea una semilla innecesaria para pedidos antiguos intactos");

  // The first legitimate composition change upgrades that legacy set into generation 1.
  legacyRow = db.prepare("SELECT animals,extra FROM players WHERE id=?").get(legacyPlayerId);
  legacyAnimals = JSON.parse(legacyRow.animals);
  legacyAnimals[0] = { n: 0, fu: 0, pt: now, st: 0, wa: 0, an: [] };
  legacyAnimals[1] = makeAnimal();
  db.prepare("UPDATE players SET animals=? WHERE id=?").run(JSON.stringify(legacyAnimals), legacyPlayerId);
  game.estado(legacyPlayerId, "Pedidos legacy");
  afterLegacyRead = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(legacyPlayerId).extra);
  assert.equal(afterLegacyRead.po.generation, 1);
  assert.match(afterLegacyRead.orderRandomSeed, /^[0-9a-f]{64}$/i);
  assert.deepEqual(afterLegacyRead.po.l[0], { ...legacyOrders[0], id: 0 });
  assert(afterLegacyRead.po.l.slice(1).every((order) => order.generation === 1 && order.eventKey));

  // Repeating after the generation has been persisted does not reroll the pending orders.
  const changedSnapshot = structuredClone(extra.po);
  game.estado(playerId, "Pedidos runtime");
  extra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=?").get(playerId).extra);
  assert.deepEqual(extra.po, changedSnapshot);

  console.log("WEEKLY_ORDERS_RUNTIME_OK persisted seed, restart, completed preservation, composition change and retry");
} finally {
  db.close();
}
