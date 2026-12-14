import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {Readable} from "node:stream";
import {createMgrReadOnlyHttpHandler} from "../http/mgr-readonly-routes.js";

const token="mgr-readonly-test",now=Date.UTC(2026,11,14,12);
function initData(){
 const params=new URLSearchParams({auth_date:String(now/1000),user:JSON.stringify({id:123456789,first_name:"Test"})});
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));return params.toString();
}
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function setup(fetchImpl=async()=>({ok:false,status:503})){
 const calls=[],pool={query:async(sql,args=[])=>{calls.push({sql,args});if(sql.includes("SELECT id,banned"))return {rows:[{id:"77",banned:false}]};if(sql.includes("SELECT state FROM players"))return {rows:[{state:{seeds:[4,2],mgr_balance:0}}]};throw new Error("Unexpected query "+sql);}};
 const service={legacyLifecycleReady:true,mutate:async args=>{calls.push({mutate:args});return {result:{ok:true}};}};
 const handler=createMgrReadOnlyHttpHandler({pool,service,botToken:token,fetchImpl,env:{MGR_VALUE_PER_TOKEN:"120000",MGR_MIN_CONVERT:"0.001"},now:()=>now});
 return {handler,calls};
}
function req(path,body={}){
 const bytes=Buffer.from(JSON.stringify(body)),request=Readable.from([bytes]);
 request.url=path;request.method="POST";request.headers={"x-telegram-init-data":initData(),"content-type":"application/json","content-length":String(bytes.length)};
 return request;
}
const url=path=>new URL(path,"http://localhost");

test("TON status keeps MGR visible but fully disabled with zeroed PostgreSQL ledger",async()=>{
 const {handler,calls}=setup(),request=req("/api/ton/status"),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.equal(body.activo,false);assert.equal(body.readOnly,true);
 assert.equal(body.mgrBalance,"0");assert.equal(body.conversion.valuePerToken,120000);assert.deepEqual(body.seeds,[4,2]);
 assert.equal(body.transactionsEnabled,false);assert.equal(calls.filter(x=>x.mutate).length,1);
});

test("TON wallet and transaction operations return an explicit locked status",async()=>{
 const {handler}=setup();
 for(const path of ["/api/ton/proof-payload","/api/ton/wallet","/api/ton/convertir","/api/ton/intercambiar","/api/ton/retirar","/api/exchange/mgr/proof-payload","/api/exchange/mgr/verify-wallet","/api/exchange/mgr/transaction"]){
  const request=req(path,{address:"invalid"}),res=response();await handler(request,res,url(request.url));
  assert.equal(res.status,423,path);assert.equal(JSON.parse(res.body).transactionsEnabled,false);
 }
});

test("Exchange trial status is disabled and cannot authorize a wallet",async()=>{
 const {handler}=setup(),request=req("/api/exchange/mgr/trial-status"),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.equal(body.trialEnabled,false);assert.equal(body.authorized,false);
});

test("STON.fi pool and quote errors fail closed without enabling transactions",async()=>{
 const {handler}=setup(async()=>({ok:false,status:503}));
 const poolRequest=req("/api/exchange/mgr/pool"),poolRes=response();await handler(poolRequest,poolRes,url(poolRequest.url));
 assert.equal(poolRes.status,502);assert.equal(JSON.parse(poolRes.body).transactionsEnabled,false);
 const quoteRequest=req("/api/exchange/mgr/quote",{direction:"sideways",amount:"1"}),quoteRes=response();await handler(quoteRequest,quoteRes,url(quoteRequest.url));
 assert.equal(quoteRes.status,422);assert.equal(JSON.parse(quoteRes.body).transactionsEnabled,false);
});
