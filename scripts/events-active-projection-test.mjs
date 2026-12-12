import assert from "node:assert/strict";
import { projectActiveEventRows } from "../src/game/events-active-projection.js";
const H = 3600000, at = 100 * H;
const rows = [
  { id: 1, status: "scheduled", starts: 99*H, rem: 2*H },
  { id: 2, status: "active", ends: 101*H },
  { id: 3, status: "active", ends: 99*H },
  { id: 4, status: "scheduled", starts: 102*H, rem: H },
  { id: 5, status: "paused", ends: 0 },
];
const before = structuredClone(rows);
const out = projectActiveEventRows(rows, at);
assert.deepEqual(out.map(x => x.id), [1, 2]);
assert.equal(out[0].ends, 101*H);
assert.equal(out[0].status, "active");
assert.deepEqual(rows, before);
console.log("EVENTS_ACTIVE_PROJECTION_OK");
