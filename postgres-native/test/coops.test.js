import test from "node:test";
import assert from "node:assert/strict";
import {COOP_RULES,normalizeCoopName,canJoinCoop,ownerAfterMemberLeaves,cooperativeScore,cooperativeList,cooperativeView,claimCoopReward,applyCoopHelp,cooperativeVisitView} from "../domains/coops.js";
const H=3_600_000,now=Date.UTC(2026,11,13,12);
const farm=(name="Jugador")=>({name,banned:0,plots:[{c:0,rem:5*H,lt:now}],extra:{ag:2,rm:1,wa:[now-1],lc:{}}});
test("coop names trim and collapse whitespace but enforce legacy validation",()=>{
 assert.equal(normalizeCoopName("  Los   Girasoles  "),"Los Girasoles");
 assert.throws(()=>normalizeCoopName("ab"),/entre 3 y 20/);assert.throws(()=>normalizeCoopName("coop!"),/entre 3 y 20/);
});
test("membership rules reject duplicates, missing groups and full groups",()=>{
 assert.equal(canJoinCoop({memberCount:19}),true);
 assert.throws(()=>canJoinCoop({alreadyMember:true}),/Ya estás/);
 assert.throws(()=>canJoinCoop({exists:false}),/no existe/);
 assert.throws(()=>canJoinCoop({memberCount:20}),/llena/);
});
test("owner leaving transfers to earliest joiner or deletes an empty coop",()=>{
 assert.deepEqual(ownerAfterMemberLeaves({isOwner:true,members:[{playerId:3,joined:30},{playerId:2,joined:20}]}),{nextOwner:2,deleteCoop:false});
 assert.deepEqual(ownerAfterMemberLeaves({isOwner:true,members:[]}),{nextOwner:null,deleteCoop:true});
});
test("coop leaderboard sorts score then membership then id and caps at 15",()=>{
 const rows=Array.from({length:18},(_,i)=>({id:i+1,name:"C"+i,members:1,score:100-i}));
 assert.equal(cooperativeList(rows).length,15);assert.equal(cooperativeList(rows)[0].id,1);
});
test("coop view applies weekly goal and minimum membership age",()=>{
 const view=cooperativeView({coop:{id:1,name:"Campo",owner:1,joined:now-COOP_RULES.minDays*24*H},playerId:1,memberCount:2,weeklyScore:12000,week:5,now,memberRows:[{id:1,name:"Yo",score:9000,joined:1}]});
 assert.equal(view.canClaim,true);assert.equal(view.owner,true);assert.equal(view.list[0].me,true);
});
test("coop reward is claimed once and marks current week",()=>{
 const p={extra:{}};const result=claimCoopReward(p,{coopView:{canClaim:true,claimed:false,score:12000},week:8,award:(_p,reward)=>reward.harv});
 assert.equal(result.premio,500);assert.equal(p.extra.cw,8);
 assert.throws(()=>claimCoopReward(p,{coopView:{claimed:true},week:8}),/Ya cobraste/);
});
test("watering help spends helper water and records owner's watering counter",()=>{
 const helper=farm("Ayudante"),owner=farm("Dueño");
 const result=applyCoopHelp(helper,owner,{helperId:1,ownerId:2,action:"regar",plot:0,helperCoop:{id:7},ownerCoop:{id:7},now});
 assert.equal(helper.extra.ag,1);assert.equal(owner.extra.wa[0],now+12*H);assert.equal(owner.extra.lc.r,1);assert.equal(result.helpRemaining,4);
});
test("curing help spends helper remedy and resumes owner's crop",()=>{
 const helper=farm("Ayudante"),owner=farm("Dueño");owner.plots[0].en=true;
 applyCoopHelp(helper,owner,{helperId:1,ownerId:2,action:"curar",plot:0,helperCoop:{id:7},ownerCoop:{id:7},now});
 assert.equal(helper.extra.rm,0);assert.equal(owner.plots[0].en,undefined);assert.equal(owner.plots[0].sa,now);
});
test("help rejects cross-coop, sick watering and exhausted daily quota",()=>{
 const helper=farm(),owner=farm();owner.plots[0].en=true;
 assert.throws(()=>applyCoopHelp(helper,owner,{helperId:1,ownerId:2,action:"regar",plot:0,helperCoop:{id:1},ownerCoop:{id:2},now}),/compañeros/);
 assert.throws(()=>applyCoopHelp(helper,owner,{helperId:1,ownerId:2,action:"regar",plot:0,helperCoop:{id:1},ownerCoop:{id:1},now}),/curar/);
 assert.throws(()=>applyCoopHelp(helper,owner,{helperId:1,ownerId:2,action:"curar",plot:0,helperCoop:{id:1},ownerCoop:{id:1},usedToday:5,now}),/límite/);
});
test("coop visit exposes only public farm details and helper resources",()=>{
 const owner=farm("Dueño"),helper=farm("Ayudante");
 const view=cooperativeVisitView(owner,helper,{ownerId:2,coopName:"Campo",usedToday:2,now});
 assert.equal(view.plots[0].cropId,0);assert.equal(view.plots[0].dry,true);assert.equal(view.resources.waters,2);assert.equal(view.helpRemaining,3);
});
