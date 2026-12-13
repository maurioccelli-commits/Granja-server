import test from "node:test";
import assert from "node:assert/strict";
import { createStakingActionHandlers } from "../application/staking-actions.js";
import { HOUR } from "../domains/crops.js";

function player(){return {extra:{gxp:0,lc:{}},seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),stakes:Array(25).fill(0),stakeLots:Array.from({length:25},()=>({eligible:0,excluded:0})),earned:Array(25).fill(0),earnedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),collects:Array(25).fill(0),stake_t:0,plots:[null]};}
const ctx={now:10*HOUR};
test("staking transfers seed provenance from inventory into principal",async()=>{
 const p=player();p.seeds[0]=10;p.seedLots[0]={eligible:4,excluded:6};let activity="";
 const actions=createStakingActionHandlers({track:(_c,_s,k)=>activity=k});
 await actions.stake(ctx,p,{crop:0,qty:5});
 assert.equal(p.seeds[0],5);assert.equal(p.stakes[0],5);assert.deepEqual(p.stakeLots[0],{eligible:0,excluded:5});assert.equal(activity,"stakear");
});
test("unstaking returns both eligible and excluded principal without changing provenance",async()=>{
 const p=player();p.stakes[0]=5;p.stakeLots[0]={eligible:2,excluded:3};
 await createStakingActionHandlers().unstake(ctx,p,{crop:0,qty:3});
 assert.equal(p.stakes[0],2);assert.equal(p.seeds[0],3);assert.deepEqual(p.seedLots[0],{eligible:0,excluded:3});
});
test("staking claims preserve excluded earned rewards and enforce per-crop cooldown",async()=>{
 const p=player();p.earned[0]=1;p.earnedLots[0]={eligible:0.4,excluded:0.6};
 const actions=createStakingActionHandlers();
 const result=await actions.cobrar(ctx,p,{crop:0});
 assert.deepEqual(result,{ok:true,crops:[{crop:"Zanahoria",qty:1}]});
 assert.equal(p.seeds[0],1);assert.deepEqual(p.seedLots[0],{eligible:0.4,excluded:0.6});assert.equal(p.collects[0],ctx.now);
 p.earned[0]=0.5;p.earnedLots[0]={eligible:0.5,excluded:0};
 await assert.rejects(()=>actions.cobrar({...ctx,now:ctx.now+HOUR},p,{crop:0}),/Podés cobrar/);
});
test("claim all only collects matured crops and fails when every reward is cooling down",async()=>{
 const p=player();p.earned[0]=1;p.earnedLots[0]={eligible:1,excluded:0};p.collects[0]=ctx.now;
 p.earned[1]=2;p.earnedLots[1]={eligible:0,excluded:2};
 const actions=createStakingActionHandlers();
 const out=await actions.cobrar({...ctx,now:ctx.now+HOUR},p,{});
 assert.deepEqual(out.crops,[{crop:"Papa",qty:2}]);assert.equal(p.earned[0],1);assert.equal(p.earned[1],0);
 await assert.rejects(()=>actions.cobrar({...ctx,now:ctx.now+2*HOUR},p,{crop:0}),/Podés cobrar/);
});
test("staking rejects locked crops and insufficient seed stock",async()=>{
 const p=player();p.extra.gxp=0;p.extra.gmax=0;p.seeds[5]=1;
 const actions=createStakingActionHandlers();
 await assert.rejects(()=>actions.stake(ctx,p,{crop:2,qty:1}),/Desbloqueás/);
 await assert.rejects(()=>actions.stake(ctx,p,{crop:0,qty:1}),/No hay semillas suficientes/);
});
