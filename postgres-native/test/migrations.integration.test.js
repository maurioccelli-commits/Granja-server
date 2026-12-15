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
  assert.deepEqual(versions.rows.map(x=>Number(x.version)),[1,2,3,4,5,6,7,8,9,10,11,12]);
  const required=[
   "players","player_action_requests","game_ledger","job_leases","outbox",
   "referrals","weekly_scores","monthly_scores","coops","coop_members","coop_help_log",
   "game_codes","code_redemptions","code_failures","game_events","farm_activity","ad_events","payment_events",
   "admin_audit","alerts","ad_tickets","ad_rewards","ad_log","community_channels","community_sponsors","community_claims",
   "market_listings","market_ledger","market_requests","market_reviews","request_rate_limits",
   "request_abuse_events","market_risk_events","market_restrictions","market_restriction_log",
   "market_player_notes","market_admin_decisions","app_settings"
  ];
  const found=await pool.query("SELECT tablename FROM pg_tables WHERE schemaname=current_schema()");
  const names=new Set(found.rows.map(x=>x.tablename));
  assert.deepEqual(required.filter(x=>!names.has(x)),[]);
  assert.equal(names.has("market_rate_limits"),false);
  assert.equal(names.has("market_abuse_events"),false);
  const fk=await pool.query("SELECT COUNT(*)::int AS n FROM pg_constraint WHERE contype='f'");
  assert.ok(fk.rows[0].n>=20);
  const ledgerCheck=await pool.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='market_ledger'::regclass AND contype='c'");
  assert.ok(ledgerCheck.rows.some(x=>x.def.includes("published") && x.def.includes("purchase") && x.def.includes("cancelled") && x.def.includes("expired")));
  const requestType=await pool.query("SELECT data_type FROM information_schema.columns WHERE table_name='market_requests' AND column_name='request_id'");
  assert.equal(requestType.rows[0]?.data_type,"text");
  const codeStatus=await pool.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid='game_codes'::regclass AND conname='game_codes_status_allowed'");
  assert.ok(codeStatus.rows[0]?.def.includes("'off'"));
  const monetagPlayerNull=await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name='ad_events' AND column_name='player_id'");
  assert.equal(monetagPlayerNull.rows[0]?.is_nullable,"YES");
  const hubSellerNull=await pool.query("SELECT is_nullable FROM information_schema.columns WHERE table_name='market_risk_events' AND column_name='seller_id'");
  assert.equal(hubSellerNull.rows[0]?.is_nullable,"YES");
  const riskUnique=await pool.query("SELECT indexdef FROM pg_indexes WHERE tablename='market_risk_events' AND indexname='market_risk_pair_window_unique_idx'");
  assert.match(riskUnique.rows[0]?.indexdef||"",/NULLS NOT DISTINCT/);
 }finally{await pool.end();}
});
