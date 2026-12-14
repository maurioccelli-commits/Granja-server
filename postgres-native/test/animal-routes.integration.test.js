import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {randomInt} from "node:crypto";
import {Readable} from "node:stream";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {createPlayer,getPlayer} from "../players.js";
import {createFarmApplicationService} from "../application/farm-service.js";
import {assertLegacyPublicView} from "../application/public-state-contract.js";
import {createAnimalHttpHandler} from "../http/animal-routes.js";
import {ANIMALS} from "../domains/animals.js";
import {HOUR} from "../domains/crops.js";

const token="postgres-animal-route-test";
function publicView(state){
 return {
  harv:state.harv,now:Date.now(),community:{active:0,total:0,updatedAt:Date.now()},rules:{},crops:[],level:{},plots:state.plots,water:[],
  seeds:state.seeds,seedsF:[],stakes:state.stakes,earned:state.earned,stakeT:state.stake_t||0,
  collects:state.collects||[],stakeCd:0,animals:(state.animals||[]).map(group=>({count:group.n})),stock:[],
  remedios:state.extra?.rm||0,referidos:{},animalDefs:[],niveles:[],lvPct:0,maxFeedH:24,lastAd:null,
  ads:{},accel:{},avisos:true,aguas:state.extra?.ag||0,tutorial:{},achievements:[],milestones:[],
  weather:{},decor:{},welcome:{},coop:null,prizeM:null,badge:null,themes:{},farmer:{},daily:{},
  mods:{},events:[],pedidos:{},periodicas:{},racha:{},prize:null,weekEnds:0,
 };
}
function signedInitData(playerId,now){
 const params=new URLSearchParams({auth_date:String(Math.floor(now/1000)),user:JSON.stringify({id:playerId,first_name:"Animal test"})});
 const check=[...params.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join("\n");
 const secret=crypto.createHmac("sha256","WebAppData").update(token).digest();
 params.set("hash",crypto.createHmac("sha256",secret).update(check).digest("hex"));
 return params.toString();
}
function response(){return {status:0,body:"",writeHead(status){this.status=status;},end(body=""){this.body=body;}};}
test("authenticated individual animal action persists atomically in PostgreSQL and replays idempotently",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),now=Date.now(),playerId=(BigInt(now)*1_000_000n+BigInt(randomInt(1,1_000_000))).toString(),requestId=crypto.randomUUID();
 const animals=ANIMALS.map(()=>({n:0,fu:0,pt:now,st:0,wa:0,an:[]}));
 animals[0]={n:2,fu:now,pt:now,st:0,wa:now+24*HOUR,an:[
  {id:1,g:now,fu:now,wa:now+24*HOUR},
  {id:2,g:now,fu:now+18*HOUR,wa:now+24*HOUR}
 ]};
 const initialState={harv:5000,plots:[],seeds:Array(25).fill(0),stakes:Array(25).fill(0),earned:Array(25).fill(0),animals,extra:{ag:2,rm:0,pr:[]}};
 try{
  await migrate(pool);
  await createPlayer(pool,{id:playerId,telegramUserId:playerId,name:"Animal route integration",now,initialState});
  // Empty lifecycle hooks isolate the route/action transaction in this integration test;
  // production mounting still waits for the complete legacy lifecycle.
  assert.equal(assertLegacyPublicView(publicView(initialState)).harv,5000);
  const service=createFarmApplicationService({pool,beforeAction:[],afterAction:[],renderState:state=>publicView(state)});
  const handler=createAnimalHttpHandler({pool,service,botToken:token,now:()=>now});
  const payload={animal:0,animalId:1,hours:12};
  async function invoke(){
   const body=Buffer.from(JSON.stringify(payload)),req=Readable.from([body]);
   req.method="POST";req.url="/api/animal/alimentar-individual";
   req.headers={"authorization":"tma "+signedInitData(playerId,now),"content-type":"application/json","content-length":String(body.length),"x-request-id":requestId};
   const res=response();assert.equal(await handler(req,res,new URL(req.url,"http://localhost")),true);
   assert.equal(res.status,200);return JSON.parse(res.body);
  }
  const first=await invoke();
  assert.equal(first.actionResult.quantity,1);assert.equal(first.harv,4970);
  const replay=await invoke();
  assert.equal(replay.harv,4970);
  const saved=await getPlayer(pool,playerId);
  assert.equal(saved.state.harv,4970);
  assert.equal(saved.state.animals[0].an[0].fu,now+12*HOUR);
  assert.equal(saved.state.animals[0].an[1].fu,now+18*HOUR);
  const ledger=await pool.query("SELECT resource,delta FROM game_ledger WHERE player_id=$1 ORDER BY id",[playerId]);
  assert.deepEqual(ledger.rows.map(row=>[row.resource,Number(row.delta)]),[["harvest",-30],["feed:0",1]]);
  const requests=await pool.query("SELECT status FROM player_action_requests WHERE player_id=$1 AND request_id=$2",[playerId,requestId]);
  assert.equal(requests.rows[0].status,"completed");
 }finally{
  await pool.query("DELETE FROM game_ledger WHERE player_id=$1",[playerId]).catch(()=>{});
  await pool.query("DELETE FROM player_action_requests WHERE player_id=$1",[playerId]).catch(()=>{});
  await pool.query("DELETE FROM market_requests WHERE actor_id=$1",[playerId]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=$1",[playerId]).catch(()=>{});
  await pool.end();
 }
});
