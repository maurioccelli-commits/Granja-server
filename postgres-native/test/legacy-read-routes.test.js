import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {Readable} from "node:stream";
import {createLegacyReadHttpHandler} from "../http/legacy-read-routes.js";

const token="legacy-read-test",now=Date.UTC(2026,11,14,12);
function initData(){
 const params=new URLSearchParams({auth_date:String(now/1000),user:JSON.stringify({id:123456789,first_name:"Test",last_name:"Player"})});
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));
 return params.toString();
}
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function setup(){
 const calls=[];
 const pool={query:async(sql,args=[])=>{
  calls.push({sql,args});
  if(sql.includes("SELECT id,banned FROM players"))return {rows:[{id:"77",banned:false}]};
  if(sql.includes("FROM farm_activity"))return {rows:[{id:"25",event_type:"cosecha",description:"Cosechaste trigo",created:now-1000}]};
  if(sql.includes("SELECT chat_id FROM community_channels"))return {rowCount:1,rows:[{chat_id:"@test_channel"}]};
  if(sql.includes("SELECT url FROM community_sponsors"))return {rowCount:1,rows:[{url:"https://t.me/app?startapp=promo"}]};
  if(sql.includes("FROM community_channels"))return {rows:[{id:"canal",title:"Canal",url:"https://t.me/test"}]};
  if(sql.includes("FROM community_sponsors"))return {rows:[{id:"sponsor",title:"Patrocinador"}]};
  if(sql.includes("FROM community_claims"))return {rows:[{kind:"channel",item_id:"canal"}]};
  throw new Error("Unexpected query: "+sql);
 }};
 const service={mutate:async args=>{calls.push({lifecycle:args});return {result:{ok:true}};},readState:async(playerId,opts)=>({playerId,now:opts.now,plots:[]}),rankingView:async(playerId,at)=>{calls.push({rankingView:{playerId,at}});return {weekly:{top:[],me:null},monthly:{top:[],me:null},staked:{top:[],me:null}};}};
 return {handler:createLegacyReadHttpHandler({pool,service,botToken:token,fetchImpl:async(_url,options)=>({ok:true,json:async()=>({ok:true,result:{status:"member"}})}),now:()=>now}),calls};
}
const url=path=>new URL(path,"http://localhost");
function req(path,method="GET",auth=true,body){
 const bytes=body===undefined?Buffer.alloc(0):Buffer.from(JSON.stringify(body));
 const request=Readable.from(bytes.length?[bytes]:[]);
 request.url=path;request.method=method;request.headers={...(auth?{"x-telegram-init-data":initData()}:{}),"content-type":"application/json","content-length":String(bytes.length)};
 return request;
}

test("GET /api/mi-granja runs lifecycle and returns legacy cursor pagination",async()=>{
 const {handler,calls}=setup(),request=req("/api/mi-granja?date=2026-12-14&before=40"),res=response();
 assert.equal(await handler(request,res,url(request.url)),true);
 assert.equal(res.status,200);
 const body=JSON.parse(res.body);
 assert.equal(body.items.length,1);assert.equal(body.items[0].event_type,"cosecha");
 assert.equal(body.selectedDate,"2026-12-14");assert.equal(body.limit,25);
 assert.equal(body.nextCursor,null);
 assert.equal(calls.filter(x=>x.lifecycle).length,1);
 assert.equal(calls.find(x=>x.sql?.includes("FROM farm_activity")).args[0],"77");
 assert.equal(calls.find(x=>x.sql?.includes("FROM farm_activity")).args[3],"40");
});

test("GET /api/mi-granja rejects impossible dates and invalid cursors",async()=>{
 const {handler}=setup();
 for(const path of ["/api/mi-granja?date=2026-02-30","/api/mi-granja?before=0"]){
  const request=req(path),res=response();await handler(request,res,url(request.url));assert.equal(res.status,400);
 }
});

test("community state returns enabled channels and sponsors with daily claim flags",async()=>{
 const {handler,calls}=setup(),request=req("/api/community/estado","POST"),res=response();
 assert.equal(await handler(request,res,url(request.url)),true);assert.equal(res.status,200);
 const body=JSON.parse(res.body);
 assert.equal(body.channels[0].claimed,true);assert.equal(body.channels[0].reward,"1 semilla de zanahoria");
 assert.equal(body.sponsors[0].claimed,false);assert.equal(body.sponsors[0].reward,"25 cosechas");
 assert.equal(body.day,Math.floor((now+10_800_000)/86_400_000));
 assert.equal(calls.filter(x=>x.lifecycle).length,1);
});

test("legacy read endpoints require signed Telegram identity and ignore unrelated paths",async()=>{
 const {handler}=setup();
 const bad=req("/api/mi-granja","GET",false),badRes=response();await handler(bad,badRes,url(bad.url));assert.equal(badRes.status,401);
 const unknown=req("/api/not-implemented"),unknownRes=response();assert.equal(await handler(unknown,unknownRes,url(unknown.url)),false);
});

test("POST /api/ranking runs one authenticated lifecycle and returns the PostgreSQL leaderboard",async()=>{
 const {handler,calls}=setup(),request=req("/api/ranking","POST"),res=response();
 assert.equal(await handler(request,res,url(request.url)),true);assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.deepEqual(body.weekly,{top:[],me:null});
 assert.equal(calls.filter(x=>x.lifecycle).length,1);
 assert.deepEqual(calls.find(x=>x.rankingView).rankingView,{playerId:"77",at:now});
});

test("channel reward verifies Telegram membership and grants excluded seed through PostgreSQL action",async()=>{
 const {handler,calls}=setup(),request=req("/api/community/reclamar-canal","POST",true,{channelId:"canal"}),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 assert.equal(JSON.parse(res.body).playerId,"77");
 const action=calls.find(x=>x.lifecycle?.route==="community/reward");
 assert.equal(action.lifecycle.payload.kind,"channel");assert.equal(action.lifecycle.payload.itemId,"canal");
});

test("sponsor click grants daily reward and returns trusted configured URL",async()=>{
 const {handler,calls}=setup(),request=req("/api/community/abrir-patrocinador","POST",true,{sponsorId:"sponsor"}),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 assert.deepEqual(JSON.parse(res.body),{ok:true,duplicate:false,reward:25,currency:"harvest",url:"https://t.me/app?startapp=promo"});
 assert.equal(calls.find(x=>x.lifecycle?.route==="community/reward").lifecycle.payload.kind,"sponsor");
});
