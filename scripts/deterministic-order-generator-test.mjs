import assert from "node:assert/strict";
import { generateDeterministicOrder } from "../src/game/deterministic-order-generator.js";
import { orderRandomEventKey } from "../src/game/order-generation-state.js";

const seed = "0123456789abcdef".repeat(4);
const animals = [0, 2, 3];
const config = { animalTypes: animals, maxItems: 3, minValue: 100, maxValue: 900, animalValues: [7.5, 60, 75, 375] };
const key = orderRandomEventKey({ week: 77, generation: 2, slot: 5 });
const make = (eventKey) => generateDeterministicOrder({ seed, eventKey, ...config });

const first = make(key);
assert.deepEqual(first, make(key), "Retry and restart must reproduce the same order");
assert.equal(first.dn, false);
assert(first.it.length >= 1 && first.it.length <= 3);
assert.equal(new Set(first.it.map((x) => x.i)).size, first.it.length);
for (const item of first.it) {
  assert(animals.includes(item.i));
  assert(Number.isSafeInteger(item.q) && item.q >= 1);
}

// A different event's draws do not shift the target order.
make(orderRandomEventKey({ week: 77, generation: 2, slot: 6 }));
assert.deepEqual(first, make(key));

// Reusing the visible slot in a new generation gives a separate order stream.
const nextGeneration = make(orderRandomEventKey({ week: 77, generation: 3, slot: 5 }));
assert.notDeepEqual(first, nextGeneration);

// The same event key but a different player seed is isolated.
const otherPlayer = generateDeterministicOrder({
  seed: "fedcba9876543210".repeat(4), eventKey: key, ...config,
});
assert.notDeepEqual(first, otherPlayer);

assert.throws(() => generateDeterministicOrder({ seed, eventKey: key, ...config, animalTypes: [] }), /tipos de animales/);
assert.throws(() => generateDeterministicOrder({ seed, eventKey: key, ...config, animalValues: [] }), /valor económico/);

console.log("DETERMINISTIC_ORDER_GENERATOR_OK retry, event isolation, generation and player separation");
