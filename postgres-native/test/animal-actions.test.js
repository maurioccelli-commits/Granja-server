import test from "node:test";
import assert from "node:assert/strict";
import { createAnimalActionHandlers } from "../application/animal-actions.js";
import { ANIMALS } from "../domains/animals.js";
import { HOUR } from "../domains/crops.js";

function player(){return {harv:5000,animals:ANIMALS.map(()=>({n:0,fu:0,pt:0,st:0,wa:0,an:[]})),extra:{ag:3,pr:ANIMALS.map(()=>0)}};}
const ctx={now:1_800_000_000_000,playerId:"123",requestId:"00000000-0000-4000-8000-000000000001"};
test("animal purchase charges harvest and creates individual animal records",async()=>{
 const p=player();let ledger;
 const actions=createAnimalActionHandlers({recordLedger:async(_ctx,entries)=>ledger=entries});
 const result=await actions.comprarAnimal(ctx,p,{animal:0,qty:2});
 assert.equal(result.cost,1200);assert.equal(p.harv,3800);assert.equal(p.animals[0].n,2);assert.equal(p.animals[0].an.length,2);
 assert.deepEqual(ledger.map(x=>x.delta),[-1200,2]);
});
test("feeding applies exact group-level rounding, extends feed and can double production",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[{},{}];let tracked="";
 const actions=createAnimalActionHandlers({rng:()=>0,track:async(_c,_s,k)=>tracked=k});
 const out=await actions.alimentar(ctx,p,{animal:0,hours:12});
 assert.equal(out.cost,60);assert.equal(p.harv,4940);assert.equal(p.animals[0].fu,ctx.now+12*HOUR);
 assert.equal(p.animals[0].an.every(x=>x.dx===ctx.now+12*HOUR),true);assert.equal(tracked,"alimentar");
});
test("animal watering supports stock water and applies one combined weather discount",async()=>{
 const p=player();p.animals[0].n=1;p.animals[0].an=[{}];p.animals[0].wa=ctx.now+12*HOUR;p.extra.ag=1;
 const actions=createAnimalActionHandlers({rng:()=>0.99,modifiers:()=>({wdisc:0.5})});
 const out=await actions.regarAnimal(ctx,p,{animal:0,hours:12,via:"harv"});
 assert.equal(p.harv,4992);assert.equal(p.animals[0].wa,ctx.now+24*HOUR);assert.equal(out.via,"harv");
});
test("collecting transfers only whole animal products to inventory and tracks mission",async()=>{
 const p=player();p.animals[0].st=2.9;let tracked="";
 const actions=createAnimalActionHandlers({track:async(_c,_s,k)=>tracked=k});
 const out=await actions.recoger(ctx,p,{animal:0});
 assert.deepEqual(out,{ok:true,quantity:2});assert.equal(p.extra.pr[0],2);assert.ok(Math.abs(p.animals[0].st-0.9)<1e-9);assert.equal(tracked,"recoger");
});
test("selling animal stock applies event multiplier, weekly score and ledger deltas",async()=>{
 const p=player();p.extra.pr[0]=2;let score=0,ledger;
 const actions=createAnimalActionHandlers({modifiers:()=>({ani:1.5}),addWeeklyScore:async(_c,_s,n)=>score=n,recordLedger:async(_c,e)=>ledger=e});
 const out=await actions.vender(ctx,p,{animal:0});
 assert.deepEqual(out,{ok:true,harvest:23});assert.equal(p.harv,5023);assert.equal(score,23);assert.equal(p.extra.pr[0],0);
 assert.deepEqual(ledger.map(x=>x.delta),[-2,23]);
});
test("animal limits, invalid feed windows and insufficient resources fail closed",async()=>{
 const p=player();p.animals[0].n=10;p.animals[0].an=Array(10).fill({});
 const actions=createAnimalActionHandlers();
 await assert.rejects(()=>actions.comprarAnimal(ctx,p,{animal:0,qty:1}),/Máximo/);
 await assert.rejects(()=>actions.alimentar(ctx,p,{animal:0,hours:6}),/Cantidad de horas/);
 await assert.rejects(()=>actions.regarAnimal(ctx,p,{animal:1,hours:12}),/Todavía no tenés/);
});
