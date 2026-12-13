import test from "node:test";
import assert from "node:assert/strict";
import {buildRankingPrizeViews} from "../application/ranking-prize-view.js";
import {weekOf,monthOf} from "../domains/missions.js";

function mockClient(weekly=[],monthly=[]){
 const calls=[];
 return {calls,async query(sql,params){
  calls.push({sql,params});
  return {rows:sql.includes("weekly_scores")?weekly:monthly};
 }};
}

test("ranking prize projection selects oldest unclaimed podium with legacy tie-break",async()=>{
 const now=Date.UTC(2026,11,13);
 const week=weekOf(now),month=monthOf(now);
 const client=mockClient([
  {period:week-2,player_id:"20",score:100},
  {period:week-2,player_id:"10",score:100},
  {period:week-2,player_id:"30",score:90},
  {period:week-1,player_id:"7",score:500},
 ],[
  {period:month-1,player_id:"2",score:1000},
  {period:month-1,player_id:"9",score:900},
  {period:month-1,player_id:"10",score:950},
 ]);
 const result=await buildRankingPrizeViews(client,{id:"10",extra:{pw:week-4,pm:month-2}},now);
 assert.deepEqual(result.prize,{week:week-2,rank:1,harv:5000});
 assert.deepEqual(result.prizeM,{month:month-1,rank:2,harv:10000});
 assert.equal(client.calls.length,2);
});

test("ranking prize projection returns null and skips empty range queries",async()=>{
 const now=Date.UTC(2026,11,13),week=weekOf(now),month=monthOf(now);
 const client=mockClient();
 const result=await buildRankingPrizeViews(client,{id:"5",extra:{pw:week-1,pm:month-1}},now);
 assert.deepEqual(result,{prize:null,prizeM:null});
 assert.equal(client.calls.length,0);
});

test("ranking prize projection respects already claimed period watermarks",async()=>{
 const now=Date.UTC(2026,11,13),week=weekOf(now),month=monthOf(now);
 const client=mockClient(
  [{period:week-1,player_id:"5",score:100}],
  [{period:month-1,player_id:"5",score:100}],
 );
 const result=await buildRankingPrizeViews(client,{id:"5",extra:{pw:week-1,pm:month-1}},now);
 assert.deepEqual(result,{prize:null,prizeM:null});
 assert.equal(client.calls.length,0);
});
