import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openDb, createGame, createServer, validarTelegram, RULES } from "./server.js";

const TOKEN = "123:TEST";
function firmar(user, authDate = Math.floor(Date.now() / 1000), token = TOKEN) {
  const p = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify(user), query_id: "q1" });
  const txt = [...p.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n");
  const k = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", crypto.createHmac("sha256", k).update(txt).digest("hex"));
  return p.toString();
}

// 1. Validación de firma
const ok = firmar({ id: 42, first_name: "Mauri" });
assert.equal(validarTelegram(ok, TOKEN).id, 42);
assert.equal(validarTelegram(ok, "otro:token"), null, "token distinto debe fallar");
assert.equal(validarTelegram(ok.replace("42", "43"), TOKEN), null, "dato alterado debe fallar");
assert.equal(validarTelegram(firmar({ id: 1 }, 1000), TOKEN), null, "datos viejos deben fallar");
assert.equal(validarTelegram("", TOKEN), null);

// 2. Lógica de juego con reloj controlado
let t = 1_000_000_000_000;
const db = openDb(":memory:");
const g = createGame(db, () => t);
let s = g.estado(7, "x");
assert.equal(s.seed, RULES.startSeeds); assert.equal(s.plots.length, 3);

s = g.sembrar(7, "x", { plot: 0, crop: 0 });
assert.equal(s.seed, 100 - 12);
assert.throws(() => g.cosechar(7, "x", { plot: 0 }), /listo/, "no se puede cosechar antes de tiempo");
assert.throws(() => g.sembrar(7, "x", { plot: 0, crop: 0 }), /ocupada/);
assert.throws(() => g.sembrar(7, "x", { plot: 9, crop: 0 }), /inválida/);
assert.throws(() => g.sembrar(7, "x", { plot: 1, crop: 99 }), /inválido/);

t += 6 * 3600e3;
s = g.cosechar(7, "x", { plot: 0 });
assert.equal(s.harv, 120);
assert.throws(() => g.cosechar(7, "x", { plot: 0 }), /nada/, "no se cosecha dos veces");

// parcela cuesta 500 * cantidad actual (1500 con 3) -> no alcanza
assert.throws(() => g.parcela(7, "x"), /Necesit/);
assert.throws(() => g.stake(7, "x", { amount: 9999 }), /inválida/);
assert.throws(() => g.stake(7, "x", { amount: -5 }), /inválida/);
s = g.stake(7, "x", { amount: 100 });
assert.equal(s.stake, 100); assert.equal(s.harv, 20);
t += 10 * 3600e3; // 100 * 1% * 10h = 10 semillas
s = g.estado(7, "x");
assert.equal(s.seed, 88 + 10);
s = g.unstake(7, "x"); assert.equal(s.stake, 0); assert.equal(s.harv, 120);

// 3. Pagos: idempotentes
const antes = g.estado(7).seed;
assert.equal(g.acreditarPago(7, "charge-1", 50), true);
assert.equal(g.acreditarPago(7, "charge-1", 50), false, "mismo pago no se acredita dos veces");
assert.equal(g.estado(7).seed, antes + 10);

// 4. HTTP: sin firma -> 401; con firma válida -> 200
process.env.BOT_TOKEN = TOKEN;
const { CFG } = await import("./server.js");
CFG.botToken = TOKEN;
const srv = createServer(openDb(":memory:")).listen(0);
await new Promise((r) => srv.once("listening", r));
const base = `http://127.0.0.1:${srv.address().port}`;
assert.equal((await fetch(base + "/api/estado")).status, 401);
assert.equal((await fetch(base + "/api/estado", { headers: { "x-dev-user": "5" } })).status, 401, "dev off => rechaza");
const r = await fetch(base + "/api/estado", { headers: { "x-init-data": firmar({ id: 99, first_name: "A" }) } });
assert.equal(r.status, 200); assert.equal((await r.json()).seed, 100);
assert.equal((await fetch(base + "/telegram/webhook", { method: "POST", body: "{}" })).status, 401);
assert.equal((await fetch(base + "/../server.js")).status, 404, "no sale de /public");
assert.equal((await fetch(base + "/")).status, 200);
srv.close();
// 5. Mini Token MGR: conversión basada en el valor de cosecha (reward)
const { CFG, CROPS } = await import("./server.js");
const oldMgrValue = CFG.mgrValuePerToken;
const oldMgrMin = CFG.mgrMinConvert;
CFG.mgrValuePerToken = 120000;
CFG.mgrMinConvert = 1;
const dbMgr = openDb(":memory:");
const mgrGame = createGame(dbMgr, () => t);
mgrGame.estado(700, "MGR test");
mgrGame.adminDar(700, { crop: 0, qty: 990, nota: "test MGR carrot" }); // 10 iniciales + 990
assert.equal(CROPS[0].reward, 120);
assert.equal(mgrGame.convertirMgr(700, "MGR test", { crop: 0, qty: 1000 }), 1,
  "1000 zanahorias deben acreditar 1 MGR por reward=120");
assert.equal(mgrGame.estado(700).mgrBalance, undefined,
  "el estado público no expone el saldo MGR como campo directo");

mgrGame.adminDar(700, { crop: 24, qty: 31, nota: "test MGR pineapple" }); // 10 iniciales + 31
assert.equal(CROPS[24].reward, 3000);
assert.equal(mgrGame.convertirMgr(700, "MGR test", { crop: 24, qty: 41 }), 1.025,
  "41 ananás deben acreditar 1.025 MGR por reward=3000");
CFG.mgrMinConvert = 0.001;
mgrGame.adminDar(700, { crop: 24, qty: 1, nota: "test MGR rounding" });
assert.equal(mgrGame.convertirMgr(700, "MGR test", { crop: 24, qty: 1 }), 0.025,
  "el redondeo conserva 9 decimales");
CFG.mgrValuePerToken = oldMgrValue;
CFG.mgrMinConvert = oldMgrMin;
dbMgr.close();

console.log("✅ Todas las pruebas pasaron");
