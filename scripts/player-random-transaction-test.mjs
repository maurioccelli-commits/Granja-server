import assert from "node:assert/strict";
import { drawPlayerRandom } from "../src/game/player-random.js";

const seedA = "0123456789abcdef".repeat(4);
const seedB = "fedcba9876543210".repeat(4);
const initialA = { seed: seedA, counter: "0" };
const initialB = { seed: seedB, counter: "0" };

function simulateTransaction(committedState, work) {
  const local = { ...committedState };
  try {
    const result = work(local);
    return { committed: true, state: local, result };
  } catch (error) {
    return { committed: false, state: committedState, error };
  }
}

function take(local, domain) {
  const draw = drawPlayerRandom(local, domain);
  Object.assign(local, draw.nextState);
  return draw.value;
}

const failed = simulateTransaction(initialA, local => {
  const values = [take(local, "animal:sick-threshold"), take(local, "plot:double-harvest")];
  throw Object.assign(new Error("simulated rollback"), { values });
});
assert.equal(failed.committed, false);
assert.deepEqual(failed.state, initialA, "Rollback must leave the persisted seed and counter unchanged");

const retry = simulateTransaction(failed.state, local => [
  take(local, "animal:sick-threshold"),
  take(local, "plot:double-harvest"),
]);
assert.equal(retry.committed, true);
assert.deepEqual(retry.result, failed.error.values, "Retry after rollback must reproduce the exact same draws");
assert.equal(retry.state.counter, "2", "Both draws advance the counter inside the transaction");

// A confirmed transaction advances the counter exactly once.
const committed = simulateTransaction(retry.state, local => take(local, "animal:sick-threshold"));
assert.equal(committed.committed, true);
assert.equal(committed.state.counter, "3");
assert.notEqual(committed.result, retry.result[0], "A later draw must use the next counter");

// Player B's activity cannot influence player A's sequence.
const bDraw = drawPlayerRandom(initialB, "animal:sick-threshold");
const aNext = drawPlayerRandom({ seed: seedA, counter: "3" }, "animal:sick-threshold");
assert.equal(aNext.value, committed.result, "Interleaved player activity must not alter player A's result");
assert.notEqual(bDraw.value, retry.result[0], "Distinct player seeds should produce independent streams");

// Domain separation and input validation.
assert.notEqual(
  drawPlayerRandom(initialA, "animal:sick-threshold").value,
  drawPlayerRandom(initialA, "plot:double-harvest").value,
  "Different domains should not reuse the same draw"
);
assert.throws(() => drawPlayerRandom({ seed: "bad", counter: "0" }), /32 bytes/);
assert.throws(() => drawPlayerRandom({ seed: seedA, counter: "-1" }), /entero decimal/);
assert.throws(() => drawPlayerRandom({ seed: seedA, counter: (1n << 64n).toString() }), /agotó/);
assert.throws(() => drawPlayerRandom(initialA, ""), /dominio/);

console.log("PLAYER_RANDOM_TRANSACTIONAL_RETRY_OK");
console.log("Rollback/reintento idéntico, avance al confirmar, aislamiento entre jugadores y validaciones: OK");
