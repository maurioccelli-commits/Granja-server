import test from "node:test";
import assert from "node:assert/strict";
import {createReferralActionHandlers,buildReferralSummary} from "../application/referral-actions.js";
import {CROPS} from "../domains/crops.js";
import {ANIMALS} from "../domains/animals.js";

function stateFixture(now){
 return {id:"123",created:now-1,harv:0,seeds:Array(CROPS.length).fill(0),
  seedLots:Array.from({length:CROPS.length},()=>({eligible:0,excluded:0})),
  plots:[null,null,null],animals:ANIMALS.map(()=>({n:0,fu:0,wa:0,pt:0,st:0,an:[]})),
  extra:{ag:0,rm:0,wa:[now,now,now],lc:{h:0},rfp:0}};
}
const now=Date.UTC(2026,11,13,12);
const ctx=(state,query,extra={})=>({now,client:{query},player:{id:"123",created_at:state.created},playerId:"123",trustedStartParam:"r_999",requestId:"request",route:"test",...extra});

test("referral linking accepts only the trusted signed start parameter and grants eligible onboarding rewards",async()=>{
 const state=stateFixture(now),calls=[],entries=[];
 const query=async(sql,params)=>{calls.push({sql,params});
  if(sql.includes("SELECT id FROM players"))return {rows:[{id:"999"}],rowCount:1};
  if(sql.includes("SELECT 1 FROM referrals"))return {rows:[],rowCount:0};
  if(sql.includes("COUNT(*)::int AS n FROM referrals"))return {rows:[{n:0}],rowCount:1};
  return {rows:[],rowCount:1};
 };
 const actions=createReferralActionHandlers({recordLedger:async(_ctx,rows)=>entries.push(...rows)});
 const result=await actions["referido/vincular"](ctx(state,query),state);
 assert.equal(result.linked,true);assert.equal(result.inviterId,"999");
 assert.equal(state.seeds[0],5);assert.deepEqual(state.seedLots[0],{eligible:5,excluded:0});assert.equal(state.extra.ag,2);
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO referrals")));
 assert.equal(entries[0].metadata.source,"eligible");
});

test("referral linking ignores unsigned request-body parameters",async()=>{
 const state=stateFixture(now),actions=createReferralActionHandlers();
 const result=await actions["referido/vincular"]({...ctx(state,async()=>({rows:[],rowCount:0})),trustedStartParam:""},state);
 assert.deepEqual(result,{ok:true,linked:false});assert.equal(state.seeds[0],0);
});

test("referral harvest and milestone claims are persisted with ledger rewards",async()=>{
 const state=stateFixture(now),entries=[];
 const query=async()=>({rows:[{n:50}],rowCount:1});
 const actions=createReferralActionHandlers({recordLedger:async(_ctx,rows)=>entries.push(...rows)});
 const payout=await actions["referido/cobrar-cosecha"](ctx(state,query),state);
 assert.equal(payout.amount,25000);assert.equal(state.harv,25000);
 const milestone=await actions["referido/cobrar"](ctx(state,query),state,{n:50});
 assert.ok(state.plots.length>3);assert.deepEqual(state.extra.rfc,[50]);
 assert.ok(entries.some(entry=>entry.resource==="harvest"&&entry.delta===25000));
 assert.ok(entries.some(entry=>entry.resource==="plot"&&entry.delta===1));
 assert.equal(milestone.milestone.n,50);
});

test("referral summary uses relational invite counts and the linked invitee record",async()=>{
 const state=stateFixture(now),player={id:"123",created_at:state.created};
 const query=async(sql)=>sql.includes("inviter_id=$1 AND qualified")?{rows:[{n:2}],rowCount:1}
  :sql.includes("inviter_id=$1")?{rows:[{n:3}],rowCount:1}
  :{rows:[{inviter_id:"999",qualified:true}],rowCount:1};
 const view=await buildReferralSummary({query},player,state,now,{appLink:"https://t.me/granja"});
 assert.equal(view.invitados,3);assert.equal(view.calificados,2);assert.equal(view.mio.done,true);
 assert.equal(view.link,"https://t.me/granja?startapp=r_123");
});
