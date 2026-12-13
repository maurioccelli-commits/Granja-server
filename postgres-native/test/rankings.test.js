import test from "node:test";
import assert from "node:assert/strict";
import {rankingPodium,findWeeklyPrize,findMonthlyPrize,claimWeeklyPrize,claimMonthlyPrize,WEEKLY_PRIZES,MONTHLY_PRIZES} from "../domains/rankings.js";
const player={id:"9007199254740993",harv:0,extra:{}};
const rows=[
 {playerId:"9007199254740994",score:100,banned:0},
 {playerId:"9007199254740993",score:100,banned:0},
 {playerId:"9007199254740992",score:90,banned:1},
 {playerId:"9007199254740995",score:80,banned:0}
];
test("podium excludes banned and zero-score players and breaks ties by exact numeric ID",()=>{
 assert.deepEqual(rankingPodium(rows,player.id),{rank:2,score:100});
});
test("weekly prize searches oldest unclaimed week first within four-week window",()=>{
 const result=findWeeklyPrize(player,10,week=>week===7?rows:[]);
 assert.deepEqual(result,{week:7,rank:2,harv:WEEKLY_PRIZES[1]});
});
test("monthly prize searches only the latest three closed months",()=>{
 const result=findMonthlyPrize(player,20,month=>month===18?rows:[]);
 assert.deepEqual(result,{month:18,rank:2,harv:MONTHLY_PRIZES[1]});
});
test("weekly and monthly claims update the corresponding claim cursor",()=>{
 const p={id:player.id,harv:0,extra:{}};
 assert.equal(claimWeeklyPrize(p,10,week=>week===7?rows:[]).week,7);assert.equal(p.extra.pw,7);assert.equal(p.harv,3000);
 assert.equal(claimMonthlyPrize(p,20,month=>month===18?rows:[]).month,18);assert.equal(p.extra.pm,18);assert.equal(p.harv,13000);
});
test("claims fail when no eligible podium prize is pending",()=>{
 const p={id:"99",harv:0,extra:{}};
 assert.throws(()=>claimWeeklyPrize(p,10,()=>[]),/premio semanal/);
 assert.throws(()=>claimMonthlyPrize(p,20,()=>[]),/premio mensual/);
});
