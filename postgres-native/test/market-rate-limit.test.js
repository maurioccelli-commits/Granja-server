import test from "node:test";
import assert from "node:assert/strict";
import {checkMarketRateLimit,MARKET_RATE_LIMITS} from "../application/market-rate-limit.js";

function fakePool(){
 const rows=new Map(),abuse=[];
 const client={released:false,async query(sql,args=[]){
  if(sql==="BEGIN ISOLATION LEVEL READ COMMITTED"||sql==="COMMIT"||sql==="ROLLBACK")return {rows:[],rowCount:0};
  if(sql.includes("SELECT id FROM players"))return {rows:[{id:String(args[0])}],rowCount:1};
  if(sql.includes("SELECT window_start,request_count FROM request_rate_limits")){
   const row=rows.get(String(args[0])+":"+args[1]);return {rows:row?[{...row}]:[],rowCount:row?1:0};
  }
  if(sql.includes("INSERT INTO request_rate_limits")){
   rows.set(String(args[0])+":"+args[1],{window_start:args[2],request_count:args[3]});return {rows:[],rowCount:1};
  }
  if(sql.includes("INSERT INTO request_abuse_events")){abuse.push(args);return {rows:[],rowCount:1};}
  if(sql.includes("DELETE FROM request_abuse_events"))return {rows:[],rowCount:0};
  throw new Error("Unexpected SQL: "+sql);
 },release(){this.released=true;}};
 return {rows,abuse,pool:{connect:async()=>client}};
}
test("market route limits preserve legacy windows and counts",()=>{
 assert.deepEqual(MARKET_RATE_LIMITS.all,{max:60,windowMs:60_000});
 assert.deepEqual(MARKET_RATE_LIMITS["mercado/estado"],{max:30,windowMs:60_000});
 assert.deepEqual(MARKET_RATE_LIMITS["mercado/publicar"],{max:5,windowMs:600_000});
 assert.deepEqual(MARKET_RATE_LIMITS["mercado/comprar"],{max:20,windowMs:60_000});
});
test("status rate limit allows thirty requests then returns a retry window and audit event",async()=>{
 const {pool,rows,abuse}=fakePool(),now=1_000_000;
 for(let i=0;i<30;i++)await checkMarketRateLimit(pool,"77","mercado/estado",now+i);
 await assert.rejects(()=>checkMarketRateLimit(pool,"77","mercado/estado",now+30),error=>{
  assert.equal(error.status,429);assert.equal(error.retryAfter,60);return true;
 });
 assert.equal(rows.get("77:mercado/estado").request_count,30);
 assert.equal(rows.get("77:all").request_count,30);
 assert.equal(abuse.length,1);assert.equal(abuse[0][2],"mercado/estado");
});
test("route-specific publication limit blocks after five but resets at the ten-minute boundary",async()=>{
 const {pool,rows}=fakePool(),now=2_000_000;
 for(let i=0;i<5;i++)await checkMarketRateLimit(pool,"88","mercado/publicar",now+i);
 await assert.rejects(()=>checkMarketRateLimit(pool,"88","mercado/publicar",now+5),e=>e.status===429&&e.retryAfter===600);
 await checkMarketRateLimit(pool,"88","mercado/publicar",now+600_000);
 assert.equal(rows.get("88:mercado/publicar").request_count,1);
});
