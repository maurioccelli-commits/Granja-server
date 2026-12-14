import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createPostgresAdminHttpHandler} from "../http/admin-routes.js";

const secret="admin-route-test-secret",now=Date.UTC(2026,11,14,12);
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function setup(env=process.env){
 const calls=[],pool={
  async query(sql,args=[]){
   calls.push({scope:"pool",sql,args});
   if(sql.includes("FROM referrals")&&sql.includes("COUNT(*)"))return {rows:[{total:1,qualified:1}]};
   if(sql.includes("FROM referrals r JOIN players"))return {rows:[{invitee_id:"77",inviter_id:"88",referred_at:now,qualified:true,invitee_name:"Invitee",invitee_extra:{lc:{h:12}},inviter_name:"Inviter"}]};   if(sql.includes("FROM alerts")&&sql.includes("COUNT(*)"))return {rows:[{total:1}]};
   if(sql.includes("FROM alerts")&&sql.includes("ORDER BY"))return {rows:[{id:"4",kind:"market",name:"Tester",player_id:"77",detail:"Risk review",ts:now}]};
   if(sql.includes("FROM admin_audit")&&sql.includes("COUNT(*)"))return {rows:[{total:2}]};
   if(sql.includes("FROM admin_audit")&&sql.includes("ORDER BY"))return {rows:[{action:"community_channel_upsert",player_id:null,detail:"{}",ts:now}]};
   if(sql.includes("FROM payment_events")&&sql.includes("COUNT(*)::int AS total"))return {rows:[{total:1}]};
   if(sql.includes("FROM payment_events")&&sql.includes("external_id AS charge_id"))return {rows:[{player_id:"77",stars:50,charge_id:"charge-1",created:now}]};
   if(sql.includes("SELECT id,name,banned AS suspendido"))return {rows:[{id:"77",name:"Tester",suspendido:false,activo:now}]};
   if(sql.includes("FROM ad_log"))return {rows:[{total:8,h24:2,ads_total:5,ads_h24:1,mon_total:3,mon_h24:1}]};
   if(sql.includes("schema_migrations WHERE version=10"))return {rowCount:1,rows:[{version:10}]};
   if(sql.includes("FROM mgr_runtime_config"))return {rowCount:1,rows:[{exchange_enabled:false,seed_conversion_enabled:false,swaps_enabled:false,updated:0,updated_by:"migration"}]};
   if(sql.includes("FROM mgr_meta_nano"))return {rowCount:1,rows:[{value:"0"}]};
   if(sql.includes("players_with_balance"))return {rowCount:1,rows:[{players_with_balance:0,ledger_entries:0,pending_withdrawals:0,wallets:0}]};
   if(sql.includes("AS players,"))return {rowCount:1,rows:[{players:2,wallets:0,wallets_pending:0,withdrawals_pending:0,ledger_entries:0}]};
   if(sql.includes("FROM mgr_daily_conversions"))return {rowCount:0,rows:[]};
   if(sql.includes("FROM mgr_wallets w")&&sql.includes("COUNT(*)"))return {rowCount:1,rows:[{total:0}]};
   if(sql.includes("FROM mgr_wallets w LEFT JOIN"))return {rowCount:0,rows:[]};
   if(sql.includes("FROM mgr_wallets")&&sql.includes("GROUP BY status"))return {rowCount:0,rows:[]};
   if(sql.includes("FROM mgr_withdrawals")&&sql.includes("COUNT(*)"))return {rowCount:1,rows:[{total:0}]};
   if(sql.includes("FROM mgr_withdrawals"))return {rowCount:0,rows:[]};
   if(sql.includes("FROM mgr_ledger l")&&sql.includes("COUNT(*)"))return {rowCount:1,rows:[{total:0}]};
   if(sql.includes("FROM mgr_ledger l LEFT JOIN"))return {rowCount:0,rows:[]};
   if(sql.includes("COUNT(*)::int AS total"))return {rows:[{total:2,activos24h:1,activos7d:2,nuevos24h:1,suspendidos:0}]};
   if(sql==="SELECT state FROM players")return {rows:[{state:{harv:200,seeds:[2,3],stakes:[1,2],animals:[{n:2},{n:1}]}},{state:{harv:50,seeds:[1],stakes:[0],animals:[{n:1}]}}]};
   if(sql.includes("FROM payment_events"))return {rows:[{pagos:1,total:"50",total24h:"50",total7d:"50"}]};
   if(sql.includes("FROM community_channels"))return {rows:[{id:"canal",title:"Canal",url:"https://t.me/canal",chat_id:"@canal",enabled:true,created:1,updated:2}]};
   if(sql.includes("FROM community_sponsors"))return {rows:[{id:"sponsor",title:"Sponsor",url:"https://t.me/app?startapp=x",enabled:true,created:1,updated:2}]};
   if(sql.includes("FROM ad_events")&&sql.includes("GROUP BY"))return {rows:[{player_id:"77",name:"Tester",videos:1,impressions:2,clicks:1,revenue:"0.004"}]};
   if(sql.includes("FROM ad_events")&&sql.includes("COUNT(*)"))return {rows:[{events:3,impressions:2,clicks:1,valued:2,non_valued:1,revenue:"0.004",nonValued:1}]};
   if(sql.includes("FROM ad_events")&&sql.includes("ORDER BY"))return {rows:[{player_id:"77",name:"Tester",ymid:"77_ticket",event_type:"impression",reward_event_type:"valued",estimated_price:"0.004",received_at:now}]};
   throw new Error("Unexpected pool query: "+sql);
  },
  async connect(){return {query:async(sql,args=[])=>{calls.push({scope:"tx",sql,args});if(sql.startsWith("SELECT state FROM players"))return {rowCount:1,rows:[{state:{harv:100,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),stakes:Array(25).fill(0),plots:Array(25).fill(null),animals:Array.from({length:5},()=>({n:0,an:[]})),extra:{}}}]};if(sql.startsWith("DELETE FROM community_channels")||sql.startsWith("UPDATE community_channels"))return {rowCount:1,rows:[{id:args[0]}]};return {rowCount:1,rows:[]};},release(){}};}
 };
 return {handler:createPostgresAdminHttpHandler({pool,secret,publicStateConfig:{crops:[{price:100},{price:200}],themes:[{id:"pradera"}],decor:[{id:"maceta"}]},adsConfig:{adsBlockId:"ads",monetagZone:"zone",monetagSecret:"secret"},env,now:()=>now}),calls};
}
function request(path,method="GET",body,authorized=true){
 const bytes=body===undefined?Buffer.alloc(0):Buffer.from(JSON.stringify(body));
 const req=Readable.from(bytes.length?[bytes]:[]);
 req.url=path;req.method=method;req.headers={...(authorized?{"x-mgr-admin-secret":secret}:{}),"content-type":"application/json","content-length":String(bytes.length)};
 return req;
}
const url=path=>new URL(path,"http://localhost");

