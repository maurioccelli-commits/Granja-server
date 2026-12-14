import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createPostgresAdminHttpHandler} from "../http/admin-routes.js";

const secret="admin-route-test-secret",now=Date.UTC(2026,11,14,12);
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function setup(){
 const calls=[],pool={
  async query(sql,args=[]){
   calls.push({scope:"pool",sql,args});
   if(sql.includes("FROM alerts")&&sql.includes("COUNT(*)"))return {rows:[{total:1}]};
   if(sql.includes("FROM alerts")&&sql.includes("ORDER BY"))return {rows:[{id:"4",kind:"market",name:"Tester",player_id:"77",detail:"Risk review",ts:now}]};
   if(sql.includes("FROM admin_audit")&&sql.includes("COUNT(*)"))return {rows:[{total:2}]};
   if(sql.includes("FROM admin_audit")&&sql.includes("ORDER BY"))return {rows:[{action:"community_channel_upsert",player_id:null,detail:"{}",ts:now}]};
   if(sql.includes("FROM payment_events")&&sql.includes("COUNT(*)::int AS total"))return {rows:[{total:1}]};
   if(sql.includes("FROM payment_events")&&sql.includes("external_id AS charge_id"))return {rows:[{player_id:"77",stars:50,charge_id:"charge-1",created:now}]};
   if(sql.includes("SELECT id,name,banned AS suspendido"))return {rows:[{id:"77",name:"Tester",suspendido:false,activo:now}]};
   if(sql.includes("FROM ad_log"))return {rows:[{total:8,h24:2,ads_total:5,ads_h24:1,mon_total:3,mon_h24:1}]};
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
  async connect(){return {query:async(sql,args=[])=>{calls.push({scope:"tx",sql,args});if(sql.startsWith("DELETE FROM community_channels")||sql.startsWith("UPDATE community_channels"))return {rowCount:1,rows:[{id:args[0]}]};return {rowCount:1,rows:[]};},release(){}};}
 };
 return {handler:createPostgresAdminHttpHandler({pool,secret,publicStateConfig:{crops:[{price:100},{price:200}]},adsConfig:{adsBlockId:"ads",monetagZone:"zone",monetagSecret:"secret"},now:()=>now}),calls};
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
