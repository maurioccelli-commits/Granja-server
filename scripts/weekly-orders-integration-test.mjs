import assert from "node:assert/strict";
import { updateWeeklyOrders } from "../src/game/weekly-orders.js";

const config = {
  maxItems: 3,
  minValue: 100,
  maxValue: 900,
  animalValues: [7.5, 60, 75, 375],
};
const seed = "0123456789abcdef".repeat(4);
let seedCalls = 0;
const createSeed = () => { seedCalls++; return seed; };
const update = (stored, animalTypes, week = 77, playerSeed = undefined) =>
  updateWeeklyOrders({
    stored, week, animalTypes, count: 4, seed: playerSeed,
    createSeed, generatorConfig: config,
  });

const first = update(null, [0, 2, 3]);
assert.equal(first.stateChanged, true);
assert.equal(first.state.generation, 1);
assert.equal(first.generated, 4);
assert.equal(seedCalls, 1);
assert(first.state.l.every((order) => order.eventKey && order.generation === 1));
const snapshot = structuredClone(first.state);

// Same week/composition is a no-op across a simulated restart or retry.
const retry = update(snapshot, [0, 2, 3], 77, seed);
assert.equal(retry.stateChanged, false);
assert.equal(retry.generated, 0);
assert.deepEqual(retry.state, snapshot);
assert.equal(seedCalls, 1);

// Mark two complete, then change animal composition: completed orders remain exact,
// pending orders are regenerated with a fresh event identity and same player seed.
const completedState = structuredClone(snapshot);
completedState.l[0].dn = true;
completedState.l[2].dn = true;
const changed = update(completedState, [1], 77, seed);
assert.equal(changed.state.generation, 2);
assert.equal(changed.generated, 2);
assert.deepEqual(changed.state.l.slice(0, 2), completedState.l.filter((o) => o.dn).map((o, id) => ({ ...o, id })));
assert.deepEqual(changed.state.l.slice(2).map((o) => o.id), [2, 3]);
assert(changed.state.l.slice(2).every((o) => o.generation === 2));
assert.notEqual(changed.state.l[2].eventKey, snapshot.l[2].eventKey);

// Repeating the composition-change transition from the same persisted input is identical.
const retryChange = update(completedState, [1], 77, seed);
assert.deepEqual(retryChange, changed);

// A new week starts a fresh generation and no old completed orders leak forward.
const nextWeek = update(changed.state, [1], 78, seed);
assert.equal(nextWeek.state.generation, 1);
assert.equal(nextWeek.state.l.length, 4);
assert(nextWeek.state.l.every((o) => o.eventKey.includes("week:78")));

// Empty animal composition preserves completed orders but creates no pending orders.
const noAnimals = update(completedState, [], 77, seed);
assert.equal(noAnimals.state.generation, 2);
assert.deepEqual(noAnimals.state.l, completedState.l.filter((o) => o.dn).map((o, id) => ({ ...o, id })));
assert.equal(noAnimals.generated, 0);

// The seed is created only when deterministic orders actually need generation.
const emptyWeek = update(null, [], 99);
assert.equal(emptyWeek.stateChanged, true);
assert.equal(emptyWeek.generated, 0);
assert.equal(seedCalls, 1);

// Different players use independent seeds for the same weekly event identity.
const other = update(null, [0, 2, 3], 77, "fedcba9876543210".repeat(4));
assert.notDeepEqual(other.state.l, snapshot.l);

console.log("WEEKLY_ORDERS_INTEGRATION_OK deterministic generation, restart, completed preservation and week reset");
