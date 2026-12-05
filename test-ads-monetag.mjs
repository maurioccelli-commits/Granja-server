import assert from "node:assert/strict";
import { openDb, createGame, createServer, CFG } from "./server.js";

const original = {
  botToken: CFG.botToken, dev: CFG.dev, monetagZone: CFG.monetagZone,
  monetagSecret: CFG.monetagSecret, mgrAdminSecret: CFG.mgrAdminSecret,
  adMinWatchSec: CFG.adMinWatchSec,
};
const db = openDb(":memory:");
let fakeNow = Date.now();
CFG.botToken = "";
CFG.dev = true;
CFG.monetagZone = "zone-test";
CFG.monetagSecret = "";
CFG.mgrAdminSecret = "admin-test";
let game = createGame(db, () => fakeNow, () => 0.5);
let server = createServer(db, game);

async function listen(s) {
  await new Promise(resolve => s.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${s.address().port}`;
}
async function close(s) {
  if (s?.listening) await new Promise((resolve, reject) => s.close(e => e ? reject(e) : resolve()));
}
async function api(base, path, body, extra = {}) {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-dev-user": "731", ...extra },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json() };
}
try {
  let base = await listen(server);
  let blocked = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(blocked.status, 400, "Monetag must not start without a server-side secret");

  CFG.monetagSecret = "monetag-secret-test";
  const started = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(started.status, 200);
  const ymid = started.json.ymid;
  assert.ok(ymid);
  const pending = await api(base, "/api/anuncio/reclamar", { prov: "monetag", ymid });
  assert.equal(pending.json.pending, true, "client must wait for the provider postback");

  const postback = (eventType, rewardType, price) =>
    `${base}/ads/monetag?secret=${CFG.monetagSecret}&ymid=${ymid}&event_type=${eventType}&reward_event_type=${rewardType}&estimated_price=${price}&zone_id=zone-test&sub_zone_id=sub-test&request_var=granja&telegram_id=731`;
  let response = await fetch(postback("impression", "valued", "0.001"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).recompensado, true);

  response = await fetch(postback("impression", "valued", "0.001"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).duplicate, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE ymid=?").get(ymid).n, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ad_log WHERE player_id=731 AND prov='monetag'").get().n, 1);

  response = await fetch(postback("click", "valued", "0.0005"));
  assert.equal(response.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ad_events WHERE ymid=?").get(ymid).n, 2);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE ymid=?").get(ymid).n, 1);

  const admin = await fetch(base + "/admin/monetizacion", { headers: { "x-mgr-admin-secret": CFG.mgrAdminSecret } });
  assert.equal(admin.status, 200);
  const analytics = await admin.json();
  assert.equal(analytics.total.impressions, 1);
  assert.equal(analytics.total.clicks, 1);
  assert.ok(Math.abs(analytics.total.revenue - 0.0015) < 1e-10);
  assert.ok(Math.abs(analytics.total.cpm - 1.5) < 1e-10);
  assert.equal(analytics.players[0].player_id, 731);

  fakeNow += 31_000;
  const startedAgain = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(startedAgain.status, 200);
  const ymidAfterRestart = startedAgain.json.ymid;
  await close(server);
  game = createGame(db, () => fakeNow, () => 0.5);
  server = createServer(db, game);
  base = await listen(server);
  const persisted = await fetch(`${base}/ads/monetag?secret=${CFG.monetagSecret}&ymid=${ymidAfterRestart}&event_type=impression&reward_event_type=valued&estimated_price=0.002`);
  assert.equal(persisted.status, 200);
  assert.equal((await persisted.json()).recompensado, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE ymid=?").get(ymidAfterRestart).n, 1);

  fakeNow += 31_000;
  const nonValuedStart = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(nonValuedStart.status, 200);
  const nonValuedYmid = nonValuedStart.json.ymid;
  const nonValuedPostback = await fetch(`${base}/ads/monetag?secret=${CFG.monetagSecret}&ymid=${nonValuedYmid}&event_type=impression&reward_event_type=non_valued&estimated_price=0`);
  assert.equal(nonValuedPostback.status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ad_rewards WHERE ymid=?").get(nonValuedYmid).n, 0);
  assert.equal(db.prepare("SELECT status FROM ad_tickets WHERE ymid=?").get(nonValuedYmid).status, "non_valued");
  const noReward = await api(base, "/api/anuncio/reclamar", { prov: "monetag", ymid: nonValuedYmid });
  assert.equal(noReward.json.notRewarded, true);

  fakeNow += 31_000;
  const nextStart = await api(base, "/api/anuncio/inicio", { prov: "monetag", tipo: "semillas" });
  assert.equal(nextStart.status, 200, "a non-valued ticket must not block future videos");
  const cancelled = await api(base, "/api/anuncio/cancelar", { ymid: nextStart.json.ymid });
  assert.equal(cancelled.status, 200);
  assert.equal(db.prepare("SELECT status FROM ad_tickets WHERE ymid=?").get(nextStart.json.ymid).status, "cancelled");

  console.log("Monetag tests: secure setup, persistent tickets, retry idempotency, non-valued/cancelled handling, one reward per ymid and admin revenue/CPM: OK");
} finally {
  await close(server);
  db.close();
  Object.assign(CFG, original);
}
