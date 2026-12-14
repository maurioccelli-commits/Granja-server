import test from "node:test";
import assert from "node:assert/strict";
import {createPlayerApplicationService} from "../application/player-service.js";
import {LEGACY_PUBLIC_VIEW_KEYS} from "../application/public-state-contract.js";

const ARRAY_KEYS=new Set(["crops","plots","water","seeds","seedsF","stakes","earned","collects","animals","stock","animalDefs","niveles","achievements","milestones","events"]);
const OBJECT_KEYS=new Set(["rules","community","level","ads","accel","referidos","weather","decor","welcome","themes","farmer","daily","mods","pedidos","periodicas","racha","tutorial"]);
const makeView=()=>Object.fromEntries(LEGACY_PUBLIC_VIEW_KEYS.map(key=>[key,key==="community"?{active:0,total:0,updatedAt:0}:ARRAY_KEYS.has(key)?[]:OBJECT_KEYS.has(key)?{}:["coop","prizeM","prize","lastAd","badge"].includes(key)?null:key==="avisos"?true:0]));
test("async public renderer reads relational state in one read-only snapshot without mutating JSONB",async()=>{
 const state={harv:15,extra:{secret:"private"}},calls=[];
 const row={id:"42",telegram_user_id:"42",name:"Tester",banned:false,state:structuredClone(state),version:3,created_at:new Date(1000),updated_at:new Date(2000)};
 const query=async(sql,params)=>{
  calls.push({sql,params});
  if(/^SELECT id,telegram_user_id/.test(sql))return {rowCount:1,rows:[{...row,state:structuredClone(row.state)}]};
  if(sql==="SELECT 1 AS relational_read")return {rowCount:1,rows:[{relational_read:1}]};
  return {rowCount:0,rows:[]};
 };
 const pool={async query(sql,params){calls.push({sql,params});if(!sql.startsWith("UPDATE players SET last_seen_at"))throw new Error("Only presence may write outside the snapshot");return {rowCount:1,rows:[]};},async connect(){return {query,release(){}};}};
 let callsToRenderer=0;
 const service=createPlayerApplicationService({pool,actions:{},renderState:async(snapshot,context)=>{
  callsToRenderer++;assert.equal(snapshot.harv,15);assert.equal(context.playerId,"42");
  assert.equal(context.now,1234);assert.equal((await context.client.query("SELECT 1 AS relational_read")).rows[0].relational_read,1);
  return {...makeView(),harv:snapshot.harv,now:context.now};
 }});
 const result=await service.readState("42",{now:1234});
 assert.equal(callsToRenderer,1);assert.equal(result.harv,15);assert.equal(result.now,1234);
 assert.deepEqual(state,{harv:15,extra:{secret:"private"}});
 assert.ok(calls.some(call=>/^UPDATE players SET last_seen_at/.test(call.sql)));
 assert.ok(calls.some(call=>/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/.test(call.sql)));
 assert.equal(calls.at(-1).sql,"COMMIT");
});
