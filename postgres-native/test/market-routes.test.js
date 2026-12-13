import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {Readable} from "node:stream";
import {createMarketHttpHandler,MARKET_HTTP_ROUTES} from "../http/market-routes.js";

const token="market-route-test",now=Date.UTC(2026,11,13,12);
function signedInitData(){
 const params=new URLSearchParams({auth_date:String(now/1000),user:JSON.stringify({id:123456789,first_name:"Test",last_name:"Player"})});
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));return params.toString();
}
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
const url=path=>new URL(path,"http://localhost");
function request(path,payload={},headers={}){
 const body=Buffer.from(JSON.stringify(payload)),req=Readable.from([body]);req.method="POST";req.url=path;
 req.headers={authorization:"tma "+signedInitData(),"content-type":"application/json","content-length":String(body.length),...headers};return req;
}
function setup(){
 const calls=[],pool={query:async(sql,args)=>{calls.push({sql,args});return {rows:[{id:"77",banned:false}]};}};
 const service={
  mutate:async args=>{calls.push(["mutate",args]);return {ok:true};},
  mercadoEstado:async(...args)=>{calls.push(["estado",...args]);return {activo:true,listings:[]};},
  mercadoPublicar:async args=>{calls.push(["publicar",args]);return {replayed:false,result:{ok:true,listingId:"abc"}};},
  mercadoComprar:async args=>{calls.push(["comprar",args]);return {replayed:false,result:{ok:true,total:25}};},
  mercadoCancelar:async args=>{calls.push(["cancelar",args]);return {replayed:false,result:{ok:true,returned:4}};},
  mercadoCalificar:async args=>{calls.push(["calificar",args]);return {replayed:false,result:{ok:true,rating:5}};},
 };
 return {handler:createMarketHttpHandler({pool,service,botToken:token,now:()=>now,rateLimit:async(_pool,id,route,at)=>{calls.push(["rate",id,route,at]);return {allowed:true};}}),calls};
}

test("market adapter exposes only the five legacy marketplace endpoints",()=>{
 assert.deepEqual(MARKET_HTTP_ROUTES,["/api/mercado/estado","/api/mercado/publicar","/api/mercado/comprar","/api/mercado/cancelar","/api/mercado/calificar"]);
});
test("market status uses authenticated Telegram identity and returns marketplace view",async()=>{
 const {handler,calls}=setup(),req=request("/api/mercado/estado"),res=response();
 assert.equal(await handler(req,res,url(req.url)),true);assert.equal(res.status,200);
 assert.deepEqual(JSON.parse(res.body),{activo:true,listings:[]});
 assert.deepEqual(calls.find(x=>Array.isArray(x)&&x[0]==="estado"),["estado","77",now]);
 assert.deepEqual(calls.find(x=>Array.isArray(x)&&x[0]==="rate"),["rate","77","mercado/estado",now]);
 assert.equal(calls.find(x=>Array.isArray(x)&&x[0]==="mutate")[1].route,"mercado/estado");
});
test("market publish passes trusted player ID, signed name, payload and request UUID",async()=>{
 const {handler,calls}=setup(),req=request("/api/mercado/publicar",{itemType:"harv",qty:5,payType:"water",unitPrice:2},{"x-request-id":"00000000-0000-4000-8000-000000000001"}),res=response();
 await handler(req,res,url(req.url));assert.equal(res.status,200);assert.deepEqual(JSON.parse(res.body),{ok:true,listingId:"abc"});
 const args=calls.find(x=>Array.isArray(x)&&x[0]==="publicar")[1];
 assert.equal(args.playerId,"77");assert.equal(args.name,"Test Player");assert.equal(args.requestId,"00000000-0000-4000-8000-000000000001");assert.equal(args.payload.qty,5);assert.equal(args.now,now);
});
test("market buy, cancel and review dispatch to their matching transactional services",async()=>{
 const {handler,calls}=setup();
 for(const [path,payload,key,expected] of [
  ["/api/mercado/comprar",{listingId:"abc",qty:2},"comprar",{ok:true,total:25}],
  ["/api/mercado/cancelar",{listingId:"abc"},"cancelar",{ok:true,returned:4}],
  ["/api/mercado/calificar",{listingId:"abc",rating:5},"calificar",{ok:true,rating:5}],
 ]){
  const req=request(path,payload),res=response();await handler(req,res,url(req.url));
  assert.equal(res.status,200);assert.deepEqual(JSON.parse(res.body),expected);
  assert.equal(calls.filter(x=>Array.isArray(x)&&x[0]===key).length,1);
 }
});
test("market adapter rejects invalid Telegram auth, content type and oversized bodies",async()=>{
 const {handler,calls}=setup();
 const bad=request("/api/mercado/publicar",{}, {authorization:"tma invalid"}),badRes=response();await handler(bad,badRes,url(bad.url));assert.equal(badRes.status,401);
 const wrong=request("/api/mercado/publicar");wrong.headers["content-type"]="text/plain";const wrongRes=response();await handler(wrong,wrongRes,url(wrong.url));assert.equal(wrongRes.status,415);
 const large=request("/api/mercado/publicar");large.headers["content-length"]="20000";const largeRes=response();await handler(large,largeRes,url(large.url));assert.equal(largeRes.status,413);
 assert.equal(calls.filter(x=>Array.isArray(x)).length,0);
});
test("market adapter does not claim unrelated routes",async()=>{
 const {handler}=setup(),req={method:"POST",url:"/api/mercado/nope",headers:{}},res=response();
 assert.equal(await handler(req,res,url(req.url)),false);
});
