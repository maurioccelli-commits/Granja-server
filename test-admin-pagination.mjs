import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
process.env.DEV_MODE = "1";
process.env.MGR_ADMIN_SECRET = "test-admin-pagination-secret";
const S = await import("./server.js");
const { openDb, createServer, createGame, MGR, CFG, adminPageOpts } = S;
assert.equal(MGR.activo, false);
assert.equal(CFG.mgrTransactionsEnabled, false);

// Parser: legacy => null; límite máximo 25; page/offset.
assert.equal(adminPageOpts(new URLSearchParams("")), null);
assert.deepEqual(adminPageOpts(new URLSearchParams("limit=100")), { limit: 25, offset: 0 });
assert.deepEqual(adminPageOpts(new URLSearchParams("page=3&limit=10")), { limit: 10, offset: 20 });
assert.deepEqual(adminPageOpts(new URLSearchParams("offset=50&limit=25")), { limit: 25, offset: 50 });
assert.deepEqual(adminPageOpts(new URLSearchParams("page=-4&limit=abc")), { limit: 25, offset: 0 });

const db = openDb(":memory:");
const game = createGame(db, () => 1_800_000_000_000, () => 1);
const server = createServer(db, game);
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = "http://127.0.0.1:" + server.address().port;
const H = { "x-mgr-admin-secret": process.env.MGR_ADMIN_SECRET };
const get = async (p, headers = H) => { const r = await fetch(base + p, { headers }); return { status: r.status, data: await r.json() }; };
const T = 1_800_000_000_000;

// Datos sintéticos (> 50 por lista)
const NP = 63;
for (let i = 1; i <= NP; i++) game.estado(880000 + i, "Jugador " + i);
for (let i = 1; i <= 130; i++) db.prepare("INSERT INTO alerts(ts,player_id,kind,detail) VALUES(?,?,?,?)").run(T + i, 880000 + (i % NP) + 1, i % 2 ? "tipoA" : "tipoB", "detalle " + i);
for (let i = 1; i <= 77; i++) db.prepare("INSERT INTO admin_log(ts,action,player_id,detail) VALUES(?,?,?,?)").run(T + i, i % 3 ? "accion" : "otra", 880001, "d" + i);
for (let i = 1; i <= 66; i++) db.prepare("INSERT INTO payments(charge_id,player_id,stars,created) VALUES(?,?,?,?)").run("ch" + i, 880001, i, T + Math.floor(i / 5)); // empates de fecha
for (let i = 1; i <= 58; i++) db.prepare("INSERT INTO codes(code,rewards,max_uses,created) VALUES(?,?,?,?)").run("COD" + String(i).padStart(3, "0"), '{"harv":1}', 5, T + Math.floor(i / 4));
for (let i = 1; i <= 55; i++) db.prepare("INSERT INTO events(type,title,params,status,dur,rem,created,updated) VALUES('x',?,'{}','draft',1,1,?,?)").run("ev" + i, T, T);
for (let i = 1; i <= 70; i++) db.prepare("INSERT INTO mgr_withdrawals(id,player_id,amount,wallet_address,status,created,updated) VALUES(?,?,?,?,?,?,?)").run("w" + i, 880001 + (i % NP), 1, "EQaddr" + i, i % 2 ? "pending" : "paid", T + Math.floor(i / 3), T);
for (let i = 1; i <= 60; i++) db.prepare("INSERT INTO mgr_wallets(player_id,address,network,status,updated) VALUES(?,?,?,?,?)").run(880000 + i, "EQwallet" + i, "mainnet", i % 3 === 0 ? "approved" : "pending", T + Math.floor(i / 7));

for (let i = 1; i <= 64; i++) db.prepare("INSERT INTO mgr_ledger(player_id,kind,seeds_delta,mgr_delta,reference,created) VALUES(?,?,?,?,?,?)").run(880001, i % 4 ? "convert" : "refund", 0, 0, "ref" + i, T + Math.floor(i / 6));
// Todos los endpoints nuevos/modificados exigen autenticación.
for (const p of ["/admin/jugadores?page=1", "/admin/alertas?page=1", "/admin/eventos?page=1", "/admin/codigos?page=1", "/admin/registro?logPage=1", "/admin/mgr/withdrawals", "/admin/mgr/players?q=ju", "/admin/mgr/wallets", "/admin/mgr/ledger", "/admin/mgr/dashboard?compact=1"]) {
  assert.equal((await get(p, {})).status, 401, p);
  assert.equal((await get(p, { "x-mgr-admin-secret": "mala" })).status, 401, p);
}

