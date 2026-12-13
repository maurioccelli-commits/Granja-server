import test from "node:test";
import assert from "node:assert/strict";
import { createLegacyLifecycleHooks } from "../application/legacy-lifecycle.js";

const names = [
  "initializePlayer", "enforceAccountPolicy", "syncDisplayName",
  "farmerWork", "accrue", "rollDaily", "cleanFarmerWarnings",
  "refreshWeeklyOrders", "qualifyReferral", "markLastSeen",
];

function dependencies(order) {
  return Object.fromEntries(names.map(name => [name, async () => { order.push(name); }]));
}

test("legacy lifecycle refuses to run when any legacy step is missing", () => {
  assert.throws(() => createLegacyLifecycleHooks({}), /initializePlayer/);
  const incomplete = dependencies([]);
  delete incomplete.accrue;
  assert.throws(() => createLegacyLifecycleHooks(incomplete), /accrue/);
});

test("legacy lifecycle preserves the exact pre-action and post-action order", async () => {
  const order = [];
  const hooks = createLegacyLifecycleHooks(dependencies(order));
  const context = { playerId: "123", now: 1_800_000_000_000 };
  const state = { extra: {} };
  const payload = { plot: 0 };
  await hooks.beforeAction[0](context, state, payload);
  assert.deepEqual(order, names.slice(0, 7));
  await hooks.afterAction[0](context, state, payload, { ok: true });
  assert.deepEqual(order, names);
});

test("lifecycle hooks forward the same transaction context and state to every step", async () => {
  const calls = [];
  const deps = Object.fromEntries(names.map(name => [name, async (...args) => calls.push([name, ...args])]));
  const hooks = createLegacyLifecycleHooks(deps);
  const context = { client: {}, playerId: "9007199254740993", requestId: "req-1" };
  const state = { harv: 7 };
  const payload = { plot: 2 };
  const result = { gain: 120 };
  await hooks.beforeAction[0](context, state, payload);
  await hooks.afterAction[0](context, state, payload, result);
  assert.equal(calls.length, names.length);
  for (const [name, ctx, currentState, currentPayload, currentResult] of calls) {
    assert.equal(ctx, context, name);
    assert.equal(currentState, state, name);
    assert.equal(currentPayload, payload, name);
    if (["refreshWeeklyOrders", "qualifyReferral", "markLastSeen"].includes(name)) {
      assert.equal(currentResult, result, name);
    }
  }
});
