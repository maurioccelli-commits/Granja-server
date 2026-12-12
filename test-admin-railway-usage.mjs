import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CFG } from "./server.js";
import { summarizeSeries, usageLevel, buildServiceReport, createRailwayUsage, RAILWAY_TARGET, RAILWAY_COST_NOTICE } from "./railway-usage.js";
assert.equal(CFG.mgrWithdrawalsEnabled, false, "Los retiros MGR deben permanecer deshabilitados por defecto");
assert.equal(CFG.tonNetwork, "testnet", "El servicio de prueba debe conservar la red Testnet");

// null nunca es cero
assert.deepEqual(summarizeSeries([]), { current: null, avg: null, max: null, points: 0, lastTs: null });
assert.equal(summarizeSeries([{ ts: 1, value: null }]).current, null);
const s = summarizeSeries([{ ts: 1, value: 1 }, { ts: 2, value: 3 }, { ts: 3, value: null }]);
assert.equal(s.current, 3); assert.equal(s.avg, 2); assert.equal(s.max, 3);
assert.equal(usageLevel(null, 1), null); assert.equal(usageLevel(0.85, 1), "warn"); assert.equal(usageLevel(0.95, 1), "critical"); assert.equal(usageLevel(0.1, 1), "ok");

// solo los dos servicios de Mini Granja
assert.deepEqual(RAILWAY_TARGET.services.map((x) => x.serviceId), ["e8a01b91-d564-4424-b7ff-a4d88cc3a63e", "33b63833-d7c0-446e-a4fa-23c4eb8e3182"]);

// reporte: disco de volumen solo si es fiable; sin datos => null
const svc = RAILWAY_TARGET.services[0], id = svc.serviceId;
const ser = (m, v, tags = { serviceId: id }) => ({ measurement: m, tags, values: [{ ts: 10, value: v }] });
let r = buildServiceReport(svc, [ser("CPU_USAGE", 1.9), ser("CPU_LIMIT", 2), ser("MEMORY_USAGE_GB", 0.1), ser("MEMORY_LIMIT_GB", 1), ser("DISK_USAGE_GB", 0.06, { serviceId: id, volumeId: "v" })], { id: "v", sizeMB: 500 });
assert.equal(r.volume.used, 0.06); assert.equal(r.volume.capacity, null); assert.equal(r.volume.usedReliable, true); assert.equal(r.alerts.length, 1); assert.equal(r.alerts[0].level, "critical");
r = buildServiceReport(svc, [ser("DISK_USAGE_GB", 0.06)], { id: "v", sizeMB: 500 });
assert.equal(r.volume.used, null); assert.equal(r.network.rx.current, null); assert.equal(r.cpu.limit, null);
r = buildServiceReport(svc, [ser("DISK_USAGE_GB", 9, { serviceId: id, volumeId: "v" })], { id: "v", sizeMB: 500 });
assert.equal(r.volume.used, 9); assert.equal(r.volume.capacity, null);

// sin token: no informado, sin llamadas de red
let calls = 0;
let get = createRailwayUsage({ env: {}, fetchImpl: async () => { calls++; } });
let d = await get("1h");
assert.equal(d.available, false); assert.equal(calls, 0); assert.equal(d.cost.notice, RAILWAY_COST_NOTICE); assert.equal(d.cost.estimate, null);
assert.equal(d.services[0].cpu.current, null);

// con token: solo consultas (query), token en header, caché y período inválido => 1h
const reqs = []; let t = 1e12;
const fetchImpl = async (u, o) => { reqs.push(o); const q = JSON.parse(o.body); assert.doesNotMatch(q.query, /mutation/);
  return { ok: true, json: async () => ({ data: q.query.includes("volumes") ? { project: { volumes: { edges: [{ node: { id: "v", volumeInstances: { edges: [{ node: { serviceId: id, environmentId: RAILWAY_TARGET.environmentId, sizeMB: 500 } }] } } }] } } } : { metrics: [] } }) }; };
get = createRailwayUsage({ env: { RAILWAY_API_TOKEN: "SECRETO" }, fetchImpl, now: () => t });
d = await get("zzz"); assert.equal(d.period, "1h"); assert.equal(d.available, true); assert.equal(d.services[0].volume.capacity, null, "La capacidad del volumen no debe inferirse de una consulta no fiable"); assert.equal(d.services[0].volume.used, null);
assert.ok(!JSON.stringify(d).includes("SECRETO"));
const n1 = reqs.length; d = await get("1h"); assert.equal(d.cached, true); assert.equal(reqs.length, n1);
t += 20e3; await get("1h", { force: true }); assert.ok(reqs.length > n1);

// fallo de API: no disponible, sin cero ni token
const bad = createRailwayUsage({ env: { RAILWAY_API_TOKEN: "SECRETO" }, fetchImpl: async () => ({ ok: false, status: 401 }) });
d = await bad("1h"); assert.equal(d.available, false); assert.equal(d.services[0].memory.current, null); assert.ok(!JSON.stringify(d).includes("SECRETO"));

// endpoint autenticado y UI
const srv = readFileSync("server.js", "utf8");
const i = srv.indexOf('url.pathname === "/admin/railway-consumo"'), j = srv.indexOf('if (url.pathname.startsWith("/admin/"))');
assert.ok(j > 0 && i > j, "el endpoint debe estar detrás de la autenticación admin");
const html = readFileSync("public/admin.html", "utf8");
assert.ok(html.includes("Consumo de Railway") && html.includes("No informado"));
console.log("Admin Railway usage: OK");
