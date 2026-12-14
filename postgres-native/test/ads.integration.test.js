import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {createPlayer,getPlayer} from "../players.js";
import {createFarmApplicationService} from "../application/farm-service.js";
import {createLegacyPublicStateConfig} from "../application/legacy-public-state-config.js";
import {ANIMALS} from "../domains/animals.js";
import {Readable} from "node:stream";
import {createAdsCallbackHttpHandler} from "../http/ads-callback-routes.js";

test("Adsgram and Monetag rewards are durable, provenance-safe and idempotent in PostgreSQL",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),id=(BigInt(Date.now())*100_000n+77n).toString();
 const now=Date.now();
 const state={
  level:25,harv:0,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
  stakes:Array(25).fill(0),stakeLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
  earned:Array(25).fill(0),earnedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
  collects:Array(25).fill(0),stake_t:now,plots:[null],
  animals:ANIMALS.map(()=>({n:0,fu:0,pt:0,st:0,wa:0,an:[]})),
  extra:{wa:[0],gxp:0},
 };
 try{
  await migrate(pool);
  await createPlayer(pool,{id,name:"Ads integration",initialState:state});
  const service=createFarmApplicationService({pool,adsConfig:{adsBlockId:"ads-block",monetagZone:"mon-zone",monetagSecret:"mon-secret",adMinWatchSec:10}});
  const start1=await service.mutate({playerId:id,requestId:randomUUID(),route:"anuncio/inicio",payload:{tipo:"semillas"},now});
  assert.equal(start1.result.orden[0],"adsgram");
  const claimId=randomUUID();
  const claim=await service.mutate({playerId:id,requestId:claimId,route:"anuncio/reclamar",payload:{prov:"adsgram",ymid:start1.result.ymids.adsgrams.adsgram},now:now+11_000});
  assert.equal(claim.result.reward.qty,1);
  const afterAdsgram=await getPlayer(pool,id);
  const crop=claim.result.reward.crop;
  assert.equal(afterAdsgram.state.seeds[crop],1);
  assert.deepEqual(afterAdsgram.state.seedLots[crop],{eligible:1,excluded:0});
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM ad_rewards WHERE player_id=$1",[id])).rows[0].n,1);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM ad_log WHERE player_id=$1",[id])).rows[0].n,1);
  const duplicate=await service.mutate({playerId:id,requestId:randomUUID(),route:"ad/reward",payload:{provider:"adsgram",ymid:start1.result.ymids.adsgram},now:now+12_000});
  assert.equal(duplicate.result.duplicate,true);
  assert.equal((await getPlayer(pool,id)).state.seeds[crop],1);
  const start2=await service.mutate({playerId:id,requestId:randomUUID(),route:"anuncio/inicio",payload:{tipo:"agua"},now:now+42_000});
  assert.equal(start2.result.orden[0],"monetag");
  const callbackArgs={secret:"mon-secret",query:{
   ymid:start2.result.ymids.monetag,event_type:"impression",reward_event_type:"valued",estimated_price:"0.003",zone_id:"zone"
  },now:now+43_000};
  const concurrentCallbacks=await Promise.all([
   service.monetagPostback(callbackArgs),
   service.monetagPostback(callbackArgs),
  ]);
  assert.equal(concurrentCallbacks.filter(result=>result.recompensado===true).length,1);
  assert.equal(concurrentCallbacks.filter(result=>result.duplicate===true).length,1);
  const afterMonetag=await getPlayer(pool,id);
  assert.equal(afterMonetag.state.extra.ag,1);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM ad_rewards WHERE player_id=$1",[id])).rows[0].n,2);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM ad_log WHERE player_id=$1",[id])).rows[0].n,2);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM ad_events WHERE player_id=$1 AND provider='monetag'",[id])).rows[0].n,1);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM farm_activity WHERE player_id=$1 AND event_type='video'",[id])).rows[0].n,1);
  const duplicateCallback=await service.monetagPostback({secret:"mon-secret",query:{
   ymid:start2.result.ymids.monetag,event_type:"impression",reward_event_type:"valued",estimated_price:"0.003"
  },now:now+44_000});
  assert.deepEqual(duplicateCallback,{ok:true,duplicate:true});
  assert.equal((await getPlayer(pool,id)).state.extra.ag,1);
 }finally{
  await pool.query("DELETE FROM ad_events WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM ad_rewards WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM ad_log WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM ad_tickets WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM farm_activity WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM game_ledger WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});
  await pool.end();
 }
});

