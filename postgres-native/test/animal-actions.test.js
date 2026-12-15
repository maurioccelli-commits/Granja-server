import test from "node:test";
import assert from "node:assert/strict";
import { createAnimalActionHandlers,buildAnimalCareView } from "../application/animal-actions.js";
import { ANIMALS } from "../domains/animals.js";
import { HOUR } from "../domains/crops.js";

function player(){return {harv:5000,plots:[null],animals:ANIMALS.map(()=>({n:0,fu:0,pt:0,st:0,wa:0,an:[]})),extra:{ag:3,pr:ANIMALS.map(()=>0)}};}
const ctx={now:1_800_000_000_000,playerId:"123",requestId:"00000000-0000-4000-8000-000000000001"};
test("animal levels are enabled for chickens, sheep, cows and pigs, but not bees",async()=>{
 const actions=createAnimalActionHandlers();
 for(const animal of [0,1,2,3]){
  assert.equal(ANIMALS[animal].lv,true,ANIMALS[animal].name+" debe admitir niveles");
  const p=player();p.animals[animal].n=1;p.animals[animal].an=[{}];
  const result=await actions.nivelAnimal(ctx,p,{animal,k:0});
  assert.equal(result.level,1);
  assert.equal(p.animals[animal].an[0].lv,1);
 }
 assert.equal(ANIMALS[4].lv,undefined,"Las abejas no deben tener niveles");
 const bee=player();bee.animals[4].n=1;bee.animals[4].an=[{}];
 await assert.rejects(()=>actions.nivelAnimal(ctx,bee,{animal:4,k:0}),/no tiene niveles/);
});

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
 const out=await actions.regarAnimal(ctx,p,{animal:0,animalId:1,hours:12,via:"harv"});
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

test("curing plots and animals spends one remedy per sick unit and restores production",async()=>{
 const p=player();p.extra.rm=2;p.plots=[{c:0,rem:4*HOUR,en:true,sa:0}];p.animals[0].n=1;p.animals[0].an=[{en:ctx.now-1,g:0}];
 const actions=createAnimalActionHandlers({rng:()=>0.5});
 const out=await actions.curar(ctx,p,{todas:true});
 assert.deepEqual(out.plots,[0]);assert.deepEqual(out.animals,[0]);assert.equal(out.remedies,2);
 assert.equal(p.extra.rm,0);assert.equal(p.plots[0].en,undefined);assert.equal(p.plots[0].sa,ctx.now);
 assert.equal(p.animals[0].an[0].en,undefined);assert.equal(p.animals[0].an[0].g,ctx.now);assert.ok(p.animals[0].an[0].sk>=HOUR);
});
test("remedy purchases and paid healing apply one combined event discount",async()=>{
 const p=player();p.animals[0].n=1;p.animals[0].an=[{en:ctx.now-1}];
 const actions=createAnimalActionHandlers({modifiers:()=>({rdisc:0.5})});
 const purchase=await actions.comprarRemedio(ctx,p,{qty:3});
 assert.equal(purchase.cost,30);assert.equal(p.extra.rm,3);
 const cure=await actions.curar(ctx,p,{animal:0,via:"harv"});
 assert.equal(cure.remedies,1);assert.equal(p.harv,4960);
});
test("animal levels and names validate individual records",async()=>{
 const p=player();p.animals[0].n=1;p.animals[0].an=[{}];
 const actions=createAnimalActionHandlers();
 const level=await actions.nivelAnimal(ctx,p,{animal:0,k:0});
 assert.equal(level.cost,75);assert.equal(level.level,1);assert.equal(p.harv,4925);
 const named=await actions.nombreAnimal(ctx,p,{animal:0,k:0,nombre:"  <Sol&Luna>  "});
 assert.equal(named.name,"SolLuna");assert.equal(p.animals[0].an[0].nm,"SolLuna");
 await actions.nivelAnimal(ctx,p,{animal:0,k:0});await actions.nivelAnimal(ctx,p,{animal:0,k:0});await actions.nivelAnimal(ctx,p,{animal:0,k:0});
 await assert.rejects(()=>actions.nivelAnimal(ctx,p,{animal:0,k:0}),/nivel máximo/);
});
test("healing rejects missing illness and non-levelable animals",async()=>{
 const p=player();const actions=createAnimalActionHandlers();
 await assert.rejects(()=>actions.curar(ctx,p,{plot:0}),/Esa parcela no está enferma/);
 p.animals[4].n=1;p.animals[4].an=[{}];
 await assert.rejects(()=>actions.nivelAnimal(ctx,p,{animal:4,k:0}),/no tiene niveles/);
});

