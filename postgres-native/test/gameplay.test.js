import test from "node:test";
import assert from "node:assert/strict";
import {HOUR,CROPS,FARM_RULES,addSeedLot,plantCrop,stepFarmPlots,waterPlot,harvestCrop,accrueStaking,takeSeedLot} from "../gameplay.js";

function farm(){return {level:25,harv:0,stake_t:0,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),stakes:Array(25).fill(0),stakeLots:Array.from({length:25},()=>({eligible:0,excluded:0})),earned:Array(25).fill(0),earnedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),plots:[null],extra:{wa:[0]}};}

test("all 25 crop definitions retain source prices, durations and staking rates",()=>{
 assert.equal(CROPS.length,25);assert.deepEqual([CROPS[0].hours,CROPS[0].reward,CROPS[0].price,CROPS[0].rate],[6,120,92,0.0005]);
 assert.deepEqual([CROPS[24].hours,CROPS[24].reward,CROPS[24].rate],[78,3000,0.00098]);
});
test("plant consumes one seed and water gates growth; harvest awards base yield",()=>{
 const p=farm();addSeedLot(p,0,1,"eligible");plantCrop(p,0,0,0,{rng:()=>0.99});
 stepFarmPlots(p,3*HOUR);assert.equal(p.plots[0].rem,6*HOUR);
 waterPlot(p,0,12,3*HOUR,{rng:()=>0.99});stepFarmPlots(p,9*HOUR);
 assert.equal(p.plots[0].rem,0);const result=harvestCrop(p,0);assert.equal(result.gain,120);assert.equal(p.harv,120);
});
test("planting preserves legacy growth multiplier, metadata and sickness RNG draw order",()=>{
 const p=farm(),draws=[0.99,0.01,0.5];let calls=0;
 addSeedLot(p,0,1,"eligible");
 plantCrop(p,0,0,100,{rng:()=>{calls++;return draws.shift();},growthMultiplier:2});
 assert.equal(calls,3);
 assert.deepEqual(p.plots[0],{c:0,rem:3*HOUR,tot:3*HOUR,lt:100,sa:100,x:false,sk:Math.round(3*HOUR*0.5)});
});
test("watering preserves the legacy lifetime counter and double-crop draw",()=>{
 const p=farm();addSeedLot(p,0,1);plantCrop(p,0,0,0,{rng:()=>0.99});
 waterPlot(p,0,12,0,{rng:()=>0,doubleChance:0.05});
 assert.equal(p.extra.lc.r,1);assert.equal(p.plots[0].x,true);
});
test("harvest applies event payout multiplier and legacy integer rounding",()=>{
 const p=farm();addSeedLot(p,0,1);plantCrop(p,0,0,0,{rng:()=>0.99});
 p.plots[0].rem=0;p.plots[0].x=true;
 const result=harvestCrop(p,0,{rewardMultiplier:1.25});
 assert.deepEqual(result,{gain:300,cropId:0});assert.equal(p.harv,300);
});
test("dry crop dies after six hours without water and cannot be harvested",()=>{
 const p=farm();addSeedLot(p,0,1);plantCrop(p,0,0,0,{rng:()=>0.99});
 stepFarmPlots(p,6*HOUR);assert.equal(p.plots[0].dead,true);
 assert.throws(()=>harvestCrop(p,0),/Se secó/);
});
test("excluded seed provenance survives staking accrual and cannot be silently converted",()=>{
 const p=farm();addSeedLot(p,0,10,"excluded");const lot=takeSeedLot(p,0,10,"excluded");
 p.stakes[0]=10;p.stakeLots[0]=lot;p.stake_t=0;accrueStaking(p,HOUR);
 assert.equal(p.earnedLots[0].eligible,0);assert.equal(p.earnedLots[0].excluded,0.005);
});
test("staking rewards split eligible and excluded lots proportionally",()=>{
 const p=farm();addSeedLot(p,0,10,"eligible");addSeedLot(p,0,10,"excluded");
 const a=takeSeedLot(p,0,20,"excluded");p.stakes[0]=20;p.stakeLots[0]=a;accrueStaking(p,HOUR);
 assert.equal(p.earnedLots[0].eligible,0.005);assert.equal(p.earnedLots[0].excluded,0.005);
});
