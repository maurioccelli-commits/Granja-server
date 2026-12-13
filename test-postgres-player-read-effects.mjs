import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import {
  addPgWeeklyAndMonthlyScore,
  completePgReferral,
  getPgReferralView,
  getPgAdState,
  syncPgEvents,
  getPgEventsForModifiers,
  getPgCooperativeView,
  getPgRedemptionCount,
  getPgPodium,
  getPgPrizeForPlayer,
} from "./lib/postgres-player-read-effects.js";
import { withPgTransaction } from "./lib/postgres-transaction.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");
const admin = new pg.Pool({ connectionString, max: 12 });
const schema = `granja_player_effects_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 12, options: `-c search_path=${schema}` });

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`
    CREATE TABLE "${schema}".players(id BIGINT PRIMARY KEY,name TEXT,banned BIGINT NOT NULL DEFAULT 0);
    CREATE TABLE "${schema}".weekly(week BIGINT NOT NULL,player_id BIGINT NOT NULL,score DOUBLE PRECISION NOT NULL,PRIMARY KEY(week,player_id));
    CREATE TABLE "${schema}".monthly(month BIGINT NOT NULL,player_id BIGINT NOT NULL,score DOUBLE PRECISION NOT NULL,PRIMARY KEY(month,player_id));
    CREATE TABLE "${schema}".referrals(invitee BIGINT PRIMARY KEY,inviter BIGINT NOT NULL,ts BIGINT NOT NULL,done BIGINT NOT NULL DEFAULT 0);
    CREATE TABLE "${schema}".redemptions(id BIGINT PRIMARY KEY,player_id BIGINT NOT NULL);
    CREATE TABLE "${schema}".ad_log(player_id BIGINT NOT NULL,ts BIGINT NOT NULL,prov TEXT);
    CREATE TABLE "${schema}".events(id BIGINT PRIMARY KEY,type TEXT NOT NULL,params TEXT,dur BIGINT NOT NULL,starts BIGINT NOT NULL,rem BIGINT NOT NULL,ends BIGINT NOT NULL,updated BIGINT NOT NULL,status TEXT NOT NULL);
    CREATE TABLE "${schema}".coops(id BIGINT PRIMARY KEY,name TEXT NOT NULL,owner BIGINT NOT NULL);
    CREATE TABLE "${schema}".coop_members(player_id BIGINT PRIMARY KEY,coop_id BIGINT NOT NULL,joined BIGINT NOT NULL);
  `);
  await admin.query(`INSERT INTO "${schema}".players VALUES(1,'Uno',0),(2,'Dos',0),(3,'Banned',1),(4,'Cuatro',0),(5,'Cinco',0)`);
  await admin.query(`INSERT INTO "${schema}".referrals VALUES(2,1,100,0)`);

  // Concurrent farm harvests must add weekly/monthly points without lost updates.
  await Promise.all(Array.from({ length: 30 }, (_, i) =>
    withPgTransaction(pool, (client) => addPgWeeklyAndMonthlyScore(client, {
      playerId: 1, points: 2, week: 300, month: 40,
    })),
  ));
  let scores = await pool.query("SELECT week,score FROM weekly WHERE player_id=1");
  assert.equal(Number(scores.rows[0].score), 60);
  scores = await pool.query("SELECT month,score FROM monthly WHERE player_id=1");
  assert.equal(Number(scores.rows[0].score), 60);
  assert.equal(await addPgWeeklyAndMonthlyScore(pool, { playerId: 1, points: 0, week: 300, month: 40 }), false);
  await pool.query("INSERT INTO weekly VALUES(300,4,50),(300,5,50),(300,3,100)");
  const podium = await getPgPodium(pool, { period: "weekly", value: 300 });
  assert.deepEqual(podium, [1, 4, 5], "banned players are excluded and ties use player ID");
  const weeklyPrize = await getPgPrizeForPlayer(pool, {
    playerId: 4, period: "weekly", currentPeriod: 301, claimedThrough: 299,
    window: 4, prizes: [100, 50, 25],
  });
  assert.deepEqual(weeklyPrize, { week: 300, rank: 2, harv: 50 });
  const monthlyPrize = await getPgPrizeForPlayer(pool, {
    playerId: 1, period: "monthly", currentPeriod: 41, claimedThrough: 39,
    window: 2, prizes: [200, 100, 50],
  });
  assert.deepEqual(monthlyPrize, { month: 40, rank: 1, harv: 200 });
  await pool.query("INSERT INTO redemptions VALUES(1,1),(2,1),(3,2)");
  assert.equal(await getPgRedemptionCount(pool, 1), 2);

  assert.equal(await completePgReferral(pool, { invitee: 2, eligible: false }), false);
  assert.equal(await completePgReferral(pool, { invitee: 2, eligible: true }), true);
  assert.equal(await completePgReferral(pool, { invitee: 2, eligible: true }), false);
  const referral = await getPgReferralView(pool, {
    playerId: 1, enabled: true, appLink: "https://example.test/app", meta: 5,
    max: 10, porAmigo: 2, hitos: [{ n: 1, r: 10 }], invitado: null,
    progress: 0, claimed: [], created: 1900, now: 2000, newWindowHours: 1,
  });
  assert.equal(referral.invitados, 1);
  assert.equal(referral.calificados, 1);
  assert.equal(referral.pendientes, 1);
  assert.equal(referral.link, "https://example.test/app?startapp=r_1");
  assert.equal(referral.puede, true);

  const now = 2_000_000_000;
  await pool.query(
    "INSERT INTO ad_log(player_id,ts,prov) VALUES(1,$1,NULL),(1,$2,'adsgram'),(1,$3,'monetag')",
    [now - 1000, now - 2000, now - 3000],
  );
  const adsgram = await getPgAdState(pool, {
    playerId: 1, provider: "adsgram", now, dailyLimit: 10, hourlyLimit: 5, cooldownSec: 30,
  });
  assert.deepEqual(adsgram, { leftDay: 8, leftHour: 3, left: 3, cool: 29 });
  const monetag = await getPgAdState(pool, {
    playerId: 1, provider: "monetag", now, dailyLimit: 4, hourlyLimit: 2, cooldownSec: 30,
  });
  assert.deepEqual(monetag, { leftDay: 3, leftHour: 1, left: 1, cool: 29 });

  await pool.query(
    `INSERT INTO events VALUES
      (1,'crecimiento','{"mult":2}',3600000,1000,3600000,0,0,'scheduled'),
      (2,'cosecha_x','{"mult":1.5}',3600000,0,0,1000,0,'active')`,
  );
  await syncPgEvents(pool, 1500);
  let events = await getPgEventsForModifiers(pool, { now: 1500 });
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "crecimiento");
  assert.deepEqual(events[0].params, { mult: 2 });
  events = await getPgEventsForModifiers(pool, { now: 1500, historicalAt: 500 });
  assert.equal(events.some((event) => event.type === "cosecha_x"), true);

  await pool.query("INSERT INTO coops VALUES(9,'Cooperativa',1)");
  await pool.query("INSERT INTO coop_members VALUES(1,9,1000),(2,9,2000)");
  await pool.query("INSERT INTO weekly VALUES(300,2,12)");
  const coop = await getPgCooperativeView(pool, {
    playerId: 1, week: 300, maxMembers: 20, goal: 10, reward: 5,
    minDays: 0, now: 3000, claimed: false, weekEnds: 5000,
  });
  assert.equal(coop.id, 9);
  assert.equal(coop.owner, true);
  assert.equal(coop.members, 2);
  assert.equal(coop.score, 72);
  assert.equal(coop.canClaim, true);
  assert.equal(coop.list[0].id, 1);
  assert.equal(coop.weekEnds, 5000);

  console.log("PostgreSQL player scores, referrals, ad limits, event state and cooperative view tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