test("individual feeding changes only the selected animal",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[
  {id:1,fu:ctx.now,wa:ctx.now+24*HOUR},
  {id:2,fu:ctx.now+18*HOUR,wa:ctx.now+24*HOUR}
 ];
 const actions=createAnimalActionHandlers();
 const out=await actions.alimentarAnimal(ctx,p,{animal:0,animalId:1,hours:12});
 assert.equal(out.quantity,1);assert.equal(out.cost,30);
 assert.equal(p.animals[0].an[0].fu,ctx.now+12*HOUR);
 assert.equal(p.animals[0].an[1].fu,ctx.now+18*HOUR);
 assert.equal(p.harv,4970);
});
test("bulk feeding selects only hungry animals across all species",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[
  {id:1,fu:ctx.now,wa:ctx.now+24*HOUR},
  {id:2,fu:ctx.now+12*HOUR,wa:ctx.now+24*HOUR}
 ];
 p.animals[1].n=1;p.animals[1].an=[{id:1,fu:ctx.now,wa:ctx.now+24*HOUR}];
 const actions=createAnimalActionHandlers();
 const out=await actions.alimentarTodos(ctx,p,{hours:12});
 assert.equal(out.quantity,2);assert.deepEqual(out.animals.map(x=>x.animal),[0,1]);
 assert.equal(p.animals[0].an[1].fu,ctx.now+12*HOUR);
 assert.equal(p.animals[1].an[0].fu,ctx.now+12*HOUR);
 assert.equal(p.animals[0].an[0].fu,ctx.now+12*HOUR);
});
test("individual watering charges only the selected animal's share of the legacy group tariff",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[
  {id:1,fu:ctx.now+24*HOUR,wa:ctx.now+24*HOUR},
  {id:2,fu:ctx.now+24*HOUR,wa:ctx.now}
 ];
 const actions=createAnimalActionHandlers({waterPrice:()=>15,rng:()=>0.99});
 const out=await actions.regarAnimal(ctx,p,{animal:0,animalId:2,hours:12,via:"harv"});
 assert.equal(out.quantity,1);assert.equal(p.harv,4993);
 assert.equal(p.animals[0].an[0].wa,ctx.now+24*HOUR);
 assert.equal(p.animals[0].an[1].wa,ctx.now+12*HOUR);
});
test("bulk watering selects only thirsty animals and uses one legacy tariff per species group",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[
  {id:1,fu:ctx.now+24*HOUR,wa:ctx.now+24*HOUR},
  {id:2,fu:ctx.now+24*HOUR,wa:ctx.now}
 ];
 p.animals[1].n=1;p.animals[1].an=[{id:1,fu:ctx.now+24*HOUR,wa:ctx.now}];
 p.extra.ag=2;
 const actions=createAnimalActionHandlers({waterPrice:()=>15,rng:()=>0.99});
 const out=await actions.regarTodos(ctx,p,{hours:12,via:"aguas"});
 assert.equal(out.quantity,2);assert.equal(p.extra.ag,0);
 assert.equal(p.animals[0].an[0].wa,ctx.now+24*HOUR);
 assert.equal(p.animals[0].an[1].wa,ctx.now+12*HOUR);
 assert.equal(p.animals[1].an[0].wa,ctx.now+12*HOUR);
});

