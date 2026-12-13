import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { runPgIdempotentCodeRedemption } from "./lib/postgres-idempotent-code-redemption.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 12 });
const schema = `granja_code_action_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 12, options: `-c search_path=${schema}` });
let rewardCalls = 0;
const adapters = {
  async ensurePlayer(client, id, name) {
    await client.query(
      "INSERT INTO players(id,name,harv,extra) VALUES($1,$2,0,'{}') ON CONFLICT(id) DO NOTHING",
      [id, name || ""],
    );
  },
  async hydratePlayer(row) {
    return { ...row, id: Number(row.id), harv: Number(row.harv), extra: row.extra || {} };
  },
  async normalizeLevel() {},
  async preparePlayer() {},
  async finalizePlayer() {},
  async savePlayer(client, player) {
    await client.query("UPDATE players SET name=$1,harv=$2,extra=$3 WHERE id=$4",
      [player.name, player.harv, JSON.stringify(player.extra), player.id]);
  },
  async buildView(player, { result }) {
    return { harv: player.harv, domainResult: result };
  },
};
const applyReward = async (player, rewards, seedEligible) => {
  rewardCalls++;
  player.harv += Number(rewards.harv || 0);
  player.extra.lastSeedEligible = seedEligible;
  return `${rewards.harv || 0} cosechas`;
};
const redeem = ({ playerId = 1, requestId = randomUUID(), code = "DUP", now = 1000, dailyLimit = 10, reward = applyReward } = {}) =>
  runPgIdempotentCodeRedemption(pool, {
    playerId, name: `Farmer ${playerId}`, now, requestId, code, dailyLimit,
  }, reward, adapters);

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`
    CREATE TABLE "${schema}".players(
      id BIGINT PRIMARY KEY,name TEXT,harv DOUBLE PRECISION NOT NULL DEFAULT 0,extra JSONB NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE TABLE "${schema}".codes(
      code TEXT PRIMARY KEY,rewards TEXT NOT NULL,max_uses BIGINT NOT NULL,
      used BIGINT NOT NULL DEFAULT 0,starts BIGINT NOT NULL DEFAULT 0,ends BIGINT NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',note TEXT NOT NULL DEFAULT '',
      created BIGINT NOT NULL,posted BIGINT NOT NULL DEFAULT 1,seed_eligible BIGINT NOT NULL DEFAULT 0
    );
    CREATE TABLE "${schema}".redemptions(
      code TEXT NOT NULL,player_id BIGINT NOT NULL,ts BIGINT NOT NULL,
      PRIMARY KEY(code,player_id)
    );
    CREATE TABLE "${schema}".market_rate_limits(
      player_id BIGINT NOT NULL,bucket TEXT NOT NULL,window_start BIGINT NOT NULL,
      request_count INTEGER NOT NULL,PRIMARY KEY(player_id,bucket)
    );
    CREATE TABLE "${schema}".alerts(
      ts BIGINT NOT NULL,player_id BIGINT,kind TEXT NOT NULL,detail TEXT NOT NULL
    );
    CREATE TABLE "${schema}".player_action_requests(
      player_id BIGINT NOT NULL,request_id UUID NOT NULL,route TEXT NOT NULL,
      payload_sha256 CHAR(64) NOT NULL,status TEXT NOT NULL CHECK(status IN ('processing','completed')),
      result JSONB,created_at BIGINT NOT NULL,completed_at BIGINT,
      PRIMARY KEY(player_id,request_id),
      CHECK ((status='processing' AND result IS NULL AND completed_at IS NULL)
        OR (status='completed' AND completed_at IS NOT NULL))
    );
  `);
  await pool.query(
    "INSERT INTO codes(code,rewards,max_uses,used,starts,ends,status,created,seed_eligible) VALUES" +
    "('DUP','{\"harv\":5}',5,0,0,0,'active',1,0)," +
    "('RACE','{\"harv\":10}',1,0,0,0,'active',1,1)," +
    "('ROLL','{\"harv\":99}',5,0,0,0,'active',1,0)",
  );

  // Same request ID: one reward, one redemption, stored result returned on replay.
  const requestId = randomUUID();
  const first = await redeem({ requestId, code: "DUP" });
  assert.equal(first.harv, 5);
  assert.equal(first.actionReplayed, false);
  const replay = await redeem({ requestId, code: "DUP" });
  assert.equal(replay.harv, 5);
  assert.equal(replay.actionReplayed, true);
  assert.equal(replay.domainResult.premio, "5 cosechas");
  assert.equal(rewardCalls, 1);
  assert.equal(Number((await pool.query("SELECT used FROM codes WHERE code='DUP'")).rows[0].used), 1);

  // A request key cannot be reused for a different promo code.
  await assert.rejects(redeem({ requestId, code: "ROLL" }), /requestId reutilizado/);
  assert.equal(rewardCalls, 1);
  const conflictThrottle = await pool.query("SELECT request_count FROM market_rate_limits WHERE player_id=1 AND bucket='code_failures'");
  assert.equal(conflictThrottle.rowCount, 0, "409 idempotency conflicts do not count as failed code attempts");

  // Concurrent last-use race: one player can claim it, the other cannot.
  const race = await Promise.allSettled([
    redeem({ playerId: 2, code: "RACE" }),
    redeem({ playerId: 3, code: "RACE" }),
  ]);
  assert.equal(race.filter(x => x.status === "fulfilled").length, 1);
  assert.equal(race.filter(x => x.status === "rejected").length, 1);
  assert.equal(Number((await pool.query("SELECT used FROM codes WHERE code='RACE'")).rows[0].used), 1);
  assert.equal(Number((await pool.query("SELECT COUNT(*)::text AS n FROM redemptions WHERE code='RACE'")).rows[0].n), 1);

  // Reward failure rolls back action claim, reward and redemption; same key can retry.
  const rollbackId = randomUUID();
  await assert.rejects(redeem({
    playerId: 4, code: "ROLL", requestId: rollbackId,
    reward: async (player, rewards) => { player.harv += rewards.harv; throw new Error("forced reward failure"); },
  }), /forced reward failure/);
  const recovered = await redeem({ playerId: 4, code: "ROLL", requestId: rollbackId });
  assert.equal(recovered.harv, 99);
  assert.equal(recovered.actionReplayed, false);
  assert.equal(Number((await pool.query("SELECT used FROM codes WHERE code='ROLL'")).rows[0].used), 1);
  assert.equal(Number((await pool.query("SELECT COUNT(*)::text AS n FROM redemptions WHERE code='ROLL' AND player_id=4")).rows[0].n), 1);

  // A successful redemption resets the durable consecutive-failure counter.
  await assert.rejects(redeem({ playerId: 5, code: "NOTREAL", requestId: randomUUID() }), /Código inválido/);
  let throttle = await pool.query(
    "SELECT request_count FROM market_rate_limits WHERE player_id=5 AND bucket='code_failures'",
  );
  assert.equal(Number(throttle.rows[0].request_count), 1);
  await redeem({ playerId: 5, code: "DUP", requestId: randomUUID() });
  throttle = await pool.query(
    "SELECT request_count FROM market_rate_limits WHERE player_id=5 AND bucket='code_failures'",
  );
  assert.equal(throttle.rowCount, 0);

  // Five failures are allowed; the next attempt is blocked without incrementing.
  for (let i = 0; i < 5; i++) {
    await assert.rejects(redeem({ playerId: 6, code: "NOTREAL", requestId: randomUUID() }), /Código inválido/);
  }
  throttle = await pool.query(
    "SELECT request_count FROM market_rate_limits WHERE player_id=6 AND bucket='code_failures'",
  );
  assert.equal(Number(throttle.rows[0].request_count), 5);
  await assert.rejects(redeem({ playerId: 6, code: "NOTREAL", requestId: randomUUID() }),
    /Demasiados intentos fallidos/);
  throttle = await pool.query(
    "SELECT request_count FROM market_rate_limits WHERE player_id=6 AND bucket='code_failures'",
  );
  assert.equal(Number(throttle.rows[0].request_count), 5);
  const abuseAlerts = await pool.query("SELECT COUNT(*)::int AS n FROM alerts WHERE player_id=6 AND kind='códigos'");
  assert.equal(abuseAlerts.rows[0].n, 1, "fifth failure creates one durable alert");

  console.log("PostgreSQL promo-code action, idempotency, atomic reward rollback and durable failed-attempt throttle: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
