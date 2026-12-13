import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {Readable} from "node:stream";
import {createGameActionHttpHandler,GAME_ACTION_HTTP_ROUTES} from "../http/game-routes.js";

const token="generic-game-route-test",now=Date.UTC(2026,11,13,12);
function signedInitData({startParam}={}){
 const params=new URLSearchParams({auth_date:String(now/1000),user:JSON.stringify({id:123456789,first_name:"Test",last_name:"Player"})});
 if(startParam!==undefined)params.set("start_param",startParam);
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));
 return params.toString();
}
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
const url=path=>new URL(path,"http://localhost");
function setup({ready=true}={}){
 const calls=[],state={harv:100};
 const pool={query:async(sql,args)=>{calls.push({sql,args});return {rows:[{id:"77",banned:false}]};}};
 const service={
  legacyLifecycleReady:ready,
  async mutate(args){calls.push(args);return {result:{ok:true,route:args.route}};},
  async readState(id,options){calls.push({readState:id,now:options?.now});return {...state};},
 };
 return {handler:createGameActionHttpHandler({pool,service,botToken:token,now:()=>now}),calls};
}
function request(path,payload={},headers={}){
 const body=Buffer.from(JSON.stringify(payload)),req=Readable.from([body]);
 req.method="POST";req.url=path;
 req.headers={authorization:"tma "+signedInitData(), "content-type":"application/json","content-length":String(body.length),...headers};
 return req;
}
function getRequest(path,headers={}){
 const req=Readable.from([]);req.method="GET";req.url=path;
 req.headers={authorization:"tma "+signedInitData(),...headers};return req;
}

test("generic adapter exposes implemented game routes including lifecycle state refresh",()=>{
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/estado"));
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/sembrar"));
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/mision/cobrar"));
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/animal/regar"));
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/coop/crear"));
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/coop/visita"));
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/coop/ayuda"));
 assert.ok(GAME_ACTION_HTTP_ROUTES.includes("/api/coop/lista"));
 assert.ok(!GAME_ACTION_HTTP_ROUTES.includes("/api/comprar-semillas"));
});
test("GET /api/estado runs the complete lifecycle before a read-only projection at one timestamp",async()=>{
 const {handler,calls}=setup(),req=getRequest("/api/estado"),res=response();
 assert.equal(await handler(req,res,url(req.url)),true);assert.equal(res.status,200);
 const action=calls.find(x=>x.route==="estado"),read=calls.find(x=>x.readState);
 assert.deepEqual(action.payload,{});
 assert.equal(action.now,now);assert.equal(read.now,now);assert.equal(read.readState,"77");
 assert.equal(JSON.parse(res.body).actionResult,undefined);
});
test("GET /api/estado fails closed until the complete legacy lifecycle is configured",async()=>{
 const {handler,calls}=setup({ready:false}),req=getRequest("/api/estado"),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,503);
 assert.equal(calls.some(x=>x.route==="estado"),false);
});
test("game mutations also fail closed until the complete legacy lifecycle is configured",async()=>{
 const {handler,calls}=setup({ready:false}),req=request("/api/sembrar",{plot:0,crop:0}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,503);
 assert.equal(calls.some(x=>x.route),false);
});
test("authenticated game action maps the legacy path, signed Telegram identity and request id",async()=>{
 const {handler,calls}=setup(),req=request("/api/referido/vincular",{from:"999"},{ "x-request-id":"00000000-0000-4000-8000-000000000001"});
 const res=response();assert.equal(await handler(req,res,url(req.url)),true);
 assert.equal(res.status,200);
 const call=calls.find(x=>x.route);
 assert.equal(call.route,"referido/vincular");assert.equal(call.playerId,"77");
 assert.equal(call.trustedStartParam,"");assert.equal(call.requestId,"00000000-0000-4000-8000-000000000001");
 assert.equal(JSON.parse(res.body).actionResult.route,"referido/vincular");
 assert.equal(calls.find(x=>x.readState).now,now);
});
test("legacy harvest seed purchase maps to the application action while Stars stays separate",async()=>{
 const {handler,calls}=setup(),req=request("/api/comprar-semilla",{crop:0,qty:10}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);
 assert.equal(calls.find(x=>x.route).route,"comprarSemilla");
 assert.ok(!GAME_ACTION_HTTP_ROUTES.includes("/api/comprar-semillas"));
});
test("client player IDs are ignored; invalid Telegram auth and request bodies fail closed",async()=>{
 const {handler,calls}=setup();
 const req=request("/api/sembrar",{playerId:"999",plot:0,crop:0},{authorization:"tma invalid"});
 const unauth=response();await handler(req,unauth,url(req.url));assert.equal(unauth.status,401);assert.equal(calls.length,0);
 const wrongType=request("/api/sembrar");wrongType.headers["content-type"]="text/plain";
 const typeRes=response();await handler(wrongType,typeRes,url(wrongType.url));assert.equal(typeRes.status,415);
 const bad=request("/api/sembrar");bad.headers["content-length"]="2";bad.headers["content-type"]="application/json";
 const badRes=response();await handler({...bad,async *[Symbol.asyncIterator](){yield Buffer.from("{");}},badRes,url(bad.url));assert.equal(badRes.status,400);
});
test("unsupported routes are left to the next router without claiming success",async()=>{
 const {handler}=setup(),res=response(),req={method:"POST",url:"/api/coop/no-implementada",headers:{}};
 assert.equal(await handler(req,res,url(req.url)),false);
});
