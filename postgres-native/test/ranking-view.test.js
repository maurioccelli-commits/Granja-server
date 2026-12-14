import test from "node:test";
import assert from "node:assert/strict";
import {buildLegacyRankingView} from "../application/ranking-view.js";
import {weekOf,HOUR,TZ_OFFSET} from "../domains/missions.js";

const now=Date.UTC(2026,11,14,12);
function fixture(){
 const calls=[];
 const pool={query:async(sql,args=[])=>{
  calls.push({sql,args});
  if(sql.includes("FROM weekly_scores s JOIN players"))return {rows:[
   {id:"77",score:"150.8",name:"Player Seven",state:{extra:{st:5}}},
   {id:"88",score:"100.2",name:"Player Eight",state:{extra:{st:2}}},
  ]};
  if(sql.includes("FROM monthly_scores s JOIN players"))return {rows:[
   {id:"88",score:"500.4",name:"Player Eight",state:{extra:{st:2}}},
   {id:"77",score:"300.9",name:"Player Seven",state:{extra:{st:5}}},
  ]};
  if(sql.includes("SELECT score FROM weekly_scores"))return {rows:[{score:"150.8"}]};
  if(sql.includes("SELECT score FROM monthly_scores"))return {rows:[{score:"300.9"}]};
  if(sql.includes("COUNT(*)::int AS n FROM weekly_scores"))return {rows:[{n:1}]};
  if(sql.includes("COUNT(*)::int AS n FROM monthly_scores"))return {rows:[{n:0}]};
  if(sql.includes("SELECT id,name,state FROM players"))return {rows:[
   {id:"77",name:"Player Seven",state:{stakes:[1,2]}},
   {id:"88",name:"Player Eight",state:{stakes:[4,0]}},
   {id:"99",name:"Player Nine",state:{stakes:[10]}},
  ]};
  throw new Error("Unexpected query: "+sql);
 }};
 return {pool,calls};
}

test("legacy ranking projection returns weekly, monthly and staked leaderboards with personal ranks",async()=>{
 const {pool,calls}=fixture();
 const result=await buildLegacyRankingView(pool,"77",now,{crops:[{price:100},{price:200}]});
 assert.deepEqual(result.prizes,[5000,3000,1500]);
 assert.equal(result.weekly.top[0].me,true);assert.equal(result.weekly.top[0].score,150);
 assert.deepEqual(result.weekly.me,{rank:2,score:150});
 assert.deepEqual(result.monthly.me,{rank:1,score:300});
 assert.deepEqual(result.staked.top.map(x=>x.name),["Player Nine","Player Seven","Player Eight"]);
 assert.deepEqual(result.staked.me,{rank:2,score:500});
 assert.equal(result.weekEnds,(weekOf(now)*7-3+7)*24*HOUR+TZ_OFFSET);
 assert.ok(calls.length>=7);
});

test("ranking projection supports a player with no scores or staked seeds",async()=>{
 const {pool}=fixture();
 pool.query=async(sql)=>{
  if(sql.includes("SELECT state FROM players"))return {rows:[{id:"77",name:"Player Seven",state:{stakes:[]}}]};
  if(sql.includes("FROM weekly_scores s JOIN players"))return {rows:[]};
  if(sql.includes("FROM monthly_scores s JOIN players"))return {rows:[]};
  if(sql.includes("SELECT score FROM weekly_scores")||sql.includes("SELECT score FROM monthly_scores"))return {rows:[]};
  return {rows:[{n:0}]};
 };
 const result=await buildLegacyRankingView(pool,"77",now,{crops:[]});
 assert.deepEqual(result.weekly,{top:[],me:null});
 assert.deepEqual(result.monthly.top,[]);
 assert.equal(result.staked.me,null);
});