test("animal care view exposes stable per-animal cards and bulk action counts",()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[
  {id:11,nm:"Luna",lv:2,fu:ctx.now,wa:ctx.now+12*HOUR},
  {id:12,fu:ctx.now+8*HOUR,wa:ctx.now, en:ctx.now-2*HOUR}
 ];
 const [group]=buildAnimalCareView(p,ctx.now);
 assert.equal(group.count,2);assert.equal(group.hungry,1);assert.equal(group.thirsty,1);assert.equal(group.sick,1);
 assert.deepEqual(group.animals.map(x=>x.id),[11,12]);
 assert.equal(group.animals[0].name,"Luna");assert.equal(group.animals[0].level,2);
 assert.equal(group.animals[1].sickUntil,ctx.now-2*HOUR+72*HOUR);
});

test("bulk feeding advances the daily feeding mission once per button action",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[{id:1,fu:ctx.now,wa:ctx.now},{id:2,fu:ctx.now,wa:ctx.now}];
 const tracked=[];const actions=createAnimalActionHandlers({track:async(...args)=>tracked.push(args)});
 await actions.alimentarTodos(ctx,p,{hours:12});
 assert.equal(tracked.length,1);assert.equal(tracked[0][2],"alimentar");
});

test("legacy group watering still spends one water unit for the whole species group",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[
  {id:1,fu:ctx.now,wa:ctx.now},
  {id:2,fu:ctx.now,wa:ctx.now}
 ];p.extra.ag=1;
 const actions=createAnimalActionHandlers({rng:()=>0.99});
 const out=await actions.regarAnimal(ctx,p,{animal:0,hours:12,via:"aguas"});
 assert.equal(out.scope,"group");assert.equal(out.quantity,2);assert.equal(p.extra.ag,0);
 assert.ok(p.animals[0].an.every(record=>record.wa===ctx.now+12*HOUR));
});
test("individual watering consumes its own water unit",async()=>{
 const p=player();p.animals[0].n=2;p.animals[0].an=[
  {id:1,fu:ctx.now,wa:ctx.now},
  {id:2,fu:ctx.now,wa:ctx.now}
 ];p.extra.ag=1;
 const actions=createAnimalActionHandlers({rng:()=>0.99});
 const out=await actions.regarAnimalIndividual(ctx,p,{animal:0,animalId:2,hours:12,via:"aguas"});
 assert.equal(out.scope,"individual");assert.equal(out.quantity,1);assert.equal(p.extra.ag,0);
 assert.equal(p.animals[0].an[0].wa,ctx.now);assert.equal(p.animals[0].an[1].wa,ctx.now+12*HOUR);
});

test("individual watering enforces the configured maximum water duration",async()=>{
 const p=player();p.animals[0].n=1;p.animals[0].an=[{id:1,fu:ctx.now,wa:ctx.now+12*HOUR}];
 const actions=createAnimalActionHandlers();
 await assert.rejects(()=>actions.regarAnimalIndividual(ctx,p,{animal:0,animalId:1,hours:24,via:"harv"}),/máximo es 24 h/);
});

test("bulk harvest watering charges only thirsty animals' proportional shares across corrals",async()=>{
 const p=player();
 p.animals[0].n=2;p.animals[0].an=[
  {id:1,fu:ctx.now+24*HOUR,wa:ctx.now+24*HOUR},
  {id:2,fu:ctx.now+24*HOUR,wa:ctx.now}
 ];
 p.animals[1].n=2;p.animals[1].an=[
  {id:1,fu:ctx.now+24*HOUR,wa:ctx.now},
  {id:2,fu:ctx.now+24*HOUR,wa:ctx.now}
 ];
 const actions=createAnimalActionHandlers({waterPrice:()=>15,rng:()=>0.99});
 const out=await actions.regarTodos(ctx,p,{hours:12,via:"harv"});
 assert.equal(out.quantity,3);
 assert.equal(p.harv,4978);
 assert.equal(p.animals[0].an[0].wa,ctx.now+24*HOUR);
 assert.equal(p.animals[0].an[1].wa,ctx.now+12*HOUR);
 assert.ok(p.animals[1].an.every(record=>record.wa===ctx.now+12*HOUR));
});
