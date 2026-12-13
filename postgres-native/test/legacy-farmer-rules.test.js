import test from "node:test";
import assert from "node:assert/strict";
import {createLegacyFarmerWorkDependencies} from "../application/legacy-farmer-rules.js";
import {CROPS,HOUR} from "../domains/crops.js";

const makeRules=({random=[0.01],modsAt=()=>({})}={})=>{
 const draws=[...random],seen=[];
 const deps=createLegacyFarmerWorkDependencies({
  context:{requestId:"farmer-test"},state:{},
  rng:()=>draws.length?draws.shift():0.99,
  modifiersAt:(_ctx,_state,at)=>{seen.push(at);return modsAt(at);},
  trackAction:()=>{},weekAdd:()=>{},
 });
 return {deps,seen,remaining:()=>draws.length};
};

test("legacy farmer consumes excluded seed provenance before eligible seed provenance",()=>{
 const {deps}=makeRules();
 const farmer={sd:[3],sp:[{eligible:2,excluded:1}]};
 const result=deps.takeFarmerSeed(farmer,0,2);
 assert.deepEqual(result,{excluded:1,eligible:1});
 assert.equal(farmer.sd[0],1);
 assert.deepEqual(farmer.sp[0],{eligible:1,excluded:0});
});

test("legacy farmer planting preserves growth modifiers and legacy random draw order",()=>{
 const {deps,seen}=makeRules({random:[0.01,0.99,0.5],modsAt:()=>({grow:2,dbl:0})});
 const plot=deps.plantCrop(0,10*HOUR);
 assert.equal(plot.rem,Math.round(CROPS[0].hours*HOUR/2));
 assert.equal(plot.x,true);
 assert.ok(plot.sk>0);
 assert.deepEqual(seen,[10*HOUR]);
});

test("legacy farmer payout applies the historical reward modifier",()=>{
 const {deps,seen}=makeRules({modsAt:()=>({rew:2.5})});
 assert.equal(deps.payCrop({c:0,x:true},7*HOUR),Math.round(CROPS[0].reward*2*2.5));
 assert.deepEqual(seen,[7*HOUR]);
});

test("legacy farmer sickness uses the configured exponential 72-hour threshold",()=>{
 const {deps}=makeRules({random:[0]});
 assert.equal(deps.sickThreshold(),HOUR);
});

test("legacy farmer double production uses replay time and rolls each healthy animal independently",()=>{
 const {deps,seen}=makeRules({random:[0.01,0.99],modsAt:at=>({dbl:at===5*HOUR?0.1:0})});
 const group={an:[{id:1},{id:2,en:1}]};
 deps.doubleAnimal(group,17*HOUR,5*HOUR);
 assert.equal(group.an[0].dx,17*HOUR);
 assert.equal(group.an[1].dx,undefined);
 assert.deepEqual(seen,[5*HOUR]);
});

test("legacy farmer plot double-production uses the historical event/weather chance",()=>{
 const {deps,seen}=makeRules({random:[0.01],modsAt:()=>({dbl:0.2})});
 const plot={x:false};
 deps.doublePlot({},0,plot,9*HOUR);
 assert.equal(plot.x,true);
 assert.deepEqual(seen,[9*HOUR]);
});
