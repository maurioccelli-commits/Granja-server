import assert from "node:assert/strict";
import { projectPublicEvents } from "../src/game/events-projection.js";
const H = 3600000, at = 100 * H;
const rows = [
  { id: 1, type: "crecimiento", title: "Programado ya iniciado", descr: "A", params: '{"mult":2}', status: "scheduled", starts: 99*H, rem: 2*H, dur: 2*H, created: 1 },
  { id: 2, type: "cosecha_x", title: "Activo", descr: "B", params: "{}", status: "active", ends: 101*H, dur: 3*H, created: 2 },
  { id: 3, type: "dobles", title: "Vencido", descr: "C", params: "{}", status: "active", ends: 99*H, dur: H, created: 3 },
  { id: 4, type: "agua_desc", title: "Pausado", descr: "D", params: '{"pct":20}', status: "paused", ends: 0, rem: 4*H, dur: 5*H, created: 4 },
  { id: 5, type: "videos_x", title: "Futuro", descr: "E", params: "{}", status: "scheduled", starts: 102*H, rem: H, dur: H, created: 5 },
];
const before = structuredClone(rows);
const out = projectPublicEvents(rows, at, (type, params) => type + ":" + JSON.stringify(params));
assert.deepEqual(out.map(x => x.id), [4, 2, 1]);
assert.equal(out.find(x => x.id === 1).status, "active");
assert.equal(out.find(x => x.id === 1).endsIn, H);
assert.equal(out.find(x => x.id === 2).endsIn, H);
assert.equal(out.find(x => x.id === 4).remaining, 4*H);
assert.equal(out.find(x => x.id === 1).fx, 'crecimiento:{"mult":2}');
assert.deepEqual(rows, before, "La proyección no debe modificar las filas recibidas");
console.log("EVENTS_PROJECTION_OK scheduled-start, active, expired, paused, future, immutable-input");
