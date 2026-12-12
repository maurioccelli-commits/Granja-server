import assert from "node:assert/strict";
import { drawEventRandom } from "../src/game/player-event-random.js";

const seedA = "0123456789abcdef".repeat(4);
const seedB = "fedcba9876543210".repeat(4);
const draw = (seed, domain, eventKey, index = 0) =>
  drawEventRandom({ seed, domain, eventKey, index });

// Retries/restarts reproduce the same result without mutable counters.
const first = draw(seedA, "orders", "week:42:slot:3:generation:1", 0);
assert.equal(first, draw(seedA, "orders", "week:42:slot:3:generation:1", 0));

// An extra draw in another event/domain cannot shift this event's result.
draw(seedA, "animals", "animal:abc:health-cycle:7", 0);
draw(seedA, "orders", "week:42:slot:4:generation:1", 0);
assert.equal(first, draw(seedA, "orders", "week:42:slot:3:generation:1", 0));

// Domain, event, index and player seed are all separated.
assert.notEqual(first, draw(seedA, "animals", "week:42:slot:3:generation:1", 0));
assert.notEqual(first, draw(seedA, "orders", "week:42:slot:4:generation:1", 0));
assert.notEqual(first, draw(seedA, "orders", "week:42:slot:3:generation:1", 1));
assert.notEqual(first, draw(seedB, "orders", "week:42:slot:3:generation:1", 0));

// Input validation prevents ambiguous/malformed event identities.
assert.throws(() => draw("bad", "orders", "event"), /32 bytes/);
assert.throws(() => draw(seedA, "", "event"), /dominio/);
assert.throws(() => draw(seedA, "orders", ""), /clave del evento/);
assert.throws(() => draw(seedA, "orders", "event", -1), /índice/);
assert.throws(() => draw(seedA, "orders", "event", "1.5"), /índice/);
assert.throws(() => draw(seedA, "orders", "event", (1n << 64n).toString()), /64 bits/);

console.log("PLAYER_EVENT_RANDOM_OK stable retry, event isolation, domain separation and validation");
