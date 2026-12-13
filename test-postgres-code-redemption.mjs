import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { withPgTransaction } from "./lib/postgres-transaction.js";
import { redeemPgCode } from "./lib/postgres-code-redemption.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 12 });
const schema = `granja_code_redemption_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 12, options: `-c search_path=${schema}` });

const reward = async (client, playerId, rewards, seedEligible) => {
  await client.query("UPDATE players SET harv=harv+$1 WHERE id=$2", [rewards.harv || 0, playerId]);
  await client.query("UPDATE players SET extra=$1 WHERE id=$2", [
    JSON.stringify({ crop: rewards.crop, qty: rewards.qty, seedEligible }), playerId,
  ]);
  return `${rewards.harv || 0} cosechas`;
};
const redeem = (playerId, code, now, dailyLimit = 10, callback = reward) =>
  withPgTransaction(pool, async (client) => redeemPgCode(
    client, { playerId, code, now, dailyLimit },
    (rewards, eligible) => callback(client, playerId, rewards, eligible),
  ));

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`
    CREATE TABLE "${schema}".players(id BIGINT PRIMARY KEY,harv DOUBLE PRECISION NOT NULL DEFAULT 0,extra TEXT);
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
  `);
  await pool.query("INSERT INTO players(id,harv) VALUES(1,0),(2,0),(3,0),(4,0)");
  await pool.query(
    "INSERT INTO codes(code,rewards,max_uses,used,starts,ends,status,created,seed_eligible) VALUES" +
    "('ONE','{\"harv\":10}',1,0,0,0,'active',1,1)," +
    "('DUP','{\"harv\":5}',5,0,0,0,'active',1,0)," +
    "('FUT','{\"harv\":1}',5,0,2000,0,'active',1,0)," +
    "('OLD','{\"harv\":1}',5,0,0,1500,'active',1,0)," +
    "('OFF','{\"harv\":1}',5,0,0,0,'paused',1,0)," +
    "('ROLL','{\"harv\":99}',5,0,0,0,'active',1,0)",
  );

  // One remaining use cannot be claimed by two different players concurrently.
  const race = await Promise.allSettled([
    redeem(1, "ONE", 1000),
    redeem(2, "ONE", 1000),
  ]);
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(race.filter((x) => x.status === "rejected").length, 1);
  const codeOne = await pool.query("SELECT used FROM codes WHERE code='ONE'");
  assert.equal(Number(codeOne.rows[0].used), 1);
  const totalOne = await pool.query("SELECT COUNT(*)::text AS n FROM redemptions WHERE code='ONE'");
  assert.equal(Number(totalOne.rows[0].n), 1);
  const balances = await pool.query("SELECT SUM(harv)::text AS total FROM players WHERE id IN (1,2)");
  assert.equal(Number(balances.rows[0].total), 10);

  const firstDup = await redeem(3, "DUP", 1000);
  assert.equal(firstDup.seedEligible, false);
  await assert.rejects(redeem(3, "DUP", 1001), /Ya canjeaste este código/);
  assert.equal((await pool.query("SELECT used FROM codes WHERE code='DUP'")).rows[0].used, "1");

  await assert.rejects(redeem(4, "FUT", 1000), /todavía no está activo/);
  await assert.rejects(redeem(4, "OLD", 1500), /ya venció/);
  await assert.rejects(redeem(4, "OFF", 1000), /Código inválido/);
  await assert.rejects(redeem(4, "BAD CODE", 1000), /Código inválido/);

  await pool.query("INSERT INTO redemptions VALUES('DUP',4,999)");
  await assert.rejects(redeem(4, "DUP", 1000, 1), /máximo de 1 códigos por día/);

  await assert.rejects(redeem(4, "ROLL", 1000, 10, async (client, playerId, rewards) => {
    await client.query("UPDATE players SET harv=harv+$1 WHERE id=$2", [rewards.harv, playerId]);
    throw new Error("forced reward failure");
  }), /forced reward failure/);
  assert.equal(Number((await pool.query("SELECT harv FROM players WHERE id=4")).rows[0].harv), 0);
  assert.equal(Number((await pool.query("SELECT used FROM codes WHERE code='ROLL'")).rows[0].used), 0);
  assert.equal(Number((await pool.query("SELECT COUNT(*)::text AS n FROM redemptions WHERE code='ROLL'")).rows[0].n), 0);

  console.log("PostgreSQL promo-code max-use races, per-player idempotency, daily limits, eligibility and rollback tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
