import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { claimCooperativeWeeklyReward } from "./lib/postgres-coop-rewards.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL real");

const admin = new pg.Pool({ connectionString, max: 8 });
const schema = `granja_coop_reward_${randomUUID().replaceAll("-", "")}`;
const pool = new pg.Pool({ connectionString, max: 8, options: `-c search_path=${schema}` });

try {
  await admin.query(`CREATE SCHEMA "${schema}"`);
  await admin.query(`CREATE TABLE "${schema}".players(id BIGINT PRIMARY KEY,harv DOUBLE PRECISION NOT NULL,extra TEXT NOT NULL)`);
  await admin.query(`CREATE TABLE "${schema}".coops(id BIGINT PRIMARY KEY)`);
  await admin.query(`CREATE TABLE "${schema}".coop_members(player_id BIGINT PRIMARY KEY,coop_id BIGINT NOT NULL,joined BIGINT NOT NULL)`);
  await admin.query(`CREATE TABLE "${schema}".weekly(week BIGINT NOT NULL,player_id BIGINT NOT NULL,score DOUBLE PRECISION NOT NULL,PRIMARY KEY(week,player_id))`);
  await admin.query(`INSERT INTO "${schema}".players VALUES (1,100,'{"ag":2,"rm":1}'),(2,50,'{}'),(3,0,'{}')`);
  await admin.query(`INSERT INTO "${schema}".coops VALUES (10)`);
  await admin.query(`INSERT INTO "${schema}".coop_members VALUES (1,10,100),(2,10,100),(3,10,999999999)`);
  await admin.query(`INSERT INTO "${schema}".weekly VALUES (12,1,6000),(12,2,4000)`);

  const args = { playerId:1, week:12, now:100+86_400_000, goal:10_000, minDaysMs:86_400_000, reward:{harv:500,aguas:3,remedios:1} };
  const claims = await Promise.allSettled([
    claimCooperativeWeeklyReward(pool,args),
    claimCooperativeWeeklyReward(pool,args),
  ]);
  assert.equal(claims.filter((x)=>x.status==="fulfilled").length,1);
  assert.equal(claims.filter((x)=>x.status==="rejected").length,1);
  assert.match(claims.find((x)=>x.status==="rejected").reason.message,/Ya cobraste/);

  const player = await pool.query("SELECT harv,extra::jsonb AS extra FROM players WHERE id=1");
  assert.equal(Number(player.rows[0].harv),600);
  assert.equal(Number(player.rows[0].extra.ag),5);
  assert.equal(Number(player.rows[0].extra.rm),2);
  assert.equal(Number(player.rows[0].extra.cw),12);

  await assert.rejects(
    claimCooperativeWeeklyReward(pool,{playerId:2,week:12,now:100+86_400_000,goal:10_001,minDaysMs:86_400_000}),
    /Todavía no alcanzaron la meta/,
  );
  await assert.rejects(
    claimCooperativeWeeklyReward(pool,{playerId:3,week:12,now:100+86_400_000,goal:1,minDaysMs:86_400_000}),
    /al menos un día/,
  );
  const unchanged = await pool.query("SELECT harv FROM players WHERE id=2");
  assert.equal(Number(unchanged.rows[0].harv),50);

  console.log("PostgreSQL cooperative weekly reward idempotency and eligibility tests: OK");
} finally {
  await pool.end();
  await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await admin.end();
}
