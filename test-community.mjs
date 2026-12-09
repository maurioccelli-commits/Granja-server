import assert from "node:assert/strict";
import { openDb, createGame, createServer, CFG } from "./server.js";

const db = openDb(":memory:");
const game = createGame(db);
const old = { botToken: CFG.botToken, mgrAdminSecret: CFG.mgrAdminSecret, dev: CFG.dev, devAccessSecret: CFG.devAccessSecret };
CFG.botToken = "community-test-bot-token";
CFG.communityCredentialKey = "community-test-credential-encryption-key";
CFG.mgrAdminSecret = "community-test-admin-secret";
CFG.dev = true;
CFG.devAccessSecret = "community-test-dev-secret-at-least-24";
let memberStatus = "member";
const telegram = async (method, body) => {
  assert.equal(method, "getChatMember");
  assert.equal(body.user_id, 501);
  return { status: memberStatus };
};
const server = createServer(db, game, telegram);
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const adminHeaders = { "content-type": "application/json", "x-mgr-admin-secret": CFG.mgrAdminSecret };
  const playerHeaders = { "content-type": "application/json", "x-dev-user": "501", "x-dev-access-secret": CFG.devAccessSecret };

  game.estado(501, "Comunidad");
  const addChannel = await fetch(base + "/admin/community/channel", { method: "POST", headers: adminHeaders, body: JSON.stringify({ id: "canal_oficial", title: "Canal oficial", url: "https://t.me/mini_granja", chatId: "@mini_granja" }) });
  assert.equal(addChannel.status, 200);
  const beforeSeeds = game.estado(501).seeds[0];
  const beforeSeedProv = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=501").get().extra).seedProv[0];

  let status = await fetch(base + "/api/community/estado", { headers: playerHeaders });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).channels.length, 1);

  let claim = await fetch(base + "/api/community/reclamar-canal", { method: "POST", headers: playerHeaders, body: JSON.stringify({ channelId: "canal_oficial" }) });
  assert.equal(claim.status, 200);
  assert.equal(game.estado(501).seeds[0], beforeSeeds + 1, "membership confirmation gives exactly one carrot seed");
  const seedExtra = JSON.parse(db.prepare("SELECT extra FROM players WHERE id=501").get().extra);
  assert.equal(seedExtra.seedProv[0].eligible, beforeSeedProv.eligible, "community seed must not increase MGR-eligible provenance");
  assert.equal(seedExtra.seedProv[0].excluded, beforeSeedProv.excluded + 1, "official free channel seed is excluded from MGR conversion");

  claim = await fetch(base + "/api/community/reclamar-canal", { method: "POST", headers: playerHeaders, body: JSON.stringify({ channelId: "canal_oficial" }) });
  assert.equal(claim.status, 400, "same channel cannot be claimed twice in one day");
  assert.equal(game.estado(501).seeds[0], beforeSeeds + 1, "duplicate channel claim does not add another seed");

  const sponsorLink = "https://t.me/rubup?start=_tgr_v_PIL8g5YzY5";
  const addSponsor = await fetch(base + "/admin/community/sponsor", { method: "POST", headers: adminHeaders, body: JSON.stringify({ id: "partner_app", title: "Partner App", url: sponsorLink }) });
  assert.equal(addSponsor.status, 200);
  assert.deepEqual(await addSponsor.json(), { ok: true, id: "partner_app" });

  status = await fetch(base + "/api/community/estado", { headers: playerHeaders });
  const sponsorState = await status.json();
  assert.equal(sponsorState.sponsors.length, 1);
  assert.equal(sponsorState.sponsors[0].url, undefined, "sponsor URL is not exposed in player state");
  assert.equal(sponsorState.sponsors[0].reward, "25 cosechas");

  const beforeHarvest = game.estado(501).harv;
  let openSponsor = await fetch(base + "/api/community/abrir-patrocinador", { method: "POST", headers: playerHeaders, body: JSON.stringify({ sponsorId: "partner_app" }) });
  assert.equal(openSponsor.status, 200);
  let opened = await openSponsor.json();
  assert.equal(opened.reward, 25);
  assert.equal(opened.url, sponsorLink, "server returns the stored Telegram deep link only when opening");
  assert.equal(game.estado(501).harv, beforeHarvest + 25, "opening sponsor app gives 25 harvest");

  openSponsor = await fetch(base + "/api/community/abrir-patrocinador", { method: "POST", headers: playerHeaders, body: JSON.stringify({ sponsorId: "partner_app" }) });
  assert.equal(openSponsor.status, 200);
  opened = await openSponsor.json();
  assert.equal(opened.duplicate, true);
  assert.equal(opened.reward, 0);
  assert.equal(game.estado(501).harv, beforeHarvest + 25, "reopening the same sponsor on the same day does not grant twice");

  const invalidLink = await fetch(base + "/admin/community/sponsor", { method: "POST", headers: adminHeaders, body: JSON.stringify({ id: "bad_link", title: "Bad", url: "https://example.com" }) });
  assert.equal(invalidLink.status, 400, "non-Telegram sponsor links are rejected");

  const addSecondChannel = await fetch(base + "/admin/community/channel", { method: "POST", headers: adminHeaders, body: JSON.stringify({ id: "canal_extra", title: "Canal extra", url: "https://t.me/mini_granja_extra", chatId: "@mini_granja_extra" }) });
  assert.equal(addSecondChannel.status, 200);
  memberStatus = "left";
  const denied = await fetch(base + "/api/community/reclamar-canal", { method: "POST", headers: playerHeaders, body: JSON.stringify({ channelId: "canal_extra" }) });
  assert.equal(denied.status, 400, "non-member cannot receive the channel reward");
  console.log("Community rewards: OK");
} finally {
  await new Promise((resolve) => server.close(resolve));
  db.close();
  Object.assign(CFG, old);
}
