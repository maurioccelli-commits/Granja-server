import assert from "node:assert/strict";
import { openDb, createGame, createServer, CFG } from "./server.js";

const original = {
  botToken: CFG.botToken, dev: CFG.dev, monetagZone: CFG.monetagZone,
  monetagSecret: CFG.monetagSecret, mgrAdminSecret: CFG.mgrAdminSecret,
  adsBlockId: CFG.adsBlockId,
};
const db = openDb(":memory:");
CFG.botToken = "";
CFG.dev = true;
CFG.monetagZone = "zone-test";
CFG.monetagSecret = "";
CFG.mgrAdminSecret = "admin-test";
CFG.adsBlockId = "";
let fakeNow = Date.now();
const game = createGame(db, () => fakeNow, () => 0.5);
const server = createServer(db, game);
async function listen() {
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}
async function close() {
  if (server.listening) await new Promise((resolve, reject) => server.close(e => e ? reject(e) : resolve()));
}
async function api(base, path, body, headers = {}) {
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-dev-user": "731", ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, json: await response.json() };
}
try {
  const base = await listen();
  game.estado(731, "Monetag test");
  // Start from Adsgram as the last provider so the alternation chooses Monetag first.
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify({ adProviderLast: "adsgram" }), 731);

  let blocked = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(blocked.status, 400, "Monetag must require its server-side secret");
  CFG.monetagSecret = "monetag-secret-test";

  const started = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(started.status, 200);
  const ymid = started.json.ymid;
  assert.match(ymid, /^731_[A-Za-z0-9._-]+$/);

  const postback = (event, reward, price) =>
    `${base}/ads/monetag?secret=${CFG.monetagSecret}&ymid=${ymid}&event_type=${event}&reward_event_type=${reward}&estimated_price=${price}&zone_id=zone-test&sub_zone_id=sub-test&request_var=granja&telegram_id=731`;
  let response = await fetch(postback("impression", "valued", "0.001"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).recompensado, true);

  response = await fetch(postback("impression", "valued", "0.001"));
  assert.equal((await response.json()).duplicate, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM monetag_rewards WHERE ymid=?").get(ymid).n, 1);

  response = await fetch(postback("click", "valued", "0.0005"));
  assert.equal(response.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM monetag_events WHERE ymid=?").get(ymid).n, 2);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM monetag_rewards WHERE ymid=?").get(ymid).n, 1);

  const admin = await fetch(base + "/admin/monetizacion", { headers: { "x-mgr-admin-secret": CFG.mgrAdminSecret } });
  assert.equal(admin.status, 200);
  const metrics = await admin.json();
  assert.equal(metrics.total.impressions, 1);
  assert.equal(metrics.total.clicks, 1);
  assert.ok(Math.abs(metrics.total.revenue - 0.001) < 1e-10);
  assert.ok(Math.abs(metrics.total.cpm - 1) < 1e-10);
  assert.equal(metrics.players[0].player_id, 731);

  fakeNow += 31_000;
  // Keep this second ticket on Monetag too; the previous reward updates the rotation state.
  db.prepare("UPDATE players SET extra=? WHERE id=?").run(JSON.stringify({ adProviderLast: "adsgram" }), 731);
  const next = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(next.status, 200);
  const nonValuedYmid = next.json.ymid;
  const nonValued = await fetch(`${base}/ads/monetag?secret=${CFG.monetagSecret}&ymid=${nonValuedYmid}&event_type=impression&reward_event_type=non_valued&estimated_price=0`);
  assert.equal(nonValued.status, 200);
  const claim = await api(base, "/api/anuncio/reclamar", { prov: "monetag", ymid: nonValuedYmid });
  assert.equal(claim.json.notRewarded, true);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM monetag_rewards WHERE ymid=?").get(nonValuedYmid).n, 0);

  console.log("Monetag CPM: secure setup, persistent ticket, postback idempotency, valued/non-valued, revenue, CPM and player breakdown: OK");
} finally {
  await close();
  db.close();
  Object.assign(CFG, original);
}
