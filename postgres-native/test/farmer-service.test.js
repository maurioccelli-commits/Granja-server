import test from "node:test";
import assert from "node:assert/strict";
import { createFarmerOfflineProcessor } from "../application/farmer-service.js";

const H=3_600_000;
const makePlayer=()=>({
  harv:0,seeds:[0],stakes:[0],earned:[0],plots:[null],animals:[{n:0}],
  extra:{d:0,wa:[0],fm:{until:100*H,lt:0,crop:0,sd:[0],sp:[{eligible:0,excluded:0}],on:{pl:0,co:0,re:0,al:0,cu:0},cnt:{co:0,si:0,re:0,al:0},tr:false}},
});
const completeWorkDependencies=(hooks,overrides={})=>({
  takeFarmerSeed:()=>true,plantCrop:(_crop,t)=>({c:0,rem:10,lt:t}),payCrop:()=>0,
  sickThreshold:()=>null,doubleAnimal:()=>{},doublePlot:()=>{},weekAdd:hooks.weekAdd,trackAction:()=>{},
  ...overrides,
});
const scoreSink=async()=>{};
const processOptions=(overrides={})=>({
  rollAt(){},accrueAt(){},persistWeeklyScore:scoreSink,
  workDependencies:(_ctx,_state,_farmer,_at,hooks)=>completeWorkDependencies(hooks),
  ...overrides,
});

test("offline farmer runs daily roll at request time, then accrual on historical replay clock",async()=>{
 const player=makePlayer(),events=[];
 const process=createFarmerOfflineProcessor(processOptions({
  rollAt:(_ctx,_player,at)=>events.push(["roll",at]),
  accrueAt:(_ctx,_player,at)=>events.push(["accrue",at]),
  nextTask:(_player,_farmer,at)=>at<2*H?2*H:Infinity,
 }));
 const result=await process({now:5*H},player);
 assert.deepEqual(events.map(x=>x[0]),["roll","accrue","accrue"]);
 assert.deepEqual(events.map(x=>x[1]),[5*H,0,2*H]);
 assert.equal(result.worked,false);
 assert.equal(player.extra.fm.lt,5*H);
});

test("offline farmer processor rejects missing legacy accrual or work adapters",()=>{
 assert.throws(()=>createFarmerOfflineProcessor({rollAt(){},workDependencies(){},persistWeeklyScore:scoreSink}),/accrueAt/);
 assert.throws(()=>createFarmerOfflineProcessor({rollAt(){},accrueAt(){},persistWeeklyScore:scoreSink}),/workDependencies/);
 assert.throws(()=>createFarmerOfflineProcessor({rollAt(){},accrueAt(){},workDependencies(){}}),/persistWeeklyScore/);
});

test("offline farmer processor uses injected work dependencies and awaits transaction-safe completion",async()=>{
 const player=makePlayer(),events=[];
 player.extra.fm.on={pl:1,co:0,re:0,al:0,cu:0};player.extra.fm.sd[0]=1;
 const process=createFarmerOfflineProcessor(processOptions({
  nextTask:(_p,_f,at)=>at<1?1:Infinity,
  workDependencies:(_ctx,_state,_farmer,at,hooks)=>completeWorkDependencies(hooks,{takeFarmerSeed:()=>{events.push(["seed",at]);return true;}}),
 }));
 const result=await process({now:2},player);
 assert.equal(result.worked,true);
 assert.deepEqual(events,[["seed",1]]);assert.equal(player.plots[0].lt,1);assert.equal(player.extra.fm.lt,2);
});

test("offline farmer processor refuses silent no-op defaults for economy and double-production rules",async()=>{
 const player=makePlayer();player.extra.fm.on={pl:1,co:0,re:0,al:0,cu:0};player.extra.fm.sd[0]=1;
 const process=createFarmerOfflineProcessor(processOptions({
  nextTask:()=>1,
  workDependencies:(_ctx,_state,_farmer,_at,hooks)=>({
   takeFarmerSeed:()=>true,plantCrop:()=>null,payCrop:()=>0,weekAdd:hooks.weekAdd,
  }),
 }));
 await assert.rejects(()=>process({now:2},player),/sickThreshold, doubleAnimal, doublePlot, trackAction/);
});

test("offline farmer persists harvest ranking score after replay using the transaction callback",async()=>{
 const player=makePlayer(),persisted=[];
 player.plots[0]={c:0,rem:0,x:false};
 player.extra.fm.on={pl:0,co:1,re:0,al:0,cu:0};
 const process=createFarmerOfflineProcessor(processOptions({
  now:undefined,
  nextTask:(_p,_f,at)=>at<1?1:Infinity,
  workDependencies:(_ctx,_state,_farmer,_at,hooks)=>completeWorkDependencies(hooks,{payCrop:()=>25}),
  persistWeeklyScore:async(ctx,state,points)=>persisted.push({now:ctx.now,points,player:state}),
 }));
 await process({now:2},player);
 assert.equal(persisted.length,1);
 assert.equal(persisted[0].now,2);
 assert.equal(persisted[0].points,25);
 assert.equal(player.harv,25);
});

test("offline farmer rejects asynchronous accrual and work callbacks instead of leaking mutations",async()=>{
 const player=makePlayer();
 const asyncAccrual=createFarmerOfflineProcessor(processOptions({accrueAt:async()=>{}}));
 await assert.rejects(()=>asyncAccrual({now:2},player),/accrueAt debe ser síncrono/);
 const player2=makePlayer();player2.extra.fm.on={pl:1,co:0,re:0,al:0,cu:0};player2.extra.fm.sd[0]=1;
 const asyncSeed=createFarmerOfflineProcessor(processOptions({
  nextTask:(_p,_f,at)=>at<1?1:Infinity,
  workDependencies:(_ctx,_state,_farmer,_at,hooks)=>completeWorkDependencies(hooks,{takeFarmerSeed:async()=>true}),
 }));
 await assert.rejects(()=>asyncSeed({now:2},player2),/takeFarmerSeed debe ser síncrono/);
});
