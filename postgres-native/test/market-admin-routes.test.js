import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createPostgresAdminHttpHandler} from "../http/admin-routes.js";

function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function request(path,method="GET",body){
 const bytes=body===undefined?Buffer.alloc(0):Buffer.from(JSON.stringify(body));
 const req=Readable.from(bytes.length?[bytes]:[]);
 req.url=path;req.method=method;req.headers={"x-mgr-admin-secret":"market-admin-route-secret","content-type":"application/json","content-length":String(bytes.length)};
 return req;
}
const snapshot={listings:[],ledger:[],active:0,reviews:[],risks:[],restrictions:[],abuse:[],notes:[],decisions:[],generatedAt:1};
test("PostgreSQL market admin endpoints are authorized and read current PostgreSQL records",async()=>{
 const calls=[];
 const pool={async query(sql){calls.push(sql);return {rows:[],rowCount:0};}};
 const service={
  marketEnabled:true,
  async adminMercado(){return snapshot;},
  async adminNotaMercado(){return {ok:true,id:1};},
  async adminDecisionMercado(){return {ok:true,id:2};},
  async adminRevisarRiesgoMercado(){return {ok:true};},
  async adminRestringirMercado(){return {ok:true};},
  async adminLevantarRestriccionMercado(){return {ok:true,cleared:true};},
 };
 const handler=createPostgresAdminHttpHandler({pool,service,secret:"market-admin-route-secret"});
 for(const path of ["/admin/mercado","/admin/mercado/riesgo","/admin/mercado/decisiones","/admin/mercado/abuso","/admin/mercado/restricciones","/admin/mercado/jugador?id=123"]){
  const req=request(path),res=response();
  await handler(req,res,new URL(path,"http://localhost"));
  assert.notEqual(res.status,401,path);
 }
 const dashboard=response();await handler(request("/admin/mercado"),dashboard,new URL("/admin/mercado","http://localhost"));
 assert.equal(dashboard.status,200);assert.deepEqual(JSON.parse(dashboard.body),snapshot);
 const abuse=response();await handler(request("/admin/mercado/abuso"),abuse,new URL("/admin/mercado/abuso","http://localhost"));
 assert.equal(abuse.status,200);assert.deepEqual(JSON.parse(abuse.body).events,[]);
 const restrictions=response();await handler(request("/admin/mercado/restricciones"),restrictions,new URL("/admin/mercado/restricciones","http://localhost"));
 assert.equal(restrictions.status,200);assert.deepEqual(JSON.parse(restrictions.body),{active:[],history:[]});
 assert.ok(calls.some(sql=>sql.includes("request_abuse_events")));
 assert.ok(calls.some(sql=>sql.includes("market_restriction_log")));
});
test("market admin mutations stay protected by the admin secret",async()=>{
 const pool={async query(){throw new Error("must not query");}};
 const service={};
 const handler=createPostgresAdminHttpHandler({pool,service,secret:"market-admin-route-secret"});
 const req=Readable.from([]);req.url="/admin/mercado/restringir";req.method="POST";req.headers={};
 const res=response();await handler(req,res,new URL(req.url,"http://localhost"));
 assert.equal(res.status,401);
});

test("excluded market admin module fails closed when market is disabled",async()=>{
 const pool={async query(){throw new Error("disabled market must not query");}};
 const service={marketEnabled:false};
 const handler=createPostgresAdminHttpHandler({pool,service,secret:"market-admin-route-secret"});
 const res=response();
 await handler(request("/admin/mercado"),res,new URL("/admin/mercado","http://localhost"));
 assert.equal(res.status,503);
 assert.match(JSON.parse(res.body).error,/no está habilitada/);
});
