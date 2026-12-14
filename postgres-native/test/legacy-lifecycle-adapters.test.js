import test from "node:test";
import assert from "node:assert/strict";
import {createLegacyLifecycleAdapters} from "../application/legacy-lifecycle-adapters.js";

const basePlayer=()=>({
 harv:1000,plots:[null],seeds:[1],stakes:[0],earned:[0],animals:[{n:0}],
 extra:{ag:1,rm:1,lc:{h:20},fm:{sd:[1],mg:{fm_sd:1,fm_ag:1,fm_rm:1,fm_al:1}}},
});

test("legacy lifecycle initializes and validates the persisted player aggregate",()=>{
 const adapters=createLegacyLifecycleAdapters();
 const player=basePlayer();delete player.extra;
 adapters.initializePlayer({},player);
 assert.deepEqual(player.extra,{gxp:0,gmax:0});
 assert.throws(()=>adapters.initializePlayer({},{}),/Estado de jugador incompleto/);
});

test("legacy lifecycle account policy rejects banned player rows",()=>{
 const adapters=createLegacyLifecycleAdapters();
 assert.throws(()=>adapters.enforceAccountPolicy({player:{banned:true}}),e=>e.status===403);
 assert.doesNotThrow(()=>adapters.enforceAccountPolicy({player:{banned:false}}));
});

test("legacy lifecycle syncs only a trusted non-empty Telegram display name",async()=>{
 const calls=[],adapters=createLegacyLifecycleAdapters();
 const context={client:{query:async(...args)=>calls.push(args)},playerId:"123",displayName:"  Farmer Name  "};
 await adapters.syncDisplayName(context);
 assert.deepEqual(calls,[[
  "UPDATE players SET name=$2 WHERE id=$1 AND name IS DISTINCT FROM $2",
  ["123","Farmer Name"],
 ]]);
 await adapters.syncDisplayName({...context,displayName:""});
 assert.equal(calls.length,1);
});

test("legacy warning cleanup clears only warnings whose resource conditions are satisfied",()=>{
 const adapters=createLegacyLifecycleAdapters();
 const player=basePlayer();
 adapters.cleanFarmerWarnings({},player);
 assert.deepEqual(player.extra.fm.mg,{});
 player.extra.fm.mg={fm_sd:1,fm_ag:1,fm_rm:1,fm_al:1};
 player.extra.ag=0;player.extra.rm=0;player.harv=0;
 player.animals=[{n:1,an:[{lv:0}]}];
 adapters.cleanFarmerWarnings({},player);
 assert.deepEqual(player.extra.fm.mg,{fm_ag:1,fm_rm:1,fm_al:1});
});

test("legacy lifecycle refreshes weekly orders after species changes",()=>{
 const adapters=createLegacyLifecycleAdapters({rng:()=>0});
 const player=basePlayer();player.animals=[{n:1,st:0,an:[]}];
 adapters.refreshWeeklyOrders({now:Date.UTC(2026,11,13)},player);
 assert.equal(player.extra.po.l.length,100);
 assert.deepEqual(player.extra.po.ty,[0]);
 assert.equal(player.extra.po.l[0].id,0);
});

test("legacy referral qualification updates only after the harvest threshold",async()=>{
 const adapters=createLegacyLifecycleAdapters(),calls=[];
 const context={playerId:"123",client:{query:async(...args)=>calls.push(args)}};
 const player=basePlayer();player.extra.lc.h=19;
 await adapters.qualifyReferral(context,player);
 assert.equal(calls.length,0);
 player.extra.lc.h=20;
 await adapters.qualifyReferral(context,player);
 assert.deepEqual(calls,[[
  "UPDATE referrals SET qualified=TRUE WHERE invitee_id=$1 AND qualified=FALSE",
  ["123"],
 ]]);
});

test("legacy last-seen marker is written to the player's transactional state",()=>{
 const adapters=createLegacyLifecycleAdapters(),player={};
 adapters.markLastSeen({now:12345},player);
 assert.deepEqual(player.extra,{nl:12345});
});
