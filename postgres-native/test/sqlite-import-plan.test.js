import test from "node:test";
import assert from "node:assert/strict";
import {prepareLegacyImportPlan} from "../scripts/sqlite-import-plan.js";

const zero=()=>Array(25).fill(0);
function player(id=1){return {
 id,name:"Jugador",created:100,last_seen:0,banned:0,harv:10,seed:0,stake:0,stake_t:100,
 stake_earned:0,seeds:JSON.stringify(zero()),stakes:JSON.stringify(zero()),earned:JSON.stringify(zero()),
 plots:"[]",collects:null,collect_t:0,animals:null,extra:"{}",nt_at:0,
};}
function source(overrides={}){
 return [
  {table:"players",rows:[player()]},
  {table:"codes",rows:[{code:"ABC",rewards:'{"harv":10}',max_uses:5,used:1,starts:0,ends:0,status:"off",note:"",created:100,posted:1,seed_eligible:0}]},
  {table:"redemptions",rows:[{code:"ABC",player_id:1,ts:110}]},
  {table:"referrals",rows:[]},
  {table:"ad_log",rows:[{player_id:1,ts:120,prov:null}]},
  {table:"monetag_tickets",rows:[{ymid:"1_abc",player_id:1,tipo:"semillas",plot:null,created_at:100,expires_at:200,status:"pending",rewarded_at:null}]},
  {table:"monetag_rewards",rows:[]},
  {table:"monetag_events",rows:[]},
  ...overrides.extraTables||[],
 ];
}
test("builds a read-only plan and excludes user-confirmed test subsystems",()=>{
 const plan=prepareLegacyImportPlan(source(),{source:"fixture.sqlite"});
 assert.equal(plan.writesPerformed,false);
 assert.equal(plan.playerCount,1);
 assert.equal(plan.operationalCounts.game_codes,1);
 assert.equal(plan.operationalCounts.ad_tickets,1);
 assert.equal(plan.excludedCounts.coops,0);
 assert.equal(plan.excludedCounts.payments,0);
 assert.equal(plan.excludedCounts.market_listings,0);
 assert.equal(plan.excludedCounts.mgr_ledger,0);
});
test("blocks operational rows with missing player references",()=>{
 const bad=source();
 bad.find(x=>x.table==="ad_log").rows[0].player_id=999;
 assert.throws(()=>prepareLegacyImportPlan(bad),/Referencia de jugador inexistente/);
});
test("blocks orphaned reward guards and code redemptions",()=>{
 const badReward=source();
 badReward.find(x=>x.table==="monetag_rewards").rows.push({ymid:"missing",player_id:1,rewarded_at:200});
 assert.throws(()=>prepareLegacyImportPlan(badReward),/ticket padre/);
 const badCode=source();
 badCode.find(x=>x.table==="redemptions").rows[0].code="MISSING";
 assert.throws(()=>prepareLegacyImportPlan(badCode),/código padre/);
});
