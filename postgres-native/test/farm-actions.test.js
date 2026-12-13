import test from "node:test";
import assert from "node:assert/strict";
import { createFarmActionHandlers } from "../application/farm-actions.js";
import { HOUR } from "../domains/crops.js";

function state(){return {level:25,harv:10000,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),plots:[null],extra:{wa:[0]}};}
function context(now=1000){return {now,playerId:"123"};}

test("planting uses eligible legacy stock order, growth and double modifiers and tracks activity",async()=>{
 const p=state();p.seeds[0]=1;p.seedLots[0]={eligible:1,excluded:0};let tracked="";
 const actions=createFarmActionHandlers({rng:()=>0.99,modifiers:()=>({grow:2,dbl:0.1}),track:(_c,_s,k)=>tracked=k});
 const out=await actions.sembrar(context(),p,{plot:0,crop:0});
 assert.equal(out.ok,true);assert.equal(p.seeds[0],0);assert.equal(p.plots[0].rem,3*HOUR);assert.equal(p.plots[0].x,false);assert.equal(tracked,"sembrar");
});

test("harvest applies event payout, XP and weekly score callbacks",async()=>{
 const p=state();p.plots[0]={c:0,rem:0,tot:6*HOUR,lt:0,sa:0,x:false};let xp=0,score=0;
 const actions=createFarmActionHandlers({modifiers:()=>({rew:1.5}),awardXp:(_c,_s,n)=>xp+=n,addWeeklyScore:(_c,_s,n)=>score+=n});
 const out=await actions.cosechar(context(),p,{plot:0});
 assert.equal(out.gain,180);assert.equal(p.harv,10180);assert.equal(xp,10);assert.equal(score,180);assert.equal(p.plots[0],null);
});

test("purchasing seeds charges discounted price and marks provenance eligible",async()=>{
 const p=state();const actions=createFarmActionHandlers({modifiers:()=>({sdisc:0.5})});
 const out=await actions.comprarSemilla(context(),p,{crop:0,qty:2});
 assert.equal(out.cost,92);assert.equal(p.seeds[0],2);assert.equal(p.seedLots[0].eligible,2);
});

test("plot purchase charges progressive cost and grants twelve hours of water",async()=>{
 const p=state();const actions=createFarmActionHandlers();
 const out=await actions.parcela(context(1000),p);
 assert.deepEqual(out,{ok:true,plot:1,cost:500});assert.equal(p.plots.length,2);assert.equal(p.extra.wa[1],1000+12*HOUR);
});

test("watering uses stored water units and counts all selected plots",async()=>{
 const p=state();p.plots=[{c:0,rem:6*HOUR,tot:6*HOUR,lt:0,sa:0,x:false},{c:1,rem:9*HOUR,tot:9*HOUR,lt:0,sa:0,x:false}];p.extra.wa=[0,0];p.extra.ag=3;
 const actions=createFarmActionHandlers({rng:()=>0.99});
 const out=await actions.regar(context(1000),p,{plot:"todas",hours:12,via:"aguas"});
 assert.deepEqual(out.plots,[0,1]);assert.equal(p.extra.ag,1);assert.equal(p.extra.lc.r,2);
});

test("dry plot removal only clears dead plots and their water",async()=>{
 const p=state();p.plots.push({c:0,rem:0,dead:true});p.extra.wa.push(999);
 const actions=createFarmActionHandlers();
 const out=await actions.tirar(context(),p,{todas:true});
 assert.deepEqual(out.plots,[1]);assert.equal(p.plots[1],null);assert.equal(p.extra.wa[1],0);
});

test("watering charges legacy tariff with one combined discount and base double chance",async()=>{
 const p=state();p.plots[0]={c:0,rem:6*HOUR,tot:6*HOUR,lt:0,sa:0,x:false};p.extra.wa=[0];let draws=0;
 const actions=createFarmActionHandlers({rng:()=>{draws++;return 0.99;},modifiers:()=>({wdisc:0.5,dbl:0})});
 const out=await actions.regar(context(1000),p,{plot:0,hours:12});
 assert.equal(p.harv,10000-8);assert.equal(draws,1);assert.deepEqual(out.plots,[0]);
});
test("crop unlock derives from legacy lifetime harvest XP rather than defaulting to all crops",async()=>{
 const p=state();p.extra.gxp=0;p.extra.gmax=0;p.seeds[5]=1;p.level=25;
 const actions=createFarmActionHandlers();
 await assert.rejects(()=>actions.comprarSemilla(context(),p,{crop:2,qty:1}),/Desbloqueás/);
});

test("farm actions reject locked crops and insufficient harvest",async()=>{
 const p=state();const actions=createFarmActionHandlers({isCropUnlocked:()=>false});
 await assert.rejects(()=>actions.comprarSemilla(context(),p,{crop:0,qty:1}),/Desbloqueás/);
 p.harv=0;const basic=createFarmActionHandlers();
 await assert.rejects(()=>basic.parcela(context(),p),/Necesitás/);
});

test("planting ledger records which seed provenance was consumed",async()=>{
 const p=state();p.seeds[0]=2;p.seedLots[0]={eligible:1,excluded:1};let entries;
 const actions=createFarmActionHandlers({rng:()=>0.99,recordLedger:async(_ctx,value)=>{entries=value;}});
 await actions.sembrar(context(),p,{plot:0,crop:0});
 assert.deepEqual(entries[0].metadata.provenance,{eligible:0,excluded:1});
});