// Instantánea para comprobar que ningún GET escribe (salvo la normalización de estado de eventos, ya existente).
const snap = () => JSON.stringify(["players", "alerts", "admin_log", "payments", "codes", "mgr_withdrawals", "mgr_wallets", "mgr_ledger", "mgr_meta"].map((t) => db.prepare(`SELECT * FROM ${t}`).all().map((r) => JSON.stringify(r, (k, v) => typeof v === "bigint" ? String(v) : v))));
const before = snap();

// Recorre todas las páginas: sin duplicados ni saltos, siempre <= 25 por página.
async function walk(path, pick, key, expectedTotal, extra = "") {
  const seen = []; let page = 1, pages = 0;
  for (;;) {
    const r = await get(`${path}?page=${page}&limit=100${extra}`);   // limit=100 se recorta a 25
    assert.equal(r.status, 200, path);
    const items = pick(r.data), meta = key ? r.data[key] : r.data;
    assert.ok(items.length <= 25, path + " devolvió más de 25");
    assert.equal(meta.limit, 25); assert.equal(meta.total, expectedTotal, path + " total"); assert.equal(meta.page, page);
    seen.push(...items); pages++;
    if (!meta.hasMore) { assert.equal(meta.nextPage, null); break; }
    assert.equal(meta.nextPage, page + 1); page = meta.nextPage;
    assert.ok(pages < 50);
  }
  assert.equal(seen.length, expectedTotal, path + " cobertura");
  return seen;
}
const uniq = (a, f) => { assert.equal(new Set(a.map(f)).size, a.length, "duplicados"); };
{
  const a = await walk("/admin/jugadores", (d) => d.items, null, NP); uniq(a, (x) => x.id);
  const b = await walk("/admin/alertas", (d) => d.items, null, 130); uniq(b, (x) => x.id);
  assert.deepEqual(b.map((x) => x.id), [...b.map((x) => x.id)].sort((x, y) => y - x), "orden estable por id descendente");
  const c = await walk("/admin/eventos", (d) => d.eventos, null, 55); uniq(c, (x) => x.id);
  const d = await walk("/admin/codigos", (d) => d.codigos, null, 58); uniq(d, (x) => x.code);
  const w = await walk("/admin/mgr/withdrawals", (d) => d.items, null, 70); uniq(w, (x) => x.id);
  const lg = await walk("/admin/mgr/ledger", (d) => d.items, null, 64); uniq(lg, (x) => x.id);
  const lk = await walk("/admin/mgr/ledger", (d) => d.items, null, 16, "&kind=refund"); assert.ok(lk.every((x) => x.kind === "refund"));
  const wl = await walk("/admin/mgr/wallets", (d) => d.items, null, 60); uniq(wl, (x) => x.playerId);
  const pl = await walk("/admin/mgr/players", (d) => d.items, null, NP, "&q=Jugador"); uniq(pl, (x) => x.id);
  // Registro: log y pagos paginan por separado.
  const logs = [], pays = []; let lp = 1, pp = 1;
  for (let i = 0; i < 10; i++) {
    const r = (await get(`/admin/registro?logPage=${lp}&logLimit=100&pagosPage=${pp}&pagosLimit=100`)).data;
    assert.ok(r.log.length <= 25 && r.pagos.length <= 25);
    if (lp) logs.push(...r.log); if (pp) pays.push(...r.pagos);
    lp = r.logPage.hasMore ? r.logPage.nextPage : lp + 1000; pp = r.pagosPage.hasMore ? r.pagosPage.nextPage : pp + 1000;
    if (r.logPage.total !== 77 || r.pagosPage.total !== 66) assert.fail("totales de registro");
    if (!r.logPage.hasMore && !r.pagosPage.hasMore) break;
  }
  assert.ok(logs.length >= 77 && pays.length >= 66);
  const r3 = (await get("/admin/registro?logPage=1&pagosPage=3")).data;
  assert.equal(r3.pagos.length, 16, "pagos página 3 = resto (66-50)");
  assert.equal(new Set(pays.map((x) => x.charge_id)).size, 66, "pagos sin duplicados ni faltantes (empates de fecha)");
  assert.equal(new Set(logs.map((x) => x.detail)).size, 77, "log sin duplicados ni faltantes");
}
// offset/limit equivalente y página fuera de rango
assert.deepEqual((await get("/admin/alertas?offset=50&limit=25")).data.items, (await get("/admin/alertas?page=3&limit=25")).data.items);
{ const r = (await get("/admin/alertas?page=99")).data; assert.equal(r.items.length, 0); assert.equal(r.hasMore, false); assert.equal(r.total, 130); }
// Filtros (reinicio en la UI) aplican en servidor sobre el total
{ const r = (await get("/admin/alertas?page=1&q=tipoA")).data; assert.equal(r.total, 65); const r2 = (await get("/admin/alertas?page=3&q=tipoA")).data; assert.equal(r2.items.length, 15); }
{ const r = (await get("/admin/registro?logPage=1&logQ=otra")).data; assert.equal(r.logPage.total, 25); }
{ const r = (await get("/admin/jugadores?q=Jugador%206&page=1")).data; assert.ok(r.total >= 1 && r.items.every((x) => x.name.includes("Jugador 6"))); }
{ const r = (await get("/admin/mgr/wallets?status=approved&page=1")).data; assert.equal(r.total, 20); assert.ok(r.items.every((x) => x.status === "approved")); assert.equal(r.counts.pending, 40); }
assert.equal((await get("/admin/mgr/players?q=a")).data.total, 0, "búsqueda MGR exige 2+ caracteres");

