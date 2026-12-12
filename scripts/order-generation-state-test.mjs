import assert from "node:assert/strict";
import { orderRandomEventKey, resolveOrderGeneration } from "../src/game/order-generation-state.js";

const initial = resolveOrderGeneration(null, { week: 42, animalTypes: [], count: 4 });
assert.equal(initial.changed, false, "An empty animal set needs no orders or generation");
assert.deepEqual(initial.pending, []);

const first = resolveOrderGeneration(initial.state, { week: 42, animalTypes: [0, 2], count: 4 });
assert.equal(first.changed, true);
assert.equal(first.state.generation, 1);
assert.deepEqual(first.pending.map((x) => x.id), [0, 1, 2, 3]);
assert.equal(new Set(first.pending.map((x) => x.eventKey)).size, 4);

// A read/retry/restart with the same week and composition must not advance generation.
const unchanged = resolveOrderGeneration(first.state, { week: 42, animalTypes: [0, 2], count: 4 });
assert.equal(unchanged.changed, false);
assert.equal(unchanged.state, first.state);
assert.deepEqual(unchanged.pending, []);

// Completing two orders then changing animal composition preserves the completed orders.
const withCompleted = {
  ...first.state,
  l: [
    { id: 0, it: [{ i: 0, q: 2 }], dn: true, marker: "done-a", eventKey: "original-a" },
    { id: 1, it: [{ i: 2, q: 3 }], dn: false, marker: "pending-old" },
    { id: 2, it: [{ i: 0, q: 1 }], dn: true, marker: "done-b", eventKey: "original-b" },
    { id: 3, it: [{ i: 2, q: 1 }], dn: false, marker: "pending-old-2" },
  ],
};
const changed = resolveOrderGeneration(withCompleted, { week: 42, animalTypes: [1], count: 4 });
assert.equal(changed.state.generation, 2);
assert.deepEqual(changed.state.l.map((x) => x.marker), ["done-a", "done-b"]);
assert.deepEqual(changed.state.l.map((x) => x.id), [0, 1]);
assert.deepEqual(changed.pending.map((x) => x.id), [2, 3]);
assert(changed.pending.every((x) => x.generation === 2));
assert.notEqual(changed.pending[0].eventKey, first.pending[2].eventKey,
  "Reusing the same visible slot after a composition change must create a new event identity");

// Going through no animals and later acquiring animals also advances the revision.
const emptyAgain = resolveOrderGeneration(changed.state, { week: 42, animalTypes: [], count: 4 });
assert.equal(emptyAgain.state.generation, 3);
assert.deepEqual(emptyAgain.pending, []);
const animalsReturn = resolveOrderGeneration(emptyAgain.state, { week: 42, animalTypes: [1], count: 4 });
assert.equal(animalsReturn.state.generation, 4);
assert(animalsReturn.pending.every((x) => x.generation === 4));

// A new week resets the generation namespace and does not carry completed orders over.
const nextWeek = resolveOrderGeneration(changed.state, { week: 43, animalTypes: [1], count: 4 });
assert.equal(nextWeek.state.generation, 1);
assert.equal(nextWeek.state.l.length, 0);
assert.equal(nextWeek.pending[0].eventKey, orderRandomEventKey({ week: 43, generation: 1, slot: 0 }));

// Legacy same-week data remains untouched on reads; first real composition change starts a revision.
const legacy = { w: 42, ty: [0], l: [{ id: 0, dn: false, it: [] }] };
const legacyRead = resolveOrderGeneration(legacy, { week: 42, animalTypes: [0], count: 4 });
assert.equal(legacyRead.changed, false);
assert.equal(legacyRead.state, legacy);
const legacyChange = resolveOrderGeneration(legacy, { week: 42, animalTypes: [2], count: 4 });
assert.equal(legacyChange.state.generation, 1);
assert.equal(legacyChange.pending[0].generation, 1);

// Inputs and event keys are validated.
assert.throws(() => resolveOrderGeneration(null, { week: 1, animalTypes: [0, 0], count: 4 }), /repetidos/);
assert.throws(() => resolveOrderGeneration(null, { week: 1, animalTypes: [-1], count: 4 }), /índices/);
assert.throws(() => resolveOrderGeneration(null, { week: 1, animalTypes: [], count: -1 }), /cantidad/);
assert.throws(() => orderRandomEventKey({ week: 1, generation: 0, slot: 0 }), /Generación/);

console.log("ORDER_GENERATION_STATE_OK stable revision, completed-order preservation, week reset and validation");
