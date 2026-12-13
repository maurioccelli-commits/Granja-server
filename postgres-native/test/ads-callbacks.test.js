import test from "node:test";
import assert from "node:assert/strict";
import {createAdsProviderCallbacks} from "../application/ads-callbacks.js";

const NOW=1_800_000_000_000;
function fakePool({ticket={player_id:"123",expires_at:NOW+60_000,status:"pending"},rewarded=false}={}){
 const calls=[];
 const client={query:async(sql,params)=>{
  calls.push({sql,params,scope:"tx"});
  if(sql.includes("SELECT player_id,expires_at,status FROM ad_tickets"))return {rows:ticket?[ticket]:[],rowCount:ticket?1:0};
  return {rows:[],rowCount:1};
 },release:()=>{}};
 return {calls,connect:async()=>client,query:async(sql,params)=>{
  calls.push({sql,params,scope:"pool"});
  if(sql.includes("SELECT 1 FROM ad_rewards"))return {rows:rewarded?[{}]:[],rowCount:rewarded?1:0};
  if(sql.includes("SELECT ymid FROM ad_tickets"))return {rows:ticket?[{ymid:"123_abcdef"}]:[],rowCount:ticket?1:0};
  return {rows:[],rowCount:1};
 }};
}
const query=(values)=>({get:key=>values[key]??null});
test("Adsgram callback requires a constant-time shared secret and rewards the pending ticket",async()=>{
 const db=fakePool(),calls=[];
 const callbacks=createAdsProviderCallbacks({pool:db,config:{adsSecret:"ads-secret"},mutate:async args=>{calls.push(args);return {ok:true};}});
 const out=await callbacks.adsgramCallback({secret:"ads-secret",userId:"123",now:NOW});
 assert.deepEqual(out,{ok:true});assert.equal(calls[0].route,"ad/reward");
 assert.deepEqual(calls[0].payload,{provider:"adsgram",ymid:"123_abcdef",source:"adsgram_callback"});
 await assert.rejects(()=>callbacks.adsgramCallback({secret:"wrong",userId:"123",now:NOW}),{status:401});
});
test("Monetag valued postback is durably logged and triggers one player reward",async()=>{
 const db=fakePool(),calls=[];
 const callbacks=createAdsProviderCallbacks({pool:db,config:{monetagSecret:"mon-secret"},mutate:async args=>{calls.push(args);return {ok:true};}});
 const out=await callbacks.monetagPostback({secret:"mon-secret",query:query({ymid:"123_abcdef",event_type:"impression",reward_event_type:"valued",estimated_price:"0.002",zone_id:"zone"}),now:NOW});
 assert.deepEqual(out,{ok:true,recompensado:true});assert.equal(calls.length,1);
 assert.equal(calls[0].playerId,"123");assert.equal(calls[0].route,"ad/reward");
 assert.deepEqual(calls[0].payload,{provider:"monetag",ymid:"123_abcdef",source:"monetag_callback"});
 const event=db.calls.find(x=>x.sql.includes("INSERT INTO ad_events"));
 assert.ok(event);assert.equal(event.params[0],"123_abcdef:impression:valued");assert.equal(event.params[9],0.002);
});
test("Monetag non-valued event updates pending ticket without granting a reward",async()=>{
 const db=fakePool(),calls=[];
 const callbacks=createAdsProviderCallbacks({pool:db,config:{monetagSecret:"mon-secret"},mutate:async args=>calls.push(args)});
 const out=await callbacks.monetagPostback({secret:"mon-secret",query:query({ymid:"123_abcdef",event_type:"click",reward_event_type:"non_valued"}),now:NOW});
 assert.deepEqual(out,{ok:true,registrado:true,recompensa:false});assert.equal(calls.length,0);
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE ad_tickets SET status='non_valued'")));
});
test("Monetag duplicate valued callbacks do not grant a second reward",async()=>{
 const db=fakePool({rewarded:true}),calls=[];
 const callbacks=createAdsProviderCallbacks({pool:db,config:{monetagSecret:"mon-secret"},mutate:async args=>calls.push(args)});
 const out=await callbacks.monetagPostback({secret:"mon-secret",query:query({ymid:"123_abcdef",event_type:"click",reward_event_type:"valued"}),now:NOW});
 assert.deepEqual(out,{ok:true,duplicate:true});assert.equal(calls.length,0);
});
test("Monetag events without a ticket are logged without assigning a player or rewarding",async()=>{
 const db=fakePool({ticket:null}),calls=[];
 const callbacks=createAdsProviderCallbacks({pool:db,config:{monetagSecret:"mon-secret"},mutate:async args=>calls.push(args)});
 const out=await callbacks.monetagPostback({secret:"mon-secret",query:query({ymid:"123_abcdef",event_type:"impression",reward_event_type:"valued"}),now:NOW});
 assert.deepEqual(out,{ok:true,registrado:true,recompensa:false});assert.equal(calls.length,0);
 const event=db.calls.find(x=>x.sql.includes("INSERT INTO ad_events"));assert.equal(event.params[1],null);
});
test("Monetag callback rejects bad secrets and ignores unsupported provider events",async()=>{
 const db=fakePool(),callbacks=createAdsProviderCallbacks({pool:db,config:{monetagSecret:"mon-secret"},mutate:async()=>{throw new Error("must not run");}});
 await assert.rejects(()=>callbacks.monetagPostback({secret:"bad",query:query({ymid:"123_abcdef",event_type:"impression",reward_event_type:"valued"}),now:NOW}),{status:401});
 assert.deepEqual(await callbacks.monetagPostback({secret:"mon-secret",query:query({ymid:"123_abcdef",event_type:"video",reward_event_type:"valued"}),now:NOW}),{ok:true,ignorado:true});
});
