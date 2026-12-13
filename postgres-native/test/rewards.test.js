import test from "node:test";
import assert from "node:assert/strict";
import {claimDailyMission,claimDailyMissionBonus,claimMonthlyCalendarReward,claimPeriodicMissionReward} from "../domains/rewards.js";
import {dayOf,monthOf,dayOfMonth,periodKey,PERIODIC} from "../domains/missions.js";
const now=Date.UTC(2026,11,13,12);
const player=()=>({extra:{q:[{k:"cosechar",goal:5,prog:5,cl:false},{k:"sembrar",goal:6,prog:6,cl:false}],pm2:{}}});
test("daily quest claims validate progress, mark once and award XP",()=>{
 const p=player(),result=claimDailyMission(p,0,{award:(_p,r)=>r.q});
 assert.equal(result.premio,1);assert.equal(p.extra.q[0].cl,true);assert.equal(p.extra.gxp,10);
 assert.throws(()=>claimDailyMission(p,0),/Ya cobraste/);
});
test("daily bonus requires every mission and pays once",()=>{
 const p=player();assert.throws(()=>claimDailyMissionBonus(p),/Cobrá primero/);
 p.extra.q.forEach(q=>q.cl=true);const result=claimDailyMissionBonus(p,{award:(_p,r)=>r.q});
 assert.equal(result.premio,2);assert.equal(p.extra.bc,true);assert.equal(p.extra.gxp,10);
 assert.throws(()=>claimDailyMissionBonus(p),/Ya cobraste/);
});
test("calendar reward is once per Argentina local date",()=>{
 const p=player(),result=claimMonthlyCalendarReward(p,now,{award:(_p,r)=>r.q});
 assert.equal(result.day,dayOfMonth(now));assert.equal(result.month,monthOf(now));assert.equal(p.extra.rc,dayOf(now));
 assert.throws(()=>claimMonthlyCalendarReward(p,now),/Ya cobraste/);
});
test("periodic reward validates tier progress and prevents duplicate claims",()=>{
 const p=player(),tier=PERIODIC.w.defs.cosechar[0];p.extra.pm2.w={k:periodKey("w",now),c:{cosechar:tier.g},cl:[]};
 const result=claimPeriodicMissionReward(p,"w","cosechar",0,now,{award:(_p,r)=>r.q});
 assert.equal(result.premio,tier.r.q);assert.ok(p.extra.pm2.w.cl.includes("cosechar0"));
 assert.throws(()=>claimPeriodicMissionReward(p,"w","cosechar",0,now),/Ya cobraste/);
});
