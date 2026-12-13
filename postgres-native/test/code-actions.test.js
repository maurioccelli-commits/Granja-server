import test from "node:test";
import assert from "node:assert/strict";
import {createCodeActionHandlers,reserveCodeAttempt,clearCodeFailures} from "../application/code-actions.js";

const ctx={playerId:"123",requestId:"00000000-0000-4000-8000-000000000001",route:"canjear",now:1_800_000_000_000};
function state(){return {level:25,harv:10,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),plots:[null],extra:{}};}
function client({entry={code:"GRANJA25",rewards:{harv:100,qty:2,crop:0,aguas:2,remedios:1,parcelas:1},max_uses:10,used:0,starts_at:0,ends_at:0,status:"active",seed_eligible:false},daily=0,prior=false,updated=true}={}){
 const calls=[];
 return {calls,query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes("COUNT(*)::int AS count"))return {rows:[{count:daily}],rowCount:1};
  if(sql.includes("FROM game_codes"))return {rows:entry?[entry]:[],rowCount:entry?1:0};
  if(sql.includes("FROM code_redemptions"))return {rows:prior?[{}]:[],rowCount:prior?1:0};
  if(sql.includes("INSERT INTO code_redemptions"))return {rows:[],rowCount:1};
  if(sql.includes("UPDATE game_codes"))return {rows:updated?[{used:1}]:[],rowCount:updated?1:0};
  return {rows:[],rowCount:1};
 }};
}
test("redeeming a promotional code applies all rewards and writes redemption, usage and ledger atomically",async()=>{
 const db=client(),p=state();let ledger;
 const actions=createCodeActionHandlers({recordLedger:async(_ctx,entries)=>ledger=entries});
 const out=await actions.canjear({...ctx,client:db},p,{code:" granja25 "});
 assert.equal(out.ok,true);assert.equal(out.premio,"100 🌾 · 2 × Zanahoria · 2 💧 · 1 💊 · 1 parcela");
 assert.equal(p.harv,110);assert.equal(p.seeds[0],2);assert.deepEqual(p.seedLots[0],{eligible:0,excluded:2});
 assert.equal(p.extra.ag,2);assert.equal(p.extra.rm,1);assert.equal(p.plots.length,2);
 assert.equal(p.extra.wa[1],ctx.now+12*60*60*1000);assert.equal(ledger.length,5);
 assert.ok(db.calls.some(x=>x.sql.includes("FOR UPDATE")));
 assert.ok(db.calls.some(x=>x.sql.includes("INSERT INTO code_redemptions")));
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE game_codes SET used=used+1")));
});
test("seed eligibility comes only from the code configuration",async()=>{
 const db=client({entry:{code:"GRANJA25",rewards:{qty:3,crop:2},max_uses:5,used:0,status:"active",seed_eligible:true}});
 const p=state();await createCodeActionHandlers().canjear({...ctx,client:db},p,{code:"GRANJA25"});
 assert.deepEqual(p.seedLots[2],{eligible:3,excluded:0});
});
test("redeeming a code does not exceed the plot cap and fails if the only reward cannot fit",async()=>{
 const p=state();p.plots=Array(25).fill(null);
 const db=client({entry:{code:"GRANJA25",rewards:{harv:5,parcelas:2},max_uses:2,used:0,status:"active"}});
 const out=await createCodeActionHandlers().canjear({...ctx,client:db},p,{code:"GRANJA25"});
 assert.equal(out.premio,"5 🌾");assert.equal(p.plots.length,25);
 const db2=client({entry:{code:"GRANJA25",rewards:{parcelas:1},max_uses:2,used:0,status:"active"}});
 await assert.rejects(()=>createCodeActionHandlers().canjear({...ctx,client:db2},p,{code:"GRANJA25"}),/máximo de parcelas/);
});
test("code validation rejects invalid, inactive, future, expired, exhausted, duplicate and daily-limit attempts",async()=>{
 const actions=createCodeActionHandlers(),p=state();
 await assert.rejects(()=>actions.canjear({...ctx,client:client()},p,{code:"??"}),/Código inválido/);
 await assert.rejects(()=>actions.canjear({...ctx,client:client({entry:{status:"paused"}})},p,{code:"GRANJA25"}),/Código inválido/);
 await assert.rejects(()=>actions.canjear({...ctx,client:client({entry:{status:"active",starts_at:ctx.now+1}})},p,{code:"GRANJA25"}),/todavía no está activo/);
 await assert.rejects(()=>actions.canjear({...ctx,client:client({entry:{status:"active",ends_at:ctx.now}})},p,{code:"GRANJA25"}),/ya venció/);
 await assert.rejects(()=>actions.canjear({...ctx,client:client({entry:{status:"active",max_uses:1,used:1}})},p,{code:"GRANJA25"}),/agotó/);
 await assert.rejects(()=>actions.canjear({...ctx,client:client({prior:true})},p,{code:"GRANJA25"}),/Ya canjeaste/);
 await assert.rejects(()=>actions.canjear({...ctx,client:client({daily:10})},p,{code:"GRANJA25"}),/máximo de 10 códigos/);
});
test("a concurrent final redemption fails closed if the conditional usage increment loses",async()=>{
 const db=client({updated:false}),p=state();
 await assert.rejects(()=>createCodeActionHandlers().canjear({...ctx,client:db},p,{code:"GRANJA25"}),/agotó/);
});
test("durable limiter reserves attempts atomically and clears on success",async()=>{
 const calls=[];const pool={query:async(sql,params)=>{calls.push({sql,params});return {rows:[{failure_count:6,window_started_at:ctx.now}],rowCount:1};}};
 await assert.rejects(()=>reserveCodeAttempt(pool,"123",ctx.now),/Demasiados intentos/);
 assert.match(calls[0].sql,/ON CONFLICT/);
 await clearCodeFailures(pool,"123");assert.match(calls[1].sql,/DELETE FROM code_failures/);
});
test("the sixth attempt is blocked, while a new ten-minute window resets the counter",async()=>{
 let count=0;const pool={query:async()=>({rows:[{failure_count:++count,window_started_at:ctx.now}],rowCount:1})};
 for(let i=0;i<5;i++)await reserveCodeAttempt(pool,"123",ctx.now);
 await assert.rejects(()=>reserveCodeAttempt(pool,"123",ctx.now),/Demasiados intentos/);
 const resetPool={query:async()=>({rows:[{failure_count:1,window_started_at:ctx.now+600000}],rowCount:1})};
 await reserveCodeAttempt(resetPool,"123",ctx.now+600000);
});

test("fractional harvest rewards preserve the legacy numeric amount",async()=>{
 const db=client({entry:{code:"GRANJA25",rewards:{harv:2.5},max_uses:5,used:0,status:"active",seed_eligible:false}});
 const p=state();await createCodeActionHandlers().canjear({...ctx,client:db},p,{code:"GRANJA25"});
 assert.equal(p.harv,12.5);
});
