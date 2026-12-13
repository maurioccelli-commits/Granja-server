import test from "node:test";
import assert from "node:assert/strict";
import { createPool } from "../db.js";
import { migrate } from "../migrate.js";

test("all versioned migrations apply cleanly and are repeatable", {skip:!process.env.DATABASE_URL}, async()=>{
 const pool=createPool();
 try{
  await migrate(pool);
  await migrate(pool);
  const versions=await pool.query("SELECT version FROM schema_migrations ORDER BY version");
  assert.deepEqual(versions.rows.map(x=>Number(x.version)),[1,2,3]);
  const required=[
   "players","player_action_requests","game_ledger","job_leases","outbox",
   "referrals","weekly_scores","monthly_scores","coops","coop_members","coop_help_log",
   "game_codes","code_redemptions","game_events","farm_activity","ad_events","payment_events",
   "admin_audit","alerts","community_channels","community_sponsors","community_claims",
   "market_listings","market_ledger","market_requests","market_reviews","market_rate_limits",
   "market_abuse_events","market_risk_events","market_restrictions","market_restriction_log",
   "market_player_notes","market_admin_decisions"
  ];
  const found=await pool.query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema()");
  const names=new Set(found.rows.map(x=>x.tablename));
  assert.deepEqual(required.filter(x=>!names.has(x)),[]);
  const fk=await pool.query("SELECT COUNT(*)::int AS n FROM pg_constraint WHERE contype='f'");
  assert.ok(fk.rows[0].n>=20);
 }finally{await pool.end();}
});
