import test from "node:test";
import assert from "node:assert/strict";
import {createFarmerActionHandlers} from "../application/farmer-actions.js";

function player(){
 const seeds=Array(25).fill(0),seedLots=Array.from({length:25},()=>({eligible:0,excluded:0}));
 seeds[0]=5;seedLots[0]={eligible:3,excluded:2};
 return {harv:100,seeds,seedLots,extra:{}};
}
function ctx(now=1000){return {now,playerId:"77",client:{query:async()=>({rowCount:1})}};}

test("farmer free trial can be activated once and uses configured duration",async()=>{
 const p=player(),actions=createFarmerActionHandlers({cropCount:25,trialDays:2});
 const result=await actions["granjero/prueba"](ctx(),p);
 assert.equal(result.ok,true);assert.equal(p.extra.fm.tr,true);assert.equal(p.extra.fm.until,1000+2*24*3_600_000);
 await assert.rejects(()=>actions["granjero/prueba"](ctx(),p),/Ya usaste la prueba gratis/);
});

test("farmer settings validate unlocked crop and update only supported toggles",async()=>{
 const p=player(),actions=createFarmerActionHandlers({cropCount:25});
 const result=await actions["granjero/config"](ctx(),p,{crop:1,on:{pl:false,co:true,evil:true}});
 assert.equal(result.crop,1);assert.equal(p.extra.fm.on.pl,0);assert.equal(p.extra.fm.on.co,1);assert.equal("evil" in p.extra.fm.on,false);
 await assert.rejects(()=>actions["granjero/config"](ctx(),p,{crop:2}),/Desbloqueás/);
});

test("farmer seed transfer preserves eligible and excluded provenance in both directions",async()=>{
 const p=player(),actions=createFarmerActionHandlers({cropCount:25});
 await actions["granjero/semillas"](ctx(),p,{crop:0,qty:2});
 assert.equal(p.seeds[0],3);assert.deepEqual(p.extra.fm.sp[0],{eligible:3,excluded:2});
 await actions["granjero/semillas"](ctx(),p,{crop:0,qty:-1});
 assert.equal(p.seeds[0],4);assert.equal(p.extra.fm.sd[0],1);
 assert.deepEqual(p.seedLots[0],{eligible:3,excluded:1});
 assert.deepEqual(p.extra.fm.sp[0],{eligible:3,excluded:1});
});

test("water stock purchase validates quantity, applies discount and writes both ledger deltas",async()=>{
 const p=player(),ledger=[],actions=createFarmerActionHandlers({waterRules:{12:{harv:15},24:{harv:25}},modifiers:()=>({wdisc:0.2}),recordLedger:async(_ctx,entries)=>ledger.push(...entries)});
 const result=await actions["agua/comprar"](ctx(),p,{hours:24});
 assert.deepEqual(result,{ok:true,qty:2,cost:20,water:2});assert.equal(p.harv,80);assert.equal(p.extra.ag,2);
 assert.deepEqual(ledger.map(x=>[x.resource,x.delta]),[["harvest",-20],["water",2]]);
 await assert.rejects(()=>actions["agua/comprar"](ctx(),p,{qty:0}),/Cantidad inválida/);
});

test("notification preference toggles without affecting other player settings",async()=>{
 const p=player(),actions=createFarmerActionHandlers();
 assert.equal((await actions.avisos(ctx(),p,{on:false})).enabled,false);
 assert.equal((await actions.avisos(ctx(),p,{on:true})).enabled,true);
});
