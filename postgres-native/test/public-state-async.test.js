import test from "node:test";
import assert from "node:assert/strict";
import { createPlayerApplicationService } from "../application/player-service.js";
import { LEGACY_PUBLIC_VIEW_KEYS } from "../application/public-state-contract.js";

const ARRAY_KEYS=new Set(["crops","plots","water","seeds","seedsF","stakes","earned","collects","animals","stock","animalDefs","niveles","achievements","milestones","events"]);
const OBJECT_KEYS=new Set(["rules","level","ads","accel","referidos","weather","decor","welcome","themes","farmer","daily","mods","pedidos","periodicas","racha","tutorial"]);
const makeView=()=>Object.fromEntries(LEGACY_PUBLIC_VIEW_KEYS.map(key=>[key,ARRAY_KEYS.has(key)?[]:OBJECT_KEYS.has(key)?{}:["coop","prizeM","prize","lastAd","badge"].includes(key)?null:key==="avisos"?true:0]));
test("async public renderer can load relational state without mutating JSONB",async()=>{
 const state={harv:15,extra:{secret:"private"}};
 const pool={async query(){return {rowCount:1,rows:[{id:"42",telegram_user_id:"42",name:"Tester",banned:false,state:structuredClone(state),version:3,created_at:new Date(1000),updated_at:new Date(2000)}]};}};
 let calls=0;
 const service=createPlayerApplicationService({pool,actions:{},renderState:async(snapshot,context)=>{
  calls++;assert.equal(snapshot.harv,15);assert.equal(context.playerId,"42");
  await Promise.resolve();
  return {...makeView(),harv:snapshot.harv,now:context.now};
 }});
 const result=await service.readState("42",{now:1234});
 assert.equal(calls,1);assert.equal(result.harv,15);assert.equal(result.now,1234);
 assert.deepEqual(state,{harv:15,extra:{secret:"private"}});
});
