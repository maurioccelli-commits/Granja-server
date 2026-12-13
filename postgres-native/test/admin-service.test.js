import test from "node:test";
import assert from "node:assert/strict";
import {createAdminApplicationService} from "../application/admin-service.js";

function pool(){
 const calls=[];
 const client={query:async(sql,params)=>{calls.push({sql,params});return {rows:[],rowCount:1};},release:()=>calls.push({sql:"RELEASE"})};
 return {calls,connect:async()=>client,query:async(sql,params)=>{calls.push({sql,params});return sql.includes("COUNT(*)")?{rows:[{total:0}],rowCount:1}:{rows:[],rowCount:0};}};
}
test("admin application service refuses to initialize without an authorization boundary",async()=>{
 assert.throws(()=>createAdminApplicationService({pool:pool()}),/autorización administrativa/);
});
test("admin code mutations are authorized and committed in PostgreSQL transactions",async()=>{
 const db=pool(),checks=[];
 const service=createAdminApplicationService({pool:db,authorize:async({credentials,action})=>{checks.push({credentials,action});return {actor:"admin:42"};}});
 const code=await service.createCode({credentials:"valid-session",now:1_800_000_000_000,input:{code:"AUTH123",harv:10,maxUses:20}});
 assert.equal(code,"AUTH123");
 assert.deepEqual(checks,[{credentials:"valid-session",action:"codes.create"}]);
 assert.ok(db.calls.some(x=>x.sql==="BEGIN ISOLATION LEVEL READ COMMITTED"));
 assert.ok(db.calls.some(x=>x.sql.includes("INSERT INTO game_codes")));
 assert.ok(db.calls.some(x=>x.sql.includes("INSERT INTO admin_audit")&&x.params[1]==="admin:42"));
 assert.ok(db.calls.some(x=>x.sql==="COMMIT"));
});
test("denied admin requests never reach the database",async()=>{
 const db=pool(),service=createAdminApplicationService({pool:db,authorize:async()=>false});
 await assert.rejects(()=>service.codeAction({credentials:"bad",code:"AUTH123",accion:"desactivado"}),{status:403});
 assert.equal(db.calls.length,0);
});
test("admin code listing is authorized and paginated",async()=>{
 const db=pool(),service=createAdminApplicationService({pool:db,authorize:async()=> "admin:42"});
 const result=await service.listCodes({credentials:"valid",limit:1000,offset:0});
 assert.equal(result.limit,100);assert.equal(result.total,0);
 assert.ok(db.calls.some(x=>x.sql.includes("SELECT * FROM game_codes")));
});
