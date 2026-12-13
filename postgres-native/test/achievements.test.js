import test from "node:test";
import assert from "node:assert/strict";
import {ACHIEVEMENTS,achievementProgress,achievementsView,achievementBadge,claimAchievement,claimTutorial,claimStreakMilestone} from "../domains/achievements.js";
const player=()=>({plots:Array(10).fill(null),animals:[{n:8},{n:2}],extra:{lc:{h:10,r:25,a:2},st:14,dc:["girasoles"]}});
test("achievement catalogue preserves all 17 legacy milestones",()=>{
 assert.equal(ACHIEVEMENTS.length,17);assert.equal(ACHIEVEMENTS.find(x=>x.id==="cos1").goal,10);
});
test("progress uses lifetime counters and calculated farm state",()=>{
 const p=player();
 assert.equal(achievementProgress(p,"h"),10);assert.equal(achievementProgress(p,"plots"),10);
 assert.equal(achievementProgress(p,"animals"),10);assert.equal(achievementProgress(p,"streak"),14);
 assert.equal(achievementProgress(p,"decor"),1);assert.equal(achievementProgress(p,"coop",{hasCoop:true}),1);
});
test("achievement view caps progress and shows claim state",()=>{
 const p=player();p.extra.lg=["cos1"];
 const view=achievementsView(p).find(x=>x.id==="cos1");
 assert.equal(view.prog,10);assert.equal(view.done,true);assert.equal(view.claimed,true);
});
test("badge selects the highest claimed tier",()=>{
 assert.equal(achievementBadge({lg:["cos1","cos2","reg2"]}),"🌊");
});
test("claiming an achievement is one-time and awards its exact reward",()=>{
 const p=player();let reward;
 const result=claimAchievement(p,"cos1",{award:(_p,r)=>{reward=r.harv;return "100 🌾";}});
 assert.equal(reward,100);assert.equal(result.premio,"100 🌾");assert.throws(()=>claimAchievement(p,"cos1"),/Ya cobraste/);
});
test("tutorial can be completed with or without its one-time reward",()=>{
 const p=player();assert.equal(claimTutorial(p,{skip:true}).premio,"");
 assert.throws(()=>claimTutorial(p),/Ya completaste/);
});
test("streak milestone validates streak and records the claim",()=>{
 const p=player();assert.throws(()=>claimStreakMilestone(p,30),/Necesitás una racha/);
 const result=claimStreakMilestone(p,14,{award:(_p,r)=>r.aguas});
 assert.equal(result.premio,3);assert.deepEqual(p.extra.sm,[14]);
});
