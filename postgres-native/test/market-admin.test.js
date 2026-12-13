import test from "node:test";
import assert from "node:assert/strict";
import {createMarketApplicationService} from "../application/market-service.js";

function fakePool(){
 const calls=[];
 const client={query:async(sql,params)=>{calls.push({sql,params,scope:"tx"});if(sql.includes("SELECT id FROM players"))return {rows:[{id:"123"}],rowCount:1};return {rows:[{id:1}],rowCount:1};},release:()=>{}};
 return {calls,connect:async()=>client,query:async(sql,params)=>{calls.push({sql,params,scope:"pool"});return {rows:[],rowCount:0};}};
}
test("market admin is fail-closed unless an explicit authorization callback approves",async()=>{
 const pool=fakePool(),market=createMarketApplicationService({pool,active:true});
 await assert.rejects(()=>market.adminSnapshot({actorId:"1"}),{status:403});
 await assert.rejects(()=>market.setRestriction({actorId:"1",playerId:"123",durationHours:24,reason:"Abuse report confirmed"}),{status:403});
 assert.ok(pool.calls.some(x=>x.sql==="ROLLBACK"));
});
test("market restriction durations and reasons are validated before persistence",async()=>{
 const pool=fakePool(),market=createMarketApplicationService({pool,active:true,authorizeAdmin:async()=>true});
 await assert.rejects(()=>market.setRestriction({actorId:"1",playerId:"123",durationHours:2,reason:"A sufficiently long reason"}),/duración inválidos/);
 await assert.rejects(()=>market.setRestriction({actorId:"1",playerId:"123",durationHours:24,reason:"short"}),/al menos 10 caracteres/);
 assert.equal(pool.calls.length,0);
});
test("authorized market restrictions write history and immutable admin audit",async()=>{
 const pool=fakePool(),market=createMarketApplicationService({pool,active:true,authorizeAdmin:async({action})=>action==="market.restrict"});
 const result=await market.setRestriction({actorId:"999",playerId:"123",durationHours:6,reason:"Comercio coordinado sospechoso",now:1_800_000_000_000});
 assert.equal(result.ok,true);assert.equal(result.restriction.expires_at,1_800_021_600_000);
 assert.ok(pool.calls.some(x=>x.sql.includes("INSERT INTO market_restrictions")));
 assert.ok(pool.calls.some(x=>x.sql.includes("INSERT INTO market_restriction_log")));
 assert.ok(pool.calls.some(x=>x.sql.includes("INSERT INTO admin_audit")));
});
test("risk review rejects invalid status and notes without changing stored risk data",async()=>{
 const pool=fakePool(),market=createMarketApplicationService({pool,active:true,authorizeAdmin:async()=>true});
 await assert.rejects(()=>market.reviewRisk({actorId:"999",id:1,status:"delete"}),/Datos de revisión inválidos/);
 assert.equal(pool.calls.length,0);
});
