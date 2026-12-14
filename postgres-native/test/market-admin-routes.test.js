import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createPostgresAdminHttpHandler} from "../http/admin-routes.js";

const secret="market-admin-route-secret",now=1_800_000_000_000;
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function request(path,method="GET",body,authorized=true){
 const bytes=body===undefined?Buffer.alloc(0):Buffer.from(JSON.stringify(body));
 const req=Readable.from(bytes.length?[bytes]:[]);
 req.url=path;req.method=method;req.headers={...(authorized?{"x-mgr-admin-secret":secret}:{}),"content-type":"application/json","content-length":String(bytes.length)};
 return req;
}
function setup(){
 const calls=[],snapshot={listings:[{id:1}],ledger:[],active:1,reviews:[],risks:[{id:4,kind:"repeat_trade",status:"open"}],restrictions:[],abuse:[],notes:[],decisions:[{id:2,decision:"warning"}],generatedAt:now};
 const service={
  async adminMercado(args){calls.push(["snapshot",args]);return snapshot;},
  async adminRestringirMercado(args){calls.push(["restrict",args]);return {ok:true,restriction:{player_id:String(args.playerId)}};},
  async adminLevantarRestriccionMercado(args){calls.push(["lift",args]);return {ok:true};},
  async adminRevisarRiesgoMercado(args){calls.push(["risk",args]);return {ok:true};},
  async adminNotaMercado(args){calls.push(["note",args]);return {id:8};},
  async adminDecisionMercado(args){calls.push(["decision",args]);return {id:9};},
 };
 const pool={async query(sql,args=[]){calls.push(["query",sql,args]);if(sql.includes("COUNT(DISTINCT player_id)"))return {rows:[{total:5,players:2}]};if(sql.includes("FROM market_abuse_events"))return {rows:[{player_id:"7",route:"comprar",reason:"rate_limit",occurred:now}]};if(sql.includes("FROM players WHERE id=$1"))return {rows:[{id:"7",name:"Tester",banned:false}]};if(sql.includes("FROM market_player_notes"))return {rows:[]};if(sql.includes("FROM market_admin_decisions"))return {rows:[]};if(sql.includes("FROM market_restrictions"))return {rows:[]};if(sql.includes("FROM market_ledger"))return {rows:[]};return {rows:[],rowCount:0};}};
 const handler=createPostgresAdminHttpHandler({pool,service,secret,now:()=>now});
 return {handler,calls,snapshot};
}
async function call(handler,path,method="GET",body,authorized=true){
 const req=request(path,method,body,authorized),res=response();await handler(req,res,new URL(path,"http://localhost"));return {res,body:res.body?JSON.parse(res.body):null};
}
test("market admin overview and moderation reads are served by the PostgreSQL service",async()=>{
 const {handler,snapshot}=setup();
 const overview=await call(handler,"/admin/mercado");
 assert.equal(overview.res.status,200);assert.deepEqual(overview.body,snapshot);
 const risk=await call(handler,"/admin/mercado/riesgo");
 assert.equal(risk.res.status,200);assert.equal(risk.body.events[0].id,4);
 const decisions=await call(handler,"/admin/mercado/decisiones");
 assert.equal(decisions.res.status,200);assert.equal(decisions.body.decisions[0].id,2);
});
test("market abuse report reads PostgreSQL abuse events and 30-day totals",async()=>{
 const {handler}=setup(),result=await call(handler,"/admin/mercado/abuso");
 assert.equal(result.res.status,200);assert.equal(result.body.events.length,1);assert.equal(result.body.totals.total,5);assert.equal(result.body.retentionDays,30);
});
test("market restriction, risk review, notes and decisions delegate to audited services",async()=>{
 const {handler,calls}=setup();
 const restriction=await call(handler,"/admin/mercado/restringir","POST",{playerId:7,durationHours:24,reason:"Repeated abusive market behavior"});
 assert.equal(restriction.res.status,200);
 const lift=await call(handler,"/admin/mercado/restriccion/levantar","POST",{playerId:7});
 assert.equal(lift.res.status,200);
 const risk=await call(handler,"/admin/mercado/riesgo/revisar","POST",{id:4,status:"reviewed",note:"Reviewed evidence"});
 assert.equal(risk.res.status,200);
 const note=await call(handler,"/admin/mercado/jugador/nota","POST",{playerId:7,note:"Manual investigation note"});
 assert.equal(note.res.status,201);
 const decision=await call(handler,"/admin/mercado/jugador/decision","POST",{playerId:7,decision:"warning",rationale:"Evidence supports a documented warning"});
 assert.equal(decision.res.status,201);
 assert.deepEqual(calls.filter(x=>["restrict","lift","risk","note","decision"].includes(x[0])).map(x=>x[0]),["restrict","lift","risk","note","decision"]);
});
test("market admin endpoints reject requests without the secret",async()=>{
 const {handler,calls}=setup(),result=await call(handler,"/admin/mercado","GET",undefined,false);
 assert.equal(result.res.status,401);assert.equal(calls.length,0);
});
