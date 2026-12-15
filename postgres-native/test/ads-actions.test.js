import test from "node:test";
import assert from "node:assert/strict";
import {createAdsActionHandlers,readAdState} from "../application/ads-actions.js";
import {chooseAdCrop,nextAdProvider,adUsage} from "../domains/ads.js";
import {HOUR} from "../domains/crops.js";

const NOW=1_800_000_000_000;
const cfg={adsBlockId:"block-1",monetagZone:"zone-1",monetagSecret:"secret",adMinWatchSec:10,adAccelMin:30,adDailyLimit:120,adHourlyLimit:30,monetagDailyLimit:120,monetagHourlyLimit:30};
const ctx={playerId:"123",requestId:"00000000-0000-4000-8000-000000000001",route:"anuncio/reclamar",now:NOW};
function player(){return {level:25,harv:0,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),plots:[{c:0,rem:60*60*1000,tot:60*60*1000,sk:20*60*1000}],extra:{}};}
function client({usage={day_count:0,hour_count:0,last_any:null},ticket=null,claim=true,count=1}={}){
 const calls=[];
 return {calls,query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes("AS day_count"))return {rows:[usage],rowCount:1};
  if(sql.includes("SELECT 1 FROM ad_tickets"))return {rows:[],rowCount:0};
  if(sql.includes("SELECT * FROM ad_tickets"))return {rows:ticket?[ticket]:[],rowCount:ticket?1:0};
  if(sql.includes("INSERT INTO ad_rewards"))return {rows:claim?[{ymid:params[0]}]:[],rowCount:claim?1:0};
  if(sql.includes("SELECT COUNT(*)::int AS count FROM ad_log"))return {rows:[{count}],rowCount:1};
  return {rows:[],rowCount:1};
 }};
}
test("ad crop selection and provider rotation preserve the legacy distribution",()=>{
 assert.equal(chooseAdCrop(0),0);assert.equal(chooseAdCrop(0.5),1);assert.equal(chooseAdCrop(0.75),2);assert.equal(chooseAdCrop(0.99999999),24);
 assert.equal(nextAdProvider("adsgram"),"monetag");assert.equal(nextAdProvider("monetag"),"adsgram");assert.equal(nextAdProvider(""),"adsgram");
 assert.deepEqual(adUsage({day:2,hour:1,last:NOW-1000},{dailyLimit:10,hourlyLimit:5,cooldownSeconds:30,now:NOW}),{leftDay:8,leftHour:4,left:4,cooldown:29});
});
test("ad start issues provider-specific tickets for both configured providers in rotation order",async()=>{
 const db=client();let rngCalls=0;const actions=createAdsActionHandlers({config:cfg,rng:()=>{rngCalls++;return 0;}});
 const out=await actions["anuncio/inicio"]({...ctx,client:db},player(),{tipo:"semillas"});
 assert.deepEqual(out.orden,["adsgram","monetag"]);assert.match(out.ymids.adsgram,/^123_[a-f0-9]{24}$/);assert.match(out.ymids.monetag,/^123_[a-f0-9]{24}$/);
 assert.ok(db.calls.some(x=>x.sql.includes("INSERT INTO ad_tickets")&&x.params[2]==="adsgram"));assert.ok(db.calls.some(x=>x.sql.includes("INSERT INTO ad_tickets")&&x.params[2]==="monetag"));assert.equal(rngCalls,0);
});
test("ad start falls back to Monetag when Adsgram is not configured",async()=>{
 const db=client(),actions=createAdsActionHandlers({config:{monetagZone:"zone",monetagSecret:"secret"}});
 const out=await actions["anuncio/inicio"]({...ctx,client:db},player(),{tipo:"agua"});
 assert.deepEqual(out.orden,["monetag"]);assert.ok(out.ymids.monetag);
});
test("ad start falls back to Adsgram when Monetag already has a pending ticket",async()=>{
 const db=client();db.query=async(sql,params)=>{db.calls.push({sql,params});if(sql.includes("AS day_count"))return {rows:[{day_count:0,hour_count:0,last_any:null}],rowCount:1};if(sql.includes("SELECT 1 FROM ad_tickets"))return {rows:[{}],rowCount:1};return {rows:[],rowCount:1};};
 const actions=createAdsActionHandlers({config:cfg});const p=player();p.extra.adProviderLast="adsgram";
 const out=await actions["anuncio/inicio"]({...ctx,client:db},p,{tipo:"agua"});
 assert.deepEqual(out.orden,["adsgram"]);assert.ok(out.ymids.adsgram);assert.ok(db.calls.some(x=>x.sql.includes("created_at>$2")));
});
test("provider limits and shared cooldown are enforced before issuing tickets",async()=>{
 const actions=createAdsActionHandlers({config:cfg});
 await assert.rejects(()=>actions["anuncio/inicio"]({...ctx,client:client({usage:{day_count:120,hour_count:0,last_any:null}})},player(),{tipo:"semillas"}),/límite de videos de hoy/);
 await assert.rejects(()=>actions["anuncio/inicio"]({...ctx,client:client({usage:{day_count:0,hour_count:30,last_any:null}})},player(),{tipo:"semillas"}),/límite de videos por hora/);
 await assert.rejects(()=>actions["anuncio/inicio"]({...ctx,client:client({usage:{day_count:0,hour_count:0,last_any:NOW-1000}})},player(),{tipo:"semillas"}),/Esperá 29 s/);
});
test("Adsgram claim is bound to the exact provider-specific ticket id",async()=>{
 const ticket={ymid:"123_exact",player_id:"123",provider:"adsgram",reward_type:"agua",plot_index:null,created_at:NOW-11_000,expires_at:NOW+600_000,status:"pending"};
 const db=client({ticket}),actions=createAdsActionHandlers({config:cfg});
 await actions["anuncio/reclamar"]({...ctx,client:db},player(),{prov:"adsgram",ymid:ticket.ymid});
 assert.ok(db.calls.some(x=>x.sql.includes("WHERE ymid=$1 AND player_id=$2 AND provider=$3")&&x.params[0]===ticket.ymid&&x.params[2]==="adsgram"));
});
test("Adsgram client claim waits for minimum watch and awards one eligible seed",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"adsgram",reward_type:"semillas",plot_index:null,created_at:NOW-11_000,expires_at:NOW+600_000,status:"pending"};
 const db=client({ticket});let ledger,tracked;
 const actions=createAdsActionHandlers({config:cfg,rng:()=>0.6,track:async(_c,_s,k)=>tracked=k,recordLedger:async(_c,entries)=>ledger=entries});
 const p=player();const out=await actions["anuncio/reclamar"]({...ctx,client:db},p,{prov:"adsgram"});
 assert.equal(out.reward.crop,1);assert.equal(p.seeds[1],1);assert.deepEqual(p.seedLots[1],{eligible:1,excluded:0});
 assert.equal(p.extra.adProviderLast,"adsgram");assert.equal(tracked,"video");assert.equal(ledger[0].resource,"seed:1");
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE ad_tickets SET status='rewarded'")));
});
test("Adsgram with provider callback secret waits for the authenticated server callback",async()=>{
 const actions=createAdsActionHandlers({config:{...cfg,adsSecret:"callback-secret"}});
 const ticket={ymid:"123_callback",player_id:"123",provider:"adsgram",reward_type:"agua",created_at:NOW-11_000,expires_at:NOW+600_000,status:"pending"};
 const db=client({ticket});const out=await actions["anuncio/reclamar"]({...ctx,client:db},player(),{prov:"adsgram",ymid:ticket.ymid});
 assert.deepEqual(out,{pending:true,ymid:ticket.ymid});assert.equal(db.calls.length,1);assert.ok(db.calls[0].sql.includes("SELECT * FROM ad_tickets"));
});
test("Monetag claim reports non-valued, rewarded and pending ticket states",async()=>{
 const actions=createAdsActionHandlers({config:cfg});
 const nonValued=client({ticket:{status:"non_valued"}}),rewarded=client({ticket:{status:"rewarded"}}),pending=client({ticket:{ymid:"123_x",status:"pending"}});
 assert.deepEqual(await actions["anuncio/reclamar"]({...ctx,client:nonValued},player(),{prov:"monetag",ymid:"123_x"}),{notRewarded:true,ymid:"123_x"});
 assert.deepEqual(await actions["anuncio/reclamar"]({...ctx,client:rewarded},player(),{prov:"monetag",ymid:"123_x"}),{ok:true,rewarded:true,duplicate:true,ymid:"123_x"});
 assert.deepEqual(await actions["anuncio/reclamar"]({...ctx,client:pending},player(),{prov:"monetag",ymid:"123_x"}),{pending:true,ymid:"123_x"});
});
test("Monetag reward applies water, records reward once and handles duplicate provider callbacks",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"monetag",reward_type:"agua",plot_index:null,created_at:NOW-1000,expires_at:NOW+48*HOUR,status:"pending"};
 const db=client({ticket});let ledger;
 const actions=createAdsActionHandlers({config:cfg,recordLedger:async(_c,entries)=>ledger=entries});
 const p=player();const out=await actions["ad/reward"]({...ctx,client:db,route:"ad/reward"},p,{provider:"monetag",ymid:ticket.ymid});
 assert.equal(out.reward.qty,1);assert.equal(p.extra.ag,1);assert.equal(p.extra.adProviderLast,"monetag");assert.equal(ledger[0].resource,"water");
 const duplicateDb=client({ticket,claim:false});const duplicate=await actions["ad/reward"]({...ctx,client:duplicateDb},player(),{provider:"monetag",ymid:ticket.ymid});
 assert.deepEqual(duplicate,{ok:true,duplicate:true,ymid:ticket.ymid});
});
test("accelerating a plot removes the configured minutes and clears an illness threshold reached",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"adsgram",reward_type:"acelerar",plot_index:0,created_at:NOW-20_000,expires_at:NOW+600_000,status:"pending"};
 const db=client({ticket});const actions=createAdsActionHandlers({config:cfg});
 const p=player();p.plots[0].rem=25*60*1000;p.plots[0].sk=10*60*1000;
 const out=await actions["ad/reward"]({...ctx,client:db},p,{provider:"adsgram",ymid:ticket.ymid});
 assert.equal(out.reward.minutes,30);assert.equal(p.plots[0].rem,0);assert.equal(p.plots[0].sk,undefined);
});
test("expired tickets are marked expired and invalid ad types fail closed",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"adsgram",reward_type:"agua",created_at:NOW-1000,expires_at:NOW-1,status:"pending"};
 const db=client({ticket});const actions=createAdsActionHandlers({config:cfg});
 const out=await actions["ad/reward"]({...ctx,client:db},player(),{provider:"adsgram",ymid:ticket.ymid});
 assert.equal(out.expired,true);assert.ok(db.calls.some(x=>x.sql.includes("SET status='expired'")));
 await assert.rejects(()=>actions["anuncio/inicio"]({...ctx,client:client()},player(),{tipo:"unknown"}),/Tipo de video inválido/);
});
test("ad state reports provider-specific counters and shared cooldown",async()=>{
 const db=client({usage:{day_count:5,hour_count:2,last_any:NOW-10_000}});
 const result=await readAdState(db,"123","adsgram",NOW,cfg);
 assert.equal(result.leftDay,115);assert.equal(result.leftHour,28);assert.equal(result.cool,20);
});

