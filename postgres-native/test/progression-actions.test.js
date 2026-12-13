import test from "node:test";
import assert from "node:assert/strict";
import {createProgressionActionHandlers,buildProgressionViews} from "../application/progression-actions.js";
import {weekOf,monthOf,HOUR} from "../domains/missions.js";
import {ANIMALS} from "../domains/animals.js";
import {CROPS} from "../domains/crops.js";

function stateFixture(now){
 return {
  id:"123",harv:0,seeds:Array(CROPS.length).fill(0),seedLots:Array.from({length:CROPS.length},()=>({eligible:0,excluded:0})),
  stakes:Array(CROPS.length).fill(0),stakeLots:Array.from({length:CROPS.length},()=>({eligible:0,excluded:0})),
  earned:Array(CROPS.length).fill(0),earnedLots:Array.from({length:CROPS.length},()=>({eligible:0,excluded:0})),
  plots:[null,null,null],collects:Array(CROPS.length).fill(0),animals:ANIMALS.map(()=>({n:0,fu:0,wa:0,pt:0,st:0,an:[]})),
  extra:{wa:[now+24*HOUR,now+24*HOUR,now+24*HOUR],ag:0,rm:0,pr:ANIMALS.map(()=>0),lc:{h:0}},
 };
}
const context=(now,client={query:async()=>({rows:[],rowCount:0})})=>({now,client,playerId:"123",requestId:"request-123",route:"test"});

test("daily mission and bonus rewards update eligible seed provenance, XP and ledger atomically",async()=>{
 const now=1_800_000_000_000,state=stateFixture(now),entries=[];
 state.extra.q=[{k:"cosechar",goal:5,prog:5,cl:false}];
 const actions=createProgressionActionHandlers({recordLedger:async(_ctx,rows)=>entries.push(...rows)});
 const result=await actions["mision/cobrar"](context(now),state,{i:0});
 assert.equal(state.seeds[0],1);assert.deepEqual(state.seedLots[0],{eligible:1,excluded:0});
 assert.equal(state.extra.gxp,10);assert.equal(state.extra.q[0].cl,true);assert.equal(result.premio,"1 × semilla");
 assert.equal(entries[0].resource,"seed:0");assert.equal(entries[0].delta,1);
 state.extra.q[0].cl=true;
 const bonus=await actions["mision/bonus"](context(now),state);
 assert.equal(state.seeds[1],2);assert.equal(state.harv,1);assert.equal(state.extra.gxp,20);
 assert.equal(bonus.premio,"1 🌾 · 2 × semilla");
});

test("monthly calendar and periodic claims preserve one-time claims and grant correct rewards",async()=>{
 const now=Date.UTC(2026,11,13,12),state=stateFixture(now),actions=createProgressionActionHandlers();
 const daily=await actions["racha/cobrar"](context(now),state);
 assert.equal(state.extra.cal.d.includes(13),true);assert.equal(state.seeds[0],2);
 assert.equal(daily.day,13);
 state.extra.pm2={w:{k:weekOf(now),c:{cosechar:60},cl:[]}};
 const periodic=await actions["mision/periodica"](context(now),state,{p:"w",k:"cosechar",t:1});
 assert.equal(state.seeds[1],2);assert.equal(state.extra.pm2.w.cl.includes("cosechar1"),true);
});

test("tutorial, streak milestones and achievements use one-time reward claims",async()=>{
 const now=1_800_000_000_000,state=stateFixture(now),actions=createProgressionActionHandlers();
 const tutorial=await actions["tutorial/fin"](context(now),state,{});
 assert.equal(state.extra.tu,1);assert.equal(state.harv,100);assert.equal(state.extra.ag,2);
 state.extra.st=14;
 await actions["racha/hito"](context(now),state,{d:14});
 assert.equal(state.extra.rm,1);assert.equal(state.extra.ag,5);
 state.extra.lc.h=10;
 const achievement=await actions["logro/reclamar"](context(now,{query:async(sql)=>sql.includes("code_redemptions")?{rows:[{n:0}],rowCount:1}:{rows:[],rowCount:0}}),state,{logro:"cos1"});
 assert.equal(state.extra.lg.includes("cos1"),true);assert.equal(state.harv,200);
 assert.ok(achievement.premio.includes("🌾"));
});

test("weekly prize claim uses PostgreSQL score ordering and persists the claimed week",async()=>{
 const now=1_800_000_000_000,state=stateFixture(now),week=weekOf(now),entries=[];
 const client={query:async(sql)=>({rows:[
  {week_key:week-1,player_id:"2",score:200,banned:false},
  {week_key:week-1,player_id:"123",score:100,banned:false},
 ],rowCount:2})};
 const actions=createProgressionActionHandlers({recordLedger:async(_ctx,rows)=>entries.push(...rows)});
 const prize=await actions["ranking/premio"](context(now,client),state);
 assert.deepEqual(prize,{week:week-1,rank:2,harv:3000});
 assert.equal(state.harv,3000);assert.equal(state.extra.pw,week-1);
 assert.equal(entries[0].delta,3000);
});

test("animal order delivery consumes stock, pays event-adjusted bonus and updates ranking scores",async()=>{
 const now=1_800_000_000_000,state=stateFixture(now),week=weekOf(now),entries=[],scores=[];
 state.animals[0].n=1;state.extra.pr[0]=2;
 state.extra.po={w:week,ty:[0],l:[{id:0,it:[{i:0,q:1}],dn:false}]};
 const actions=createProgressionActionHandlers({recordLedger:async(_ctx,rows)=>entries.push(...rows),addWeeklyScore:async(_ctx,_state,score)=>scores.push(score)});
 const result=await actions["pedido/entregar"]({...context(now),modifiers:{ani:2}},state,{id:0});
 assert.equal(result.reward,17);assert.equal(state.extra.pr[0],1);assert.equal(state.harv,17);
 assert.deepEqual(scores,[17]);assert.ok(entries.some(entry=>entry.resource==="animal_product:0"&&entry.delta===-1));
});

test("progression views calculate true rank beyond the top twenty",async()=>{
 const now=1_800_000_000_000,player={id:"999",name:"Me"},state=stateFixture(now);
 const top=Array.from({length:20},(_,i)=>({player_id:String(i+1),score:100-i,name:"P"+i,state:{extra:{}}}));
 let mineQueries=0;
 const client={query:async(sql)=>{
  if(sql.includes("code_redemptions"))return {rows:[{n:0}],rowCount:1};
  if(sql.includes("coop_members"))return {rows:[],rowCount:0};
  if(sql.includes("ORDER BY s.score DESC"))return {rows:top,rowCount:20};
  if(sql.includes("SELECT score FROM weekly_scores"))return {rows:[{score:50}],rowCount:1};
  if(sql.includes("SELECT score FROM monthly_scores"))return {rows:[{score:30}],rowCount:1};
  if(sql.includes("COUNT(*)::int AS n")){mineQueries++;return {rows:[{n:25}],rowCount:1};}
  return {rows:[],rowCount:0};
 }};
 const view=await buildProgressionViews(client,player,state,now);
 assert.equal(view.ranking.mine.rank,26);assert.equal(view.ranking.monthMine.rank,26);
 assert.equal(view.ranking.top.length,20);assert.equal(mineQueries,2);
});
