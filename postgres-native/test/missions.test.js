import test from "node:test";
import assert from "node:assert/strict";
import {dayOf,weekOf,rollDailyMissions,trackMissionProgress,ensurePeriod,buildPeriodView,calPremio,calTier} from "../domains/missions.js";
const localMidnight=Date.UTC(2026,11,13,3,0,0);
function player(){return {extra:{}};}
test("Argentina day changes at 03:00 UTC",()=>{
 assert.equal(dayOf(localMidnight-1)+1,dayOf(localMidnight));
});
test("weekly boundary follows Monday in Argentina",()=>{
 const sunday=Date.UTC(2026,11,14,2,59,59),monday=Date.UTC(2026,11,14,3,0,0);
 assert.equal(weekOf(monday),weekOf(sunday)+1);
});
test("daily missions roll once per local day and preserve streak",()=>{
 const p=player();assert.equal(rollDailyMissions(p,localMidnight,{hasAnimals:true,hasStakes:true,adsAvailable:true}),true);
 p.extra.st=8;assert.equal(rollDailyMissions(p,localMidnight+1000),false);assert.equal(p.extra.st,8);
 assert.equal(rollDailyMissions(p,localMidnight+24*3_600_000),true);assert.equal(p.extra.st,2);
});
test("mission progress updates lifetime, daily and periodic counters",()=>{
 const p=player();rollDailyMissions(p,localMidnight,{hasAnimals:false,hasStakes:false,adsAvailable:false});
 trackMissionProgress(p,"cosechar",3,localMidnight);
 assert.equal(p.extra.lc.h,3);assert.equal(p.extra.q.find(x=>x.k==="cosechar").prog,3);
 assert.equal(ensurePeriod(p,"w",localMidnight).c.cosechar,3);
});
test("period view exposes all configured tiers and monthly streak rewards",()=>{
 const p=player();const view=buildPeriodView(p,localMidnight);
 assert.equal(view.w.list.find(x=>x.k==="cosechar").tiers.length,3);
 assert.equal(calTier(24),4);assert.deepEqual(calPremio(14),{c:0,q:1,harv:100});
});