// Compatibilidad: sin parámetros siguen los formatos históricos y límites.
assert.ok(Array.isArray((await get("/admin/alertas")).data) && (await get("/admin/alertas")).data.length === 50);
assert.ok(Array.isArray((await get("/admin/jugadores?q=")).data) && (await get("/admin/jugadores")).data.length === 30);
assert.equal((await get("/admin/eventos")).data.eventos.length, 50);
assert.equal((await get("/admin/codigos")).data.codigos.length, 58);
assert.equal((await get("/admin/registro")).data.log.length, 40);
assert.equal((await get("/admin/registro")).data.pagos.length, 30);
const dash = (await get("/admin/mgr/dashboard")).data;
assert.equal(dash.withdrawals.length, 70); assert.ok(dash.players.length >= NP);
const compact = (await get("/admin/mgr/dashboard?compact=1")).data;
assert.deepEqual(compact.players, []); assert.deepEqual(compact.withdrawals, []);
assert.equal(compact.totals.wallets, 60); assert.equal(compact.totals.walletsPending, 40); assert.equal(compact.totals.withdrawalsPending, 35);
assert.equal(compact.totals.players, dash.totals.players);
assert.equal(dash.totals.wallets, 60);

// Ningún GET modificó datos; no existen rutas de escritura nuevas para wallets.
assert.equal(snap(), before, "los GET no deben modificar datos");
for (const p of ["/admin/mgr/wallets", "/admin/mgr/withdrawals", "/admin/mgr/players?q=ju", "/admin/mgr/ledger"]) {
  const r = await fetch(base + p, { method: "POST", headers: { ...H, "content-type": "application/json" }, body: "{}" });
  assert.notEqual(r.status, 200, p + " no debe aceptar POST");
}
assert.equal(snap(), before);
assert.equal(MGR.activo, false); assert.equal(CFG.mgrTransactionsEnabled, false);

// UI: la consola MGR está modularizada; verificar los módulos reales, no código inline antiguo.
const html = readFileSync("public/admin.html", "utf8");
const mgrAdmin = readFileSync("public/mgr/admin-mgr.js", "utf8");
const mgrPlayers = readFileSync("public/mgr/players.js", "utf8");
const mgrWithdrawals = readFileSync("public/mgr/withdrawals.js", "utf8");
const mgrAccounting = readFileSync("public/mgr/accounting.js", "utf8");
const mgrStatus = readFileSync("public/mgr/status.js", "utf8");
assert.match(html, /PAGE_SIZE=25/);
assert.match(html, /srvNav/);
assert.match(html, /srvQS/);
assert.match(mgrAdmin, /admin-mgr\.js|mgr-activation-toggle/);
assert.ok(mgrPlayers.includes("mgr/wallets"), "consulta de wallets en módulo MGR");
assert.ok(mgrPlayers.includes("mgr/players"), "consulta de jugadores en módulo MGR");
assert.ok(mgrPlayers.includes("srvNav") && mgrPlayers.includes("srvQS"), "paginación de jugadores y wallets");
assert.ok(mgrWithdrawals.includes("mgr/withdrawals"), "consulta de retiros en módulo MGR");
assert.ok(mgrWithdrawals.includes("srvNav") && mgrWithdrawals.includes("srvQS"), "paginación de retiros");
assert.ok(mgrAccounting.includes("mgr/ledger"), "consulta del ledger en módulo MGR");
assert.ok(mgrAccounting.includes("srvNav") && mgrAccounting.includes("srvQS"), "paginación del ledger");
assert.ok(mgrStatus.includes("compact=1"), "dashboard compacto de solo lectura");
assert.ok(mgrPlayers.includes('wallet.status==="pending"&&wallet.network==="mainnet"'), "decisiones limitadas a wallets Mainnet pendientes");
assert.ok(mgrPlayers.includes('api("mgr/wallets/decision"'), "decisión de wallet usa la ruta administrativa protegida");
assert.ok(mgrPlayers.includes("window.confirm"), "la decisión requiere confirmación explícita");
assert.doesNotMatch(html, /limit=(?!\"\+PAGE_SIZE)\d{3}/);
console.log("Admin pagination: OK");
server.close();
