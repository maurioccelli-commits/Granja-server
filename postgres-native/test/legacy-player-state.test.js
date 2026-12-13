import test from "node:test";
import assert from "node:assert/strict";
import {legacyPlayerRowToRecord} from "../application/legacy-player-state.js";

const vector=()=>Array(25).fill(0);
function row(overrides={}){
 return {
  id:123456789,name:"Granjero",created:1000,last_seen:0,banned:0,
  harv:500,seed:0,stake:0,stake_t:900,stake_earned:12,
  seeds:JSON.stringify(vector()),stakes:JSON.stringify(vector()),earned:JSON.stringify(vector()),
  plots:JSON.stringify([null,{c:0,rem:100,tot:200,lt:100,sa:100,x:false}]),
  collects:null,collect_t:0,animals:null,extra:null,nt_at:0,mgr_balance:0,
  ...overrides,
 };
}
test("legacy row maps to the new aggregate and keeps original fields",()=>{
 const record=legacyPlayerRowToRecord(row());
 assert.equal(record.id,"123456789");assert.equal(record.telegram_user_id,"123456789");
 assert.equal(record.created_at,1000);assert.equal(record.updated_at,1000);
 assert.equal(record.state.harv,500);assert.equal(record.state.plots.length,2);
 assert.equal(record.state.collects.length,25);assert.equal(record.state.animals.length,5);
 assert.equal(record.state.legacy.stake_earned,12);
 assert.deepEqual(record.state.seedLots[0],{eligible:0,excluded:0});
});
test("untracked legacy inventory is excluded, never made eligible",()=>{
 const seeds=vector();seeds[0]=7;
 const record=legacyPlayerRowToRecord(row({seeds:JSON.stringify(seeds)}));
 assert.deepEqual(record.state.seedLots[0],{eligible:0,excluded:7});
});
test("tracked provenance is preserved and unexplained remainder remains excluded",()=>{
 const seeds=vector();seeds[0]=10;
 const extra={seedProv:[{eligible:3,excluded:4}]};
 const record=legacyPlayerRowToRecord(row({seeds:JSON.stringify(seeds),extra:JSON.stringify(extra)}));
 assert.deepEqual(record.state.seedLots[0],{eligible:3,excluded:7});
});
test("overallocated provenance blocks conversion instead of silently clamping",()=>{
 const seeds=vector();seeds[0]=5;
 const extra={seedProv:[{eligible:4,excluded:2}]};
 assert.throws(()=>legacyPlayerRowToRecord(row({seeds:JSON.stringify(seeds),extra:JSON.stringify(extra)})),/supera el inventario/);
});
test("legacy animal group timers are copied to stable per-animal records",()=>{
 const animals=[{n:2,fu:500,wa:600,pt:400,st:3,an:[{g:300},{g:350}]}];
 const record=legacyPlayerRowToRecord(row({animals:JSON.stringify(animals)}));
 const group=record.state.animals[0];
 assert.equal(group.an.length,2);
 assert.deepEqual(group.an.map(x=>x.id),[1,2]);
 assert.deepEqual(group.an.map(x=>x.fu),[500,500]);
 assert.deepEqual(group.an.map(x=>x.wa),[600,600]);
});
test("legacy collect_t fallback is expanded to the crop vector",()=>{
 const record=legacyPlayerRowToRecord(row({collects:null,collect_t:700}));
 assert.equal(record.state.collects.length,25);
 assert.ok(record.state.collects.every(x=>x===700));
});
test("BIGINT player IDs remain strings and timestamps reject precision loss",()=>{
 const record=legacyPlayerRowToRecord(row({id:"9223372036854775807"}));
 assert.equal(record.id,"9223372036854775807");
 assert.throws(()=>legacyPlayerRowToRecord(row({created:9007199254740992})),/Timestamp fuera de rango seguro/);
});
test("invalid player identity is rejected",()=>{
 assert.throws(()=>legacyPlayerRowToRecord(row({id:"0"})),/ID legacy/);
});
