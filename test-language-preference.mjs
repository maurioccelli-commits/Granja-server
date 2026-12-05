import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openDb, createGame, createServer, CFG } from "./server.js";

const original = { botToken: CFG.botToken, dev: CFG.dev };
const db = openDb(":memory:");
CFG.botToken = "";
CFG.dev = true;
const game = createGame(db);
const server = createServer(db, game);
async function listen() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close() {
  if (server.listening) await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
}
async function api(base, path, body) {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-dev-user": "731" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}
const playerHtml = readFileSync(new URL("./public/index.html", import.meta.url), "utf8");
for (const phrase of [
  '["Soleado", "Sunny"]', '["Nublado", "Cloudy"]', '["Lluvia", "Rain"]',
  '["Ventoso", "Windy"]', '["Arcoíris", "Rainbow"]',
  '["Girasoles", "Sunflowers"]', '["Farol", "Lantern"]',
  '["Espantapájaros", "Scarecrow"]', '["Fuente", "Fountain"]',
  '["Cabaña", "Cabin"]', '["Arcoíris dorado", "Golden rainbow"]',
  '["Nivel de granjero", "Farmer level"]',
  '["Pack de bienvenida", "Welcome pack"]',

  '["Cosechar", "Harvest"]',
  '["Nivel máximo alcanzado", "Maximum level reached"]',
  '["Próximo cultivo:", "Next crop:"]',
  '["🎨 Adornos", "🎨 Decorations"]',
  '["¿Qué semilla querés comprar?", "Which seed would you like to buy?"]',
    '["Oferta publicada; el inventario quedó reservado.", "Listing published; inventory has been reserved."]',
    '["Cancelar y recuperar lo reservado", "Cancel and reclaim reserved items"]',
    '["Retirar capital", "Withdraw principal"]',
    '["Cada 100 semillas de", "Every 100 seeds of"]',
    '["Escribí cuántas semillas querés stakear", "Enter how many seeds you want to stake"]',
    '["Comida que gasta", "Food consumed"]',
    '["Crear cooperativa", "Create co-op"]',
    '["Mi código de invitación", "My invite code"]',
]) assert.ok(playerHtml.includes(phrase), `missing player translation: ${phrase}`);

try {
  const base = await listen();
  game.estado(731, "Language test");
  let state = await api(base, "/api/estado");
  assert.equal(state.status, 200);
  assert.equal(state.json.language, "es", "existing/new player default must remain Spanish");

  let changed = await api(base, "/api/idioma", { language: "en" });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.language, "en");

  state = await api(base, "/api/estado");
  assert.equal(state.json.language, "en", "English preference must persist on the player account");

  changed = await api(base, "/api/idioma", { language: "fr" });
  assert.equal(changed.status, 400, "unsupported languages must be rejected");

  changed = await api(base, "/api/idioma", { language: "es" });
  assert.equal(changed.status, 200);
  state = await api(base, "/api/estado");
  assert.equal(state.json.language, "es", "player must be able to switch back to Spanish");

  const admin = await fetch(base + "/admin");
  assert.equal(admin.status, 200);
  const adminHtml = await admin.text();
  assert.match(adminHtml, /Consola de Mini Granja/i);
  assert.doesNotMatch(adminHtml, /id="languageSelect"/, "admin interface must remain outside player language selector");

  console.log("Player language preference: Spanish default, English persistence, validation, Spanish restore, admin stays Spanish: OK");
} finally {
  await close();
  db.close();
  Object.assign(CFG, original);
}