test("Adsgram claim rejects a ticket before the minimum watch duration",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"adsgram",reward_type:"semillas",created_at:NOW-1000,expires_at:NOW+600000,status:"pending"};
 const actions=createAdsActionHandlers({config:cfg});
 await assert.rejects(()=>actions["anuncio/reclamar"]({...ctx,client:client({ticket})},player(),{prov:"adsgram"}),/video no se vio completo/);
});
test("video remedy rewards apply the active multiplier and persist inventory",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"monetag",reward_type:"remedio",plot_index:null,created_at:NOW-1000,expires_at:NOW+48*HOUR,status:"pending"};
 const db=client({ticket});let ledger;
 const actions=createAdsActionHandlers({config:cfg,modifiers:()=>({vid:1.6}),recordLedger:async(_ctx,entries)=>ledger=entries});
 const p=player();const out=await actions["ad/reward"]({...ctx,client:db},p,{provider:"monetag",ymid:ticket.ymid});
 assert.equal(out.reward.qty,2);assert.equal(p.extra.rm,2);assert.equal(ledger[0].resource,"remedy");
});
test("non-valued tickets cannot grant rewards and an Adsgram-only setup remains usable",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"monetag",reward_type:"agua",created_at:NOW-1000,expires_at:NOW+48*HOUR,status:"non_valued"};
 const db=client({ticket}),actions=createAdsActionHandlers({config:cfg}),p=player();
 const out=await actions["ad/reward"]({...ctx,client:db},p,{provider:"monetag",ymid:ticket.ymid});
 assert.equal(out.notRewarded,true);assert.equal(p.extra.ag,undefined);
 const adsOnly=createAdsActionHandlers({config:{adsBlockId:"block"}});
 const p2=player();p2.extra.adProviderLast="adsgram";
 const fallback=await adsOnly["anuncio/inicio"]({...ctx,client:client()},p2,{tipo:"agua"});
 assert.deepEqual(fallback.orden,["adsgram"]);assert.ok(fallback.ymids.adsgram);
});
test("90 percent daily usage creates a video-limit alert",async()=>{
 const ticket={ymid:"123_abcdef",player_id:"123",provider:"adsgram",reward_type:"agua",plot_index:null,created_at:NOW-1000,expires_at:NOW+600000,status:"pending"};
 const db=client({ticket,count:108}),actions=createAdsActionHandlers({config:cfg}),p=player();
 await actions["ad/reward"]({...ctx,client:db},p,{provider:"adsgram",ymid:ticket.ymid});
 assert.ok(db.calls.some(x=>x.sql.includes("INSERT INTO alerts")&&x.params[2].includes("108 videos de Adsgram")));
});