test("admin endpoints reject missing and incorrect secrets before querying data",async()=>{
 const {handler,calls}=setup();
 for(const authorized of [false,true]){
  const req=request("/admin/stats","GET",undefined,authorized);if(authorized)req.headers["x-mgr-admin-secret"]="wrong";
  const res=response();await handler(req,res,url(req.url));assert.equal(res.status,401);
 }
 assert.equal(calls.length,0);
});

test("admin stats aggregates PostgreSQL player, economy, Stars and video data",async()=>{
 const {handler}=setup(),req=request("/admin/stats"),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);
 assert.deepEqual(body.jugadores,{total:2,activos24h:1,activos7d:2,nuevos24h:1,suspendidos:0});
 assert.deepEqual(body.economia,{cosecha:250,semillas:6,stakeadoEnCosecha:500,animales:4});
 assert.equal(body.stars.total,50);assert.equal(body.videos.total,8);assert.equal(body.videos.mon.h24,1);
});

test("admin Monetag report uses PostgreSQL ad events and preserves revenue attribution",async()=>{
 const {handler}=setup(),req=request("/admin/monetizacion"),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);
 assert.equal(body.total.revenue,0.004);assert.equal(body.total.cpm,2);
 assert.equal(body.players[0].player_id,"77");assert.equal(body.recent[0].ymid,"77_ticket");assert.equal(body.configured,true);
});

