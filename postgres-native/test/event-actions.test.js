import test from "node:test";
import assert from "node:assert/strict";
import {createEventActionHandlers} from "../application/event-actions.js";

const ctx={playerId:"77",now:1_800_000_000_000,client:{query:async()=>({rows:[{id:"15",params:{crop:0,qty:3,harv:100}}]})}};
function player(){return {harv:10,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),extra:{eg:[]}};}

test("active gift event grants eligible seeds and harvest exactly once",async()=>{
 const state=player(),ledger=[],actions=createEventActionHandlers({recordLedger:async(_ctx,entries)=>ledger.push(...entries)});
 const result=await actions["evento/reclamar"](ctx,state,{id:15});
 assert.deepEqual(result,{ok:true,eventId:15,harvest:100,seedQty:3,crop:0});
 assert.equal(state.harv,110);assert.equal(state.seeds[0],3);
 assert.deepEqual(state.seedLots[0],{eligible:3,excluded:0});assert.deepEqual(state.extra.eg,[15]);
 assert.deepEqual(ledger.map(x=>[x.resource,x.delta]),[["seed:0",3],["harvest",100]]);
 await assert.rejects(()=>actions["evento/reclamar"](ctx,state,{id:15}),/Ya reclamaste/);
});

test("event claim rejects missing, inactive and malformed gifts",async()=>{
 const state=player(),actions=createEventActionHandlers();
 const missing={...ctx,client:{query:async()=>({rows:[]})}};
 await assert.rejects(()=>actions["evento/reclamar"](missing,state,{id:15}),/ya no está disponible/);
 await assert.rejects(()=>actions["evento/reclamar"](ctx,state,{id:"bad"}),/Evento inválido/);
 const malformed={...ctx,client:{query:async()=>({rows:[{id:15,params:{crop:30,qty:2,harv:0}}]})}};
 await assert.rejects(()=>actions["evento/reclamar"](malformed,state,{id:15}),/semillas inválidas/);
});