test("Ads provider HTTP callbacks validate secrets and grant each real PostgreSQL ticket once",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),id=(BigInt(Date.now())*100_000n+78n).toString(),now=Date.now();
 const initial={
  level:25,harv:0,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
  stakes:Array(25).fill(0),stakeLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
  earned:Array(25).fill(0),earnedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
  collects:Array(25).fill(0),stake_t:now,plots:[null],
  animals:ANIMALS.map(()=>({n:0,fu:0,pt:0,st:0,wa:0,an:[]})),
  extra:{wa:[0],gxp:0},
 };
 const makeResponse=()=>({status:0,body:"",writeHead(status){this.status=status;},end(body=""){this.body=body;}});
 const invoke=async(handler,url)=>{
  const req=Readable.from([]);req.url=url;req.method="GET";const res=makeResponse();
  await handler(req,res);return {status:res.status,body:JSON.parse(res.body||"{}")};
 };
 try{
  await migrate(pool);
  await createPlayer(pool,{id,name:"Ads HTTP integration",initialState:initial});
  const config=createLegacyPublicStateConfig(process.env);
  const service=createFarmApplicationService({
   pool,publicStateConfig:config,farmerOffline:{},legacyLifecycle:{},
   crops:config.crops,animals:config.animals,themes:config.themes,decor:config.decor,
   adsConfig:{adsBlockId:"ads-block",adsSecret:"ads-http-secret",monetagZone:"mon-zone",monetagSecret:"mon-http-secret",adMinWatchSec:10},
   referralsEnabled:config.referralsEnabled,appLink:config.appLink,starsEnabled:false,marketActive:false,
  });
  assert.equal(service.legacyLifecycleReady,true);
  let callbackNow=now+20_000;
  const handler=createAdsCallbackHttpHandler({service,now:()=>callbackNow});
  const adsTicket=await service.mutate({playerId:id,requestId:randomUUID(),route:"anuncio/inicio",payload:{tipo:"semillas"},now});
  const wrongSecret=await invoke(handler,"/ads/reward?secret=wrong&userid="+id);
  assert.equal(wrongSecret.status,401);
  const adsResult=await invoke(handler,"/ads/reward?secret=ads-http-secret&userid="+id);
  assert.equal(adsResult.status,200);assert.equal(adsResult.body.ok,true);
  assert.equal((await pool.query("SELECT status FROM ad_tickets WHERE ymid=$1",[adsTicket.result.ymids.adsgram])).rows[0].status,"rewarded");
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM ad_rewards WHERE ymid=$1",[adsTicket.result.ymids.adsgram])).rows[0].n,1);
  const monetagTicket=await service.mutate({playerId:id,requestId:randomUUID(),route:"anuncio/inicio",payload:{tipo:"agua"},now:now+60_000});
  callbackNow=now+61_000;
  const monetagUrl="/ads/monetag?secret=mon-http-secret&ymid="+encodeURIComponent(monetagTicket.result.ymids.monetag)+"&event_type=impression&reward_event_type=valued";
  const [first,duplicate]=await Promise.all([invoke(handler,monetagUrl),invoke(handler,monetagUrl)]);
  assert.equal(first.status,200);assert.equal(duplicate.status,200);
  assert.equal([first.body,duplicate.body].filter(body=>body.recompensado===true).length,1);
  assert.equal([first.body,duplicate.body].filter(body=>body.duplicate===true).length,1);
  assert.equal((await pool.query("SELECT COUNT(*)::int n FROM ad_rewards WHERE ymid=$1",[monetagTicket.result.ymids.monetag])).rows[0].n,1);
 }finally{
  await pool.query("DELETE FROM ad_events WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM ad_rewards WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM ad_log WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM ad_tickets WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM farm_activity WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM game_ledger WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});
  await pool.end();
 }
});
