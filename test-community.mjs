import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openDb, createGame, createServer, CFG } from "./server.js";

const db = openDb(":memory:");
const game = createGame(db);
const old = { botToken: CFG.botToken, communityCredentialKey: CFG.communityCredentialKey, mgrAdminSecret: CFG.mgrAdminSecret, dev: CFG.dev, devAccessSecret: CFG.devAccessSecret };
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

  const addSponsor = await fetch(base + "/admin/community/sponsor", { method: "POST", headers: adminHeaders, body: JSON.stringify({ id: "partner_app", title: "Partner App", url: "https://t.me/partner/app" }) });
  assert.equal(addSponsor.status, 200);
  const sponsor = await addSponsor.json();
  assert.match(sponsor.partnerSecret, /^[a-f0-9]{64}$/);

  const beforeHarvest = game.estado(501).harv;
  const timestamp = Date.now(), eventId = "event-0000001", playerId = 501, sponsorId = "partner_app";
  const payload = [sponsorId, playerId, eventId, timestamp].join("\n");
  const signature = crypto.createHmac("sha256", Buffer.from(sponsor.partnerSecret, "hex")).update(payload).digest("hex");
  const callbackHeaders = { "content-type": "application/json", "x-sponsor-signature": signature };
  const callbackBody = JSON.stringify({ sponsorId, playerId, eventId, timestamp });
  let callback = await fetch(base + "/sponsors/participation", { method: "POST", headers: callbackHeaders, body: callbackBody });
  assert.equal(callback.status, 200);
  assert.equal(game.estado(501).harv, beforeHarvest + 25, "verified partner participation gives 25 harvest");

  callback = await fetch(base + "/sponsors/participation", { method: "POST", headers: callbackHeaders, body: callbackBody });
  assert.equal(callback.status, 200);
  assert.equal((await callback.json()).duplicate, true, "replayed partner callback is idempotent");
  assert.equal(game.estado(501).harv, beforeHarvest + 25, "replayed callback does not add harvest twice");

  const invalid = await fetch(base + "/sponsors/participation", { method: "POST", headers: { ...callbackHeaders, "x-sponsor-signature": "0".repeat(64) }, body: JSON.stringify({ sponsorId, playerId, eventId: "event-0000002", timestamp }) });
  assert.equal(invalid.status, 401, "invalid sponsor signature is rejected");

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
