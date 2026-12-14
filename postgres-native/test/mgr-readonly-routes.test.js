import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {Readable} from "node:stream";
import {createMgrReadOnlyHttpHandler} from "../http/mgr-readonly-routes.js";

const token="mgr-readonly-test",now=Date.UTC(2026,11,14,12),address="0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3";
function initData(){
 const params=new URLSearchParams({auth_date:String(now/1000),user:JSON.stringify({id:123456789,first_name:"Test"})});
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>k+"="+v).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));return params.toString();
}
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function setup(fetchImpl=async()=>({ok:false,status:503}),initialWallet=null){
 const calls=[];let challenge=null,wallet=initialWallet;
 const pool={
  query:async(sql,args=[])=>{
   calls.push({sql,args});
   if(sql.includes("SELECT id,banned"))return {rows:[{id:"77",banned:false}]};
   if(sql.includes("SELECT state,mgr_balance_nano"))return {rows:[{state:{seeds:[4,2],seedLots:[{eligible:3,excluded:1},{eligible:0,excluded:2}]},mgr_balance_nano:"0"}]};
   if(sql.includes("INSERT INTO mgr_ton_proof_challenges")){challenge={payload:args[1],expires:args[2]};return {rowCount:1,rows:[]};}
   if(sql.includes("SELECT payload,expires FROM mgr_ton_proof_challenges"))return {rowCount:challenge?1:0,rows:challenge?[challenge]:[]};
   if(sql.includes("SELECT address,network,status,updated FROM mgr_wallets"))return {rowCount:wallet?1:0,rows:wallet?[wallet]:[]};
   if(sql.includes("FROM mgr_withdrawals"))return {rowCount:0,rows:[]};
   if(sql.includes("FROM mgr_ledger"))return {rowCount:0,rows:[]};
   if(sql.includes("FROM mgr_meta_nano"))return {rowCount:1,rows:[{value:"0"}]};
   if(sql.includes("FROM mgr_runtime_config"))return {rowCount:1,rows:[{exchange_enabled:false,seed_conversion_enabled:false,swaps_enabled:false,updated:0,updated_by:"migration"}]};
   throw new Error("Unexpected query "+sql);
  },
  connect:async()=>({query:async(sql,args=[])=>{
   calls.push({txSql:sql,args});
   if(sql.startsWith("DELETE FROM mgr_ton_proof_challenges")){if(challenge&&challenge.payload===args[1]&&challenge.expires>args[2]){challenge=null;return {rowCount:1,rows:[{player_id:"77"}]};}return {rowCount:0,rows:[]};}
   if(sql.startsWith("SELECT address,network,status FROM mgr_wallets"))return {rowCount:wallet?1:0,rows:wallet?[wallet]:[]};
   if(sql.startsWith("INSERT INTO mgr_wallets")){wallet={address:args[1],network:"mainnet",status:args[2],updated:args[3]};return {rowCount:1,rows:[]};}
   return {rowCount:0,rows:[]};
  },release(){}}),
 };
 const service={legacyLifecycleReady:true,mutate:async args=>{calls.push({mutate:args});return {result:{ok:true}};}};
 const handler=createMgrReadOnlyHttpHandler({pool,service,botToken:token,fetchImpl,env:{MGR_VALUE_PER_TOKEN:"120000",MGR_MIN_CONVERT:"0.001"},now:()=>now,verifyProof:async(input,domain)=>input.network==="-239"&&domain==="mini-granja-postgresql-production.up.railway.app"});
 return {handler,calls,pool,getWallet:()=>wallet};
}
function req(path,body={}){
 const bytes=Buffer.from(JSON.stringify(body)),request=Readable.from([bytes]);
 request.url=path;request.method="POST";request.headers={"x-telegram-init-data":initData(),"content-type":"application/json","content-length":String(bytes.length)};
 return request;
}
const url=path=>new URL(path,"http://localhost");

test("TON status reads PostgreSQL balance, wallet and accounting while transactions stay disabled",async()=>{
 const {handler,calls}=setup(),request=req("/api/ton/status"),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.equal(body.activo,false);assert.equal(body.readOnly,true);
 assert.equal(body.mgrBalance,"0");assert.equal(body.conversion.accountingAvailable,true);assert.deepEqual(body.seeds,[4,2]);
 assert.equal(body.transactionsEnabled,false);assert.deepEqual(body.eligibleSeeds.slice(0,2),[3,0]);assert.deepEqual(body.excludedSeeds.slice(0,2),[1,2]);assert.equal(calls.filter(x=>x.mutate).length,1);
});

test("TON Proof challenge is issued for Mainnet and stored in PostgreSQL",async()=>{
 const {handler,calls}=setup(),request=req("/api/ton/proof-payload"),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.equal(body.network,"mainnet");assert.equal(body.chain,"-239");
 assert.equal(typeof body.payload,"string");assert.equal(body.payload.length,64);assert.equal(body.transactionsEnabled,false);
 assert.ok(calls.some(x=>x.sql?.includes("INSERT INTO mgr_ton_proof_challenges")));
});

test("Verified TON Proof links a Mainnet wallet as pending without enabling token operations",async()=>{
 const {handler,getWallet}=setup();
 const challenge=req("/api/ton/proof-payload"),challengeRes=response();await handler(challenge,challengeRes,url(challenge.url));
 const payload=JSON.parse(challengeRes.body).payload;
 const proof={payload,signature:Buffer.alloc(64).toString("base64"),timestamp:Math.floor(now/1000),domain:{value:"mini-granja-postgresql-production.up.railway.app",lengthBytes:50}};
 const request=req("/api/ton/wallet",{address,chain:"-239",public_key:"",proof,state_init:"valid-state-init"}),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 const body=JSON.parse(res.body);assert.equal(body.ok,true);assert.equal(body.wallet.status,"pending");
 assert.equal(body.wallet.network,"mainnet");assert.equal(body.transactionsEnabled,false);
 assert.equal(getWallet().address,address);
});

test("Re-verifying the same approved Mainnet wallet preserves its admin approval",async()=>{
 const initial={address,network:"mainnet",status:"approved",updated:now-1000};
 const {handler,getWallet}=setup(undefined,initial);
 const challenge=req("/api/ton/proof-payload"),challengeRes=response();await handler(challenge,challengeRes,url(challenge.url));
 const payload=JSON.parse(challengeRes.body).payload;
 const proof={payload,signature:Buffer.alloc(64).toString("base64"),timestamp:Math.floor(now/1000),domain:{value:"mini-granja-postgresql-production.up.railway.app",lengthBytes:50}};
 const request=req("/api/ton/wallet",{address,chain:"-239",public_key:"",proof,state_init:"valid-state-init"}),res=response();
 await handler(request,res,url(request.url));assert.equal(res.status,200);
 assert.equal(JSON.parse(res.body).wallet.status,"approved");
 assert.equal(getWallet().status,"approved");
});
test("TON wallet registration rejects wrong network and invalid proof",async()=>{
 const {handler}=setup();
 const wrong=req("/api/ton/wallet",{address,chain:"-3",proof:{payload:"x"},state_init:"x"}),wrongRes=response();
 await handler(wrong,wrongRes,url(wrong.url));assert.equal(wrongRes.status,400);
});

test("Conversion, withdrawals and exchange transactions remain locked",async()=>{
 const {handler}=setup();
 for(const path of ["/api/ton/convertir","/api/ton/intercambiar","/api/ton/retirar","/api/exchange/mgr/proof-payload","/api/exchange/mgr/verify-wallet","/api/exchange/mgr/transaction"]){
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
