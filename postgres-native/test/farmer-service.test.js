import test from "node:test";
import assert from "node:assert/strict";
import { createFarmerOfflineProcessor } from "../application/farmer-service.js";

const H=3_600_000;
const makePlayer=()=>({
  harv:0,seeds:[0],stakes:[0],earned:[0],plots:[null],animals:[{n:0}],
  extra:{d:0,wa:[0],fm:{until:100*H,lt:0,crop:0,sd:[0],sp:[{eligible:0,excluded:0}],on:{pl:0,co:0,re:0,al:0,cu:0},cnt:{co:0,si:0,re:0,al:0},tr:false}},
});
const completeWorkDependencies=(overrides={})=>({
  takeFarmerSeed:()=>true,
  plantCrop:(_crop,t)=>({c:0,rem:10,lt:t}),
  payCrop:()=>0,
  sickThreshold:()=>null,
  doubleAnimal:()=>{},
  doublePlot:()=>{},
  weekAdd:()=>{},
  trackAction:()=>{},
  ...overrides,
});

test("offline farmer processor replays roll, accrual and work in chronological order",()=>{
 const player=makePlayer(),events=[];
 const process=createFarmerOfflineProcessor({
  rollAt:(_ctx,_player,at)=>events.push(["roll",at]),
  accrueAt:(_ctx,_player,at)=>events.push(["accrue",at]),
  nextTask:(_player,_farmer,at)=>at<2*H?2*H:Infinity,
  workDependencies:(_ctx,_state,_farmer,at)=>completeWorkDependencies({
   trackAction:()=>events.push(["track",at]),
  }),
 });
 const result=process({now:5*H},player);
 assert.deepEqual(events.map(x=>x[0]),["roll","accrue","accrue"]);
 assert.deepEqual(events.map(x=>x[1]),[0,0,2*H]);
 assert.equal(result.worked,false);
 assert.equal(player.extra.fm.lt,5*H);
});

test("offline farmer processor rejects missing legacy accrual or work adapters",()=>{
 assert.throws(()=>createFarmerOfflineProcessor({rollAt(){},workDependencies(){}}),/accrueAt/);
 assert.throws(()=>createFarmerOfflineProcessor({rollAt(){},accrueAt(){}}),/workDependencies/);
});

test("offline farmer processor uses injected work dependencies and keeps execution synchronous",()=>{
 const player=makePlayer(),events=[];
 player.extra.fm.on={pl:1,co:0,re:0,al:0,cu:0};
 player.extra.fm.sd[0]=1;
 const process=createFarmerOfflineProcessor({
  rollAt(){},
  accrueAt(){},
  nextTask:(_p,_f,at)=>at<1?1:Infinity,
  workDependencies:(_ctx,_state,_farmer,at)=>completeWorkDependencies({
   takeFarmerSeed:()=>{events.push(["seed",at]);return true;},
  }),
 });
 const result=process({now:2},player);
 assert.equal(typeof result.then,"undefined");
 assert.equal(result.worked,true);
 assert.deepEqual(events,[["seed",1]]);
 assert.equal(player.plots[0].lt,1);
 assert.equal(player.extra.fm.lt,2);
});

test("offline farmer processor refuses silent no-op defaults for economy and double-production rules",()=>{
 const player=makePlayer();
 player.extra.fm.on={pl:1,co:0,re:0,al:0,cu:0};
 player.extra.fm.sd[0]=1;
 const process=createFarmerOfflineProcessor({
  rollAt(){},
  accrueAt(){},
  nextTask:()=>1,
  workDependencies:()=>({takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>0}),
 });
 assert.throws(()=>process({now:2},player),/sickThreshold, doubleAnimal, doublePlot, weekAdd, trackAction/);
});
