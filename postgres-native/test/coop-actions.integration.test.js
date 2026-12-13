import test from "node:test";
import assert from "node:assert/strict";
import {randomInt,randomUUID} from "node:crypto";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {createPlayer,getPlayer} from "../players.js";
import {createFarmApplicationService} from "../application/farm-service.js";
import {HOUR} from "../domains/crops.js";

const NOW=Date.UTC(2026,11,13,12);
function state({harv=0,plots=[],water=0,remedies=0}={}){
 return {harv,plots,seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),collects:Array(25).fill(0),
  animals:Array.from({length:5},()=>({n:0,fu:0,pt:NOW,st:0,wa:0,an:[]})),
  extra:{ag:water,rm:remedies,wa:Array(25).fill(NOW),dc:[],dp:[],pr:[],lc:{},th:"pradera"}};
}
function publicView(value){
 return {harv:value.harv,now:NOW,rules:{},crops:[],level:{},plots:value.plots,water:[],seeds:value.seeds,seedsF:[],
  stakes:value.stakes,earned:value.earned,stakeT:0,collects:value.collects,stakeCd:0,animals:[],stock:[],
  remedios:value.extra.rm,referidos:{},animalDefs:[],niveles:[],lvPct:0,maxFeedH:24,lastAd:null,ads:{},accel:{},
  avisos:true,aguas:value.extra.ag,tutorial:{},achievements:[],milestones:[],weather:{},decor:{},welcome:{},coop:null,
  prizeM:null,badge:null,themes:{},farmer:{},daily:{},mods:{},events:[],pedidos:{},periodicas:{},racha:{},prize:null,weekEnds:0};
}
async function fixture(pool){
 const base=BigInt(Date.now())*1_000_000n+BigInt(randomInt(1,900_000)),helperId=String(base),ownerId=String(base+1n);
 const crop={c:0,rem:4*HOUR,tot:8*HOUR,lt:NOW,sa:NOW,dead:false,en:false,x:false};
 await createPlayer(pool,{id:helperId,name:"Helper",now:NOW,initialState:state({water:1,remedies:1})});
 await createPlayer(pool,{id:ownerId,name:"Owner",now:NOW,initialState:state({plots:[crop]})});
 const coop=await pool.query("INSERT INTO coops(name,name_key,owner_id,created_at) VALUES($1,$2,$3,$4) RETURNING id",["Test Coop","test coop",helperId,NOW]);
 const coopId=String(coop.rows[0].id);
 await pool.query("INSERT INTO coop_members(player_id,coop_id,joined_at) VALUES($1,$2,$3),($4,$2,$3)",[helperId,coopId,NOW,ownerId]);
 return {helperId,ownerId,coopId};
}
async function cleanup(pool,ids,coopId){
 await pool.query("DELETE FROM coop_help_log WHERE helper_id=ANY($1::bigint[]) OR owner_id=ANY($1::bigint[])",[ids]).catch(()=>{});
 await pool.query("DELETE FROM coop_members WHERE player_id=ANY($1::bigint[])",[ids]).catch(()=>{});
 if(coopId)await pool.query("DELETE FROM coops WHERE id=$1",[coopId]).catch(()=>{});
 await pool.query("DELETE FROM game_ledger WHERE player_id=ANY($1::bigint[])",[ids]).catch(()=>{});
 await pool.query("DELETE FROM player_action_requests WHERE player_id=ANY($1::bigint[])",[ids]).catch(()=>{});
 await pool.query("DELETE FROM players WHERE id=ANY($1::bigint[])",[ids]).catch(()=>{});
}
test("cooperative help locks and updates both players atomically with a single helper ledger debit",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool();let ids=[],coopId;
 try{
  await migrate(pool);const f=await fixture(pool);ids=[f.helperId,f.ownerId];coopId=f.coopId;
  const service=createFarmApplicationService({pool,beforeAction:[],afterAction:[],rng:()=>0.99,renderState:publicView});
  const result=await service.mutate({playerId:f.helperId,requestId:randomUUID(),route:"coop/ayuda",payload:{ownerId:f.ownerId,action:"regar",plot:0},now:NOW});
  assert.equal(result.result.ok,true);
  const helper=await getPlayer(pool,f.helperId),owner=await getPlayer(pool,f.ownerId);
  assert.equal(helper.state.extra.ag,0);
  assert.equal(owner.state.extra.wa[0],NOW+12*HOUR);
  const log=await pool.query("SELECT helper_id,owner_id,action,plot_index FROM coop_help_log WHERE helper_id=$1",[f.helperId]);
  assert.deepEqual(log.rows.map(row=>[String(row.helper_id),String(row.owner_id),row.action,row.plot_index]),[[f.helperId,f.ownerId,"regar",0]]);
  const ledger=await pool.query("SELECT resource,delta FROM game_ledger WHERE player_id=$1",[f.helperId]);
  assert.deepEqual(ledger.rows.map(row=>[row.resource,Number(row.delta)]),[["water",-1]]);
 }finally{if(ids.length)await cleanup(pool,ids,coopId);await pool.end();}
});
test("cooperative help rolls back both player states and help log if ledger persistence fails",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool();let ids=[],coopId;
 try{
  await migrate(pool);const f=await fixture(pool);ids=[f.helperId,f.ownerId];coopId=f.coopId;
  const service=createFarmApplicationService({pool,beforeAction:[],afterAction:[],rng:()=>0.99,renderState:publicView,recordLedger:async()=>{throw new Error("forced ledger failure");}});
  await assert.rejects(()=>service.mutate({playerId:f.helperId,requestId:randomUUID(),route:"coop/ayuda",payload:{ownerId:f.ownerId,action:"regar",plot:0},now:NOW}),/forced ledger failure/);
  const helper=await getPlayer(pool,f.helperId),owner=await getPlayer(pool,f.ownerId);
  assert.equal(helper.state.extra.ag,1);assert.equal(owner.state.extra.wa[0],NOW);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM coop_help_log WHERE helper_id=$1",[f.helperId])).rows[0].n,0);
  assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM player_action_requests WHERE player_id=$1",[f.helperId])).rows[0].n,0);
 }finally{if(ids.length)await cleanup(pool,ids,coopId);await pool.end();}
});
test("cooperative visit returns the owner farm projection without running post-action hooks",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool();let ids=[],coopId;
 try{
  await migrate(pool);const f=await fixture(pool);ids=[f.helperId,f.ownerId];coopId=f.coopId;
  let after=0;
  const service=createFarmApplicationService({pool,beforeAction:[],afterAction:[()=>{after++;}],rng:()=>0.99,renderState:publicView});
  const result=await service.mutate({playerId:f.helperId,requestId:randomUUID(),route:"coop/visita",payload:{ownerId:f.ownerId},now:NOW});
  assert.equal(result.result.ownerId,f.ownerId);assert.equal(result.result.name,"Owner");assert.equal(result.result.coop,"Test Coop");
  assert.equal(after,0);
 }finally{if(ids.length)await cleanup(pool,ids,coopId);await pool.end();}
});
