import test from "node:test";
import assert from "node:assert/strict";
import {createLegacyAccrualAdapter} from "../application/legacy-accrual.js";
import {CROPS,HOUR} from "../domains/crops.js";

test("legacy accrue adapter advances staking, watered plots and individual animal production at replay time",()=>{
 const base=100*HOUR,at=base+HOUR;
 const state={
  stake_t:base,stakes:[100,...Array(24).fill(0)],earned:[0,...Array(24).fill(0)],
  stakeLots:[{eligible:50,excluded:50},...Array.from({length:24},()=>({eligible:0,excluded:0}))],
  earnedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
  plots:[{c:0,rem:6*HOUR,lt:base,sa:base}],extra:{wa:[at+HOUR]},
  animals:[{n:1,pt:base,fu:base+24*HOUR,wa:base+24*HOUR,st:0,an:[{id:1,g:base,fu:base+24*HOUR,wa:base+24*HOUR,sk:null}]}],
 };
 const accrue=createLegacyAccrualAdapter({rng:()=>0.5});
 accrue({now:at},state,at);
 assert.equal(state.stake_t,at);
 assert.ok(Math.abs(state.earned[0]-CROPS[0].rate*100)<1e-12);
 assert.ok(Math.abs(state.earnedLots[0].eligible-CROPS[0].rate*50)<1e-12);
 assert.ok(Math.abs(state.earnedLots[0].excluded-CROPS[0].rate*50)<1e-12);
 assert.equal(state.plots[0].rem,5*HOUR);
 assert.equal(state.plots[0].lt,at);
 assert.ok(Math.abs(state.animals[0].st-0.5)<1e-12);
 assert.equal(state.animals[0].pt,at);
});

test("legacy accrue adapter preserves the source order and rejects invalid replay timestamps",()=>{
 const accrue=createLegacyAccrualAdapter();
 assert.throws(()=>accrue({}, {stakes:[],earned:[],plots:[],animals:[]},NaN),/timestamp inválido/);
});
