import assert from "node:assert/strict";
import { projectOrdersView } from "../src/game/orders-projection.js";
const player = { animals: [{ n: 2 }, { n: 0 }, { n: 1 }], extra: { po: { w: 42, ty: [0, 2], l: [
  { id: 0, it: [{ i: 0, q: 2 }], dn: true },
  { id: 1, it: [{ i: 2, q: 3 }], dn: false },
] } } };
const before = structuredClone(player);
const options = {
  week: 42, count: 100, endsIn: 1234, bonus: 1.2, animalTypes: [0, 2],
  payOrder: (o) => o.it.reduce((s, x) => s + x.q * 10, 0),
  sellValue: (it) => it.reduce((s, x) => s + x.q * 5, 0), animalMultiplier: 1.5,
};
const view = projectOrdersView(player, options);
assert.equal(view.done, 1);
assert.deepEqual(view.list, [{ id: 1, it: [{ i: 2, q: 3 }], pay: 30, sell: 23 }]);
assert.deepEqual(player, before, "La proyección no debe modificar el jugador");
const changed = projectOrdersView(player, { ...options, animalTypes: [0] });
assert.equal(changed.done, 1);
assert.deepEqual(changed.list, []);
const newWeek = projectOrdersView(player, { ...options, week: 43 });
assert.equal(newWeek.done, 0);
assert.deepEqual(newWeek.list, []);
assert.deepEqual(player, before);
console.log("ORDERS_PROJECTION_OK current-week, changed-animals, new-week, immutable-input");
