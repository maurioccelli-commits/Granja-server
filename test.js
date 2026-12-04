import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openDb, createGame, createServer, validarTelegram, RULES, CFG } from "./server.js";

const TOKEN = "123:TEST";
function firmar(user, authDate = Math.floor(Date.now() / 1000), token = TOKEN) {
  const p = new URLSearchParams({ auth_date: String(authDate), user: JSON.stringify(user), query_id: "q1" });
  const txt = [...p.entries()].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${k}=${v}`).join("\n");
  const k = crypto.createHmac("sha256", "WebAppData").update(token).digest();
  p.set("hash", crypto.createHmac("sha256", k).update(txt).digest("hex"));
  return p.toString();
}

const signed = firmar({ id: 42, first_name: "Prueba" });
assert.equal(validarTelegram(signed, TOKEN).id, 42);
assert.equal(validarTelegram(signed, "otro:token"), null);
assert.equal(validarTelegram(firmar({ id: 1 }, 1000), TOKEN), null);
assert.equal(validarTelegram("", TOKEN), null);

const oldWeather = RULES.weather, oldDoubleChance = RULES.doubleChance;
RULES.weather = false; RULES.doubleChance = 0;
let now = 1_800_000_000_000;
const db = openDb(":memory:");
const game = createGame(db, () => now, () => 1);
try {
  let state = game.estado(7, "Granjero de prueba");
  assert.equal(state.seeds[0], RULES.startSeeds);
  assert.equal(state.plots.length, RULES.startPlots);
  game.sembrar(7, "Granjero de prueba", { plot: 0, crop: 0 });
  state = game.estado(7);
  assert.equal(state.seeds[0], RULES.startSeeds - 1);
  assert.throws(() => game.cosechar(7, "Granjero de prueba", { plot: 0 }), /listo|agua/i);
  now += 6 * 60 * 60 * 1000;
  state = game.cosechar(7, "Granjero de prueba", { plot: 0 });
  assert.equal(state.harv, 120);
  assert.equal(state.plots[0], null);
  assert.throws(() => game.cosechar(7, "Granjero de prueba", { plot: 0 }), /nada plantado/i);
  const before = game.estado(7).harv;
  const bought = game.comprarSemilla(7, "Granjero de prueba", { crop: 0, qty: 1 });
  assert.equal(bought.harv, before - 92);
  assert.equal(bought.seeds[0], RULES.startSeeds);
} finally { db.close(); RULES.weather = oldWeather; RULES.doubleChance = oldDoubleChance; }

CFG.botToken = TOKEN;
const httpDb = openDb(":memory:");
const server = createServer(httpDb);
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + "/api/estado")).status, 401);
  const response = await fetch(base + "/api/estado", { headers: { "x-init-data": firmar({ id: 99, first_name: "HTTP" }) } });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).seeds[0], RULES.startSeeds);
  assert.equal((await fetch(base + "/")).status, 200);
} finally {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  httpDb.close();
}
console.log("Core tests: Telegram auth, sowing, harvest, seed purchase and HTTP auth: OK");