test("admin community list never exposes encrypted sponsor secret",async()=>{
 const {handler}=setup(),req=request("/admin/community"),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.equal(body.channels[0].chat_id,"@canal");
 assert.equal(body.sponsors[0].url,"https://t.me/app?startapp=x");
 assert.equal("secret_enc" in body.sponsors[0],false);
});

test("admin community writes validate input and record audit in the same PostgreSQL transaction",async()=>{
 const {handler,calls}=setup();
 const req=request("/admin/community/channel","POST",{id:"canal_nuevo",title:"Canal nuevo",url:"https://t.me/canal_nuevo",chatId:"@canal_nuevo"}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 assert.equal(calls.filter(x=>x.scope==="tx").length,4);
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO admin_audit")));
});

test("admin community toggle accepts only known tables and valid boolean values",async()=>{
 const {handler,calls}=setup();
 const good=request("/admin/community/toggle","POST",{kind:"channel",id:"canal",enabled:false}),goodRes=response();
 await handler(good,goodRes,url(good.url));assert.equal(goodRes.status,200);assert.equal(JSON.parse(goodRes.body).enabled,false);
 const bad=request("/admin/community/toggle","POST",{kind:"users",id:"canal",enabled:true}),badRes=response();
 await handler(bad,badRes,url(bad.url));assert.equal(badRes.status,400);
 assert.equal(calls.filter(x=>x.scope==="tx").length,4);
});

test("admin player search returns bounded pagination and never leaks aggregate state",async()=>{
 const {handler}=setup(),req=request("/admin/jugadores?q=test&page=1&limit=25"),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.equal(body.total,2);assert.equal(body.items[0].id,"77");assert.equal(body.items[0].suspendido,false);
});

test("admin alerts and audit history use PostgreSQL tables with independent pagination",async()=>{
 const {handler}=setup(),alerts=request("/admin/alertas?q=risk&page=1"),alertsRes=response();
 await handler(alerts,alertsRes,url(alerts.url));assert.equal(alertsRes.status,200);
 const alertBody=JSON.parse(alertsRes.body);assert.equal(alertBody.items[0].kind,"market");assert.equal(alertBody.items[0].name,"Tester");
 const log=request("/admin/registro?logPage=1&pagosPage=1"),logRes=response();
 await handler(log,logRes,url(log.url));assert.equal(logRes.status,200);
 const logBody=JSON.parse(logRes.body);assert.equal(logBody.log[0].action,"community_channel_upsert");
 assert.equal(logBody.pagos[0].charge_id,"charge-1");assert.equal(logBody.pagosPage.total,1);
});

test("admin grants seeds as excluded, harvest and water atomically with audit",async()=>{
 const {handler,calls}=setup(),req=request("/admin/dar","POST",{id:"77",qty:3,crop:0,harv:5,aguas:2,nota:"compensación"}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200,res.body);
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO game_ledger")&&x.args[2]===3));
 const seedLedger=calls.find(x=>x.sql.includes("INSERT INTO game_ledger")&&x.args[1]==="seed:0");
 assert.equal(JSON.parse(seedLedger.args[4]).eligible,false);
 assert.ok(calls.some(x=>x.sql.includes("UPDATE players SET state")));
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO admin_audit")&&x.args[1]==="player_grant"&&x.args[2]==="77"));
});

test("admin suspension, cosmetics and farmer grants are transactionally audited",async()=>{
 const {handler,calls}=setup();
 for(const [path,body] of [
  ["/admin/suspender",{id:"77",suspender:true}],
  ["/admin/cosmeticos",{id:"77",tipo:"tema",item:"pradera",accion:"dar"}],
  ["/admin/granjero",{id:"77",dias:7}],
 ]){
  const req=request(path,"POST",body),res=response();await handler(req,res,url(req.url));assert.equal(res.status,200,String(path)+": "+res.body);
 }
 const actions=calls.filter(x=>x.sql.includes("INSERT INTO admin_audit")).map(x=>x.args[1]);
 assert.ok(actions.includes("player_suspend"));assert.ok(actions.includes("player_cosmetic"));assert.ok(actions.includes("player_farmer_days"));
});

test("admin rejects invalid player IDs and impossible resource grants",async()=>{
 const {handler}=setup();
 for(const [path,body] of [
  ["/admin/dar",{id:"abc",qty:1,crop:0}],
  ["/admin/suspender",{id:"abc",suspender:true}],
  ["/admin/granjero",{id:"77",dias:0}],
 ]){
  const req=request(path,"POST",body),res=response();await handler(req,res,url(req.url));assert.equal(res.status,400,path);
 }
});

test("admin referrals reports qualified progress from PostgreSQL referral records",async()=>{
 const {handler}=setup(),req=request("/admin/referidos?q=invitee"),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200,res.body);
 const body=JSON.parse(res.body);assert.equal(body.total,1);assert.equal(body.calificados,1);
 assert.equal(body.referidos[0].invitado.id,"77");assert.equal(body.referidos[0].progreso,12);
});

