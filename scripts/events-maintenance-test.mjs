import assert from "node:assert/strict";
import { startEventMaintenance } from "../src/game/events-maintenance.js";
let calls = 0, callback, interval, cleared;
const game = { sincronizarEventos() { calls++; } };
const timers = {
  setInterval(fn, ms) { callback = fn; interval = ms; return { unref() { this.unrefCalled = true; } }; },
  clearInterval(handle) { cleared = handle; },
};
const stop = startEventMaintenance(game, 15000, timers);
assert.equal(calls, 1, "Debe hacer una sincronización inicial");
assert.equal(interval, 15000);
callback();
assert.equal(calls, 2, "Debe repetir la sincronización en cada ciclo");
stop();
assert.ok(cleared);
console.log("EVENTS_MAINTENANCE_OK initial, periodic, stop");
