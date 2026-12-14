import test from "node:test";
import assert from "node:assert/strict";
import {createCommunityActionHandlers} from "../application/community-actions.js";

function state(){return {harv:100,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),extra:{}};}

test("community channel reward grants one excluded seed and writes matching ledger",async()=>{
 const calls=[],ctx={playerId:"77",now:100,client:{query:async(sql,args)=>{calls.push({sql,args});return {rowCount:1};}}};
 const player=state(),handlers=createCommunityActionHandlers({recordLedger:async(_ctx,entries)=>calls.push({ledger:entries})});
 const result=await handlers["community/reward"](ctx,player,{kind:"channel",itemId:"canal",day:10});
 assert.deepEqual(result,{ok:true,kind:"channel",reward:1,currency:"seed",crop:0,eligible:false});
 assert.equal(player.seeds[0],1);assert.equal(player.seedLots[0].eligible,0);assert.equal(player.seedLots[0].excluded,1);
 assert.equal(calls.find(x=>x.ledger).ledger[0].metadata.eligible,false);
 assert.match(calls[0].sql,/ON CONFLICT DO NOTHING RETURNING/);
});

test("community sponsor reward credits 25 harvest and ledger",async()=>{
 const calls=[],ctx={playerId:"77",now:100,client:{query:async(sql,args)=>{calls.push({sql,args});return {rowCount:1};}}};
 const player=state(),handlers=createCommunityActionHandlers({recordLedger:async(_ctx,entries)=>calls.push({ledger:entries})});
 const result=await handlers["community/reward"](ctx,player,{kind:"sponsor",itemId:"sponsor",day:10});
 assert.deepEqual(result,{ok:true,kind:"sponsor",reward:25,currency:"harvest"});
 assert.equal(player.harv,125);assert.equal(calls.find(x=>x.ledger).ledger[0].delta,25);
});

test("community reward claim rejects duplicate and invalid requests",async()=>{
 const ctx={playerId:"77",now:100,client:{query:async()=>({rowCount:0})}};
 const handlers=createCommunityActionHandlers();
 await assert.rejects(()=>handlers["community/reward"](ctx,state(),{kind:"channel",itemId:"canal",day:10}),/Ya reclamaste/);
 await assert.rejects(()=>handlers["community/reward"](ctx,state(),{kind:"other",itemId:"canal",day:10}),/inválida/);
});
