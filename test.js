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
assert.equal(validarTelegram(firmar({ id: 42 }, Math.floor(Date.now() / 1000) + 120), TOKEN), null, "auth_date futuro debe fallar");
assert.equal(validarTelegram(firmar({ id: "42" }), TOKEN), null, "id de Telegram debe ser entero");


// 2. Lógica de juego con reloj controlado
let t = 1_000_000_000_000;
const db = openDb(":memory:");
const g = createGame(db, () => t, () => 0.99); // sin cosecha doble ni eventos aleatorios
let s = g.estado(7, "x");
assert.equal(s.seeds[0], RULES.startSeeds); assert.equal(s.plots.length, 3);

s = g.sembrar(7, "x", { plot: 0, crop: 0 });
assert.equal(s.seeds[0], RULES.startSeeds - 1);
assert.throws(() => g.cosechar(7, "x", { plot: 0 }), /listo/, "no se puede cosechar antes de tiempo");
assert.throws(() => g.sembrar(7, "x", { plot: 0, crop: 0 }), /ocupada/);
assert.throws(() => g.sembrar(7, "x", { plot: 9, crop: 0 }), /inválida/);
assert.throws(() => g.sembrar(7, "x", { plot: 1, crop: 99 }), /inválida/);

t += 6 * 3600e3;
s = g.cosechar(7, "x", { plot: 0 });
assert.equal(s.harv, 120);
assert.throws(() => g.cosechar(7, "x", { plot: 0 }), /nada/, "no se cosecha dos veces");
assert.throws(() => g.parcela(7, "x"), /Necesit/);

// 3. Staking actual: capital en semillas por cultivo
assert.throws(() => g.stake(7, "x", { crop: 0, qty: 9999 }), /No tenés/);
assert.throws(() => g.stake(7, "x", { crop: 0, qty: -5 }), /Cantidad inválida/);
s = g.stake(7, "x", { crop: 0, qty: 2 });
assert.equal(s.stakes[0], 2);
assert.equal(s.seeds[0], RULES.startSeeds - 3);
t += 10 * 3600e3;
s = g.estado(7, "x");
assert.ok(Math.abs(s.earned[0] - 0.04) < 1e-8, "la ganancia pendiente debe acumularse según la tasa actual");
s = g.unstake(7, "x", { crop: 0 });
assert.equal(s.stakes[0], 0);
assert.equal(s.seeds[0], RULES.startSeeds - 1);

// 4. Pagos: idempotentes
const antes = g.estado(7).seeds[0];
assert.equal(g.acreditarPago(7, "charge-1", 50), true);
assert.equal(g.acreditarPago(7, "charge-1", 50), false, "mismo pago no se acredita dos veces");
assert.equal(g.estado(7).seeds[0], antes + RULES.packSize);

// 5. HTTP: sin firma -> 401; con firma válida -> 200
process.env.BOT_TOKEN = TOKEN;
const { CFG } = await import("./server.js");
CFG.botToken = TOKEN;
const srv = createServer(openDb(":memory:")).listen(0);
await new Promise((r) => srv.once("listening", r));
const base = `http://127.0.0.1:${srv.address().port}`;
assert.equal((await fetch(base + "/api/estado")).status, 401);
assert.equal((await fetch(base + "/api/estado", { headers: { "x-dev-user": "5" } })).status, 401, "dev off => rechaza");
const r = await fetch(base + "/api/estado", { headers: { "x-init-data": firmar({ id: 99, first_name: "A" }) } });
assert.equal(r.status, 200); assert.equal((await r.json()).seeds[0], RULES.startSeeds);
assert.equal((await fetch(base + "/telegram/webhook", { method: "POST", body: "{}" })).status, 401);
assert.equal((await fetch(base + "/../server.js")).status, 404, "no sale de /public");
assert.equal((await fetch(base + "/")).status, 200);
srv.close();
console.log("✅ Todas las pruebas pasaron");
