import test from "node:test";
import assert from "node:assert/strict";
import {createInitialPlayerState} from "../application/player-state.js";
import {CROPS} from "../domains/crops.js";
import {ANIMALS} from "../domains/animals.js";

test("initial PostgreSQL player state matches legacy starting plots, seeds, water and empty corrals",()=>{
 const now=1_800_000_000_000,state=createInitialPlayerState(now);
 assert.equal(state.harv,0);
 assert.equal(state.stake_t,now);
 assert.equal(state.plots.length,3);
 assert.deepEqual(state.plots,[null,null,null]);
 assert.equal(state.seeds.length,CROPS.length);
 assert.equal(state.seeds[0],10);
 assert.equal(state.seedLots[0].eligible,10);
 assert.equal(state.seedLots[0].excluded,0);
 assert.equal(state.seeds.slice(1).reduce((sum,value)=>sum+value,0),0);
 assert.equal(state.stakes.length,CROPS.length);
 assert.equal(state.earned.length,CROPS.length);
 assert.equal(state.extra.wa.length,3);
 assert.ok(state.extra.wa.every(until=>until===now+24*3_600_000));
 assert.equal(state.animals.length,ANIMALS.length);
 assert.ok(state.animals.every(group=>group.n===0&&group.fu===0&&group.wa===0&&group.pt===0&&group.st===0));
 assert.deepEqual(state.extra.pr,Array(ANIMALS.length).fill(0));
});

test("initial player state accepts configured starting seeds and plot count without provenance leakage",()=>{
 const state=createInitialPlayerState(100,{startSeeds:17,startPlots:5});
 assert.equal(state.seeds[0],17);
 assert.equal(state.seedLots[0].eligible,17);
 assert.equal(state.extra.wa.length,5);
 assert.equal(state.plots.length,5);
});

test("initial player state rejects invalid bootstrap values",()=>{
 assert.throws(()=>createInitialPlayerState(NaN),/Timestamp inicial/);
 assert.throws(()=>createInitialPlayerState(1,{startSeeds:-1}),/Semillas iniciales/);
 assert.throws(()=>createInitialPlayerState(1,{startPlots:26}),/Parcelas iniciales/);
});