test("MGR unified activation reports readiness and refuses to enable when preflight checks fail",async()=>{
 const {handler,calls}=setup({MGR_STON_POOL_ADDRESS:"invalid"});
 const status=request("/admin/mgr/activation-status"),statusRes=response();
 await handler(status,statusRes,url(status.url));assert.equal(statusRes.status,200,statusRes.body);
 const state=JSON.parse(statusRes.body);assert.equal(state.exchangeEnabled,false);assert.equal(state.seedConversionEnabled,false);assert.equal(state.readiness.ready,false);
 const enable=request("/admin/mgr/activation","POST",{enabled:true}),enableRes=response();
 await handler(enable,enableRes,url(enable.url));assert.equal(enableRes.status,409,enableRes.body);
 assert.equal(calls.some(x=>x.scope==="tx"&&x.sql.includes("UPDATE mgr_runtime_config")),false);
});
test("admin MGR status is visible but accounting, wallet proof and transactions remain disabled",async()=>{
 const {handler}=setup();
 for(const [path,expected] of [
  ["/admin/mgr/readonly-status",{transactionsEnabled:false,tokenEnabled:false,accountingSchema:1,accountingAvailable:true,playersWithBalance:0}],
  ["/admin/mgr/test-wallet-status",{transactionsEnabled:false,walletProofTestEnabled:false,walletStorage:false}],
 ]){
  const req=request(path),res=response();await handler(req,res,url(req.url));assert.equal(res.status,200,res.body);
  const body=JSON.parse(res.body);for(const [key,value] of Object.entries(expected))assert.equal(body[key],value);
 }
});

test("MGR admin dashboard and ledgers remain visible as explicit empty PostgreSQL state",async()=>{
 const {handler}=setup();
 const dashboard=request("/admin/mgr/dashboard?compact=1"),dashboardRes=response();
 await handler(dashboard,dashboardRes,url(dashboard.url));assert.equal(dashboardRes.status,200);
 const d=JSON.parse(dashboardRes.body);assert.equal(d.schemaVersion,1);assert.equal(d.migration.status,"nano_v1");assert.equal(d.accountingAvailable,true);
 assert.deepEqual(d.ledger,[]);assert.deepEqual(d.dailyConversions,[]);assert.equal(d.transactionsEnabled,false);
 for(const path of ["/admin/mgr/players","/admin/mgr/withdrawals","/admin/mgr/wallets","/admin/mgr/ledger"]){
  const req=request(path),res=response();await handler(req,res,url(req.url));assert.equal(res.status,200,path);
  assert.deepEqual(JSON.parse(res.body).items,[]);
 }
});
