import test from "node:test";
import assert from "node:assert/strict";
import { createFarmApplicationService } from "../application/farm-service.js";
import { HOUR } from "../domains/crops.js";
import { createInitialPlayerState } from "../application/player-state.js";

const NOW=Date.UTC(2026,11,13,4,0,0);
function fullState(){
 return {level:1,harv:1000,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),stakes:Array(25).fill(0),stakeLots:Array.from({length:25},()=>({eligible:0,excluded:0})),earned:Array(25).fill(0),earnedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),collects:Array(25).fill(0),stake_t:NOW-HOUR,plots:[null],animals:[{n:1,fu:NOW+HOUR,wa:NOW+HOUR,pt:NOW-HOUR,st:0,an:[{g:NOW-HOUR,sk:10*HOUR}]}],extra:{gxp:0,wa:[0]}};
}
const pool={query:async()=>({rowCount:0,rows:[]})};

test("farm service wires farm and staking actions through one player transaction runner",async()=>{
 const state=fullState();state.seeds[0]=1;state.seedLots[0]={eligible:1,excluded:0};state.stakes[0]=2;state.stakeLots[0]={eligible:2,excluded:0};
 let executions=0;
 const service=createFarmApplicationService({pool,rng:()=>0.99,actionRunner:async(_pool,options)=>{
  executions++;const result=await options.execute({query:async()=>({rows:[]})},structuredClone(state),{id:"123"});
  return {...result,executions};
 }});
 const out=await service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000001",route:"stake",payload:{crop:0,qty:1},now:NOW});
 assert.equal(executions,1);assert.equal(out.state.earned[0],0.001);assert.equal(out.state.seeds[0],0);assert.equal(out.state.stakes[0],3);assert.equal(out.state.animals[0].st,0.5);
});

test("custom lifecycle replaces the default accrual hook and remains ordered",async()=>{
 const state=fullState();state.stakes[0]=2;state.stakeLots[0]={eligible:2,excluded:0};
 const order=[];
 const service=createFarmApplicationService({pool,beforeAction:[async()=>order.push("legacy-lifecycle")],actionRunner:async(_pool,options)=>{
  const result=await options.execute({query:async()=>({rows:[]})},structuredClone(state),{id:"123"});return result;
 }});
 const out=await service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000002",route:"parcela",payload:{},now:3_600_000});
 assert.deepEqual(order,["legacy-lifecycle"]);assert.equal(out.state.earned[0],0);
});

test("farm harvest updates missions, farmer XP and weekly/monthly scores in the same transaction",async()=>{
 const state=fullState();state.plots[0]={c:0,rem:0,tot:6*HOUR,lt:0,sa:0,x:false};
 const writes=[];
 const service=createFarmApplicationService({pool,rng:()=>0.99,actionRunner:async(_pool,options)=>{
  const client={query:async(sql,params)=>{writes.push({sql,params});return {rows:[]};}};
  return options.execute(client,structuredClone(state),{id:"123"});
 }});
 const out=await service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000003",route:"cosechar",payload:{plot:0},now:NOW});
 assert.equal(out.result.gain,120);assert.equal(out.state.extra.lc.h,1);assert.equal(out.state.extra.gxp,10);
 assert.equal(out.state.extra.q[0].k,"cosechar");assert.equal(out.state.extra.q[0].prog,1);
 const economicWrites=writes.filter(x=>/weekly_scores|monthly_scores|game_ledger/.test(x.sql));
 assert.equal(economicWrites.length,3);assert.match(economicWrites[0].sql,/weekly_scores/);assert.match(economicWrites[1].sql,/monthly_scores/);assert.match(economicWrites[2].sql,/game_ledger/);
});

test("promotional redemption is registered in the farm service and resets durable failures after success",async()=>{
 const poolCalls=[];
 const pool={query:async(sql,params)=>{poolCalls.push({sql,params});return {rows:[{failure_count:1,window_started_at:NOW}],rowCount:1};}};
 const service=createFarmApplicationService({pool,rng:()=>0.99,actionRunner:async(_pool,options)=>{
  const client={query:async(sql)=>sql.includes("COUNT(*)::int AS count")?{rows:[{count:0}],rowCount:1}:sql.includes("FROM game_codes")?{rows:[{code:"FARM123",rewards:{harv:5},max_uses:2,used:0,starts_at:"0",ends_at:"0",status:"active",seed_eligible:false}],rowCount:1}:sql.includes("FROM code_redemptions")?{rows:[],rowCount:0}:sql.includes("UPDATE game_codes")?{rows:[{used:1}],rowCount:1}:{rows:[],rowCount:1}};
  const state=fullState();return options.execute(client,state,{id:"123"});
 }});
 const out=await service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000099",route:"canjear",payload:{code:"FARM123"},now:NOW});
 assert.equal(out.result.ok,true);assert.equal(out.state.harv,1005);
 assert.match(poolCalls[0].sql,/INSERT INTO code_failures/);assert.match(poolCalls[1].sql,/DELETE FROM code_failures/);
});
test("invalid promotional code attempts remain recorded outside the rolled-back player action",async()=>{
 const poolCalls=[];
 const pool={query:async(sql,params)=>{poolCalls.push({sql,params});return {rows:[{failure_count:1,window_started_at:NOW}],rowCount:1};}};
 const service=createFarmApplicationService({pool,actionRunner:async(_pool,options)=>options.execute({query:async()=>({rows:[],rowCount:0})},fullState(),{id:"123"})});
 await assert.rejects(()=>service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000100",route:"canjear",payload:{code:"?"},now:NOW}),/Código inválido/);
 assert.equal(poolCalls.length,2);assert.match(poolCalls[0].sql,/INSERT INTO code_failures/);assert.match(poolCalls[1].sql,/SELECT failure_count/);
});

test("the fifth consecutive invalid code attempt creates the legacy security alert",async()=>{
 const calls=[];
 const pool={query:async(sql,params)=>{calls.push({sql,params});return sql.includes("SELECT failure_count")?{rows:[{failure_count:5}],rowCount:1}:{rows:[{failure_count:5,window_started_at:NOW}],rowCount:1};}};
 const service=createFarmApplicationService({pool,actionRunner:async(_pool,options)=>options.execute({query:async()=>({rows:[],rowCount:0})},fullState(),{id:"123"})});
 await assert.rejects(()=>service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000101",route:"canjear",payload:{code:"?"},now:NOW}),/Código inválido/);
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO alerts")&&x.sql.includes("'códigos'")));
});
test("the daily promotional redemption cap raises the legacy alert",async()=>{
 const calls=[];
 const pool={query:async(sql,params)=>{calls.push({sql,params});return sql.includes("SELECT failure_count")?{rows:[{failure_count:1}],rowCount:1}:{rows:[{failure_count:1,window_started_at:NOW}],rowCount:1};}};
 const service=createFarmApplicationService({pool,actionRunner:async(_pool,options)=>options.execute({query:async(sql)=>sql.includes("COUNT(*)::int AS count")?{rows:[{count:10}],rowCount:1}:{rows:[],rowCount:0}},fullState(),{id:"123"})});
 await assert.rejects(()=>service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000102",route:"canjear",payload:{code:"FARM123"},now:NOW}),/máximo de 10 códigos/);
 assert.ok(calls.some(x=>x.sql.includes("INSERT INTO alerts")&&x.sql.includes("'límite'")));
});

test("farm service exposes individual animal care actions and a card-ready read projection",()=>{
 const state=fullState();state.animals[0].n=2;state.animals[0].an=[
  {id:31,g:NOW,fu:NOW,wa:NOW+HOUR,nm:"Mora"},
  {id:32,g:NOW,fu:NOW+HOUR,wa:NOW,sk:null}
 ];
 const service=createFarmApplicationService({pool});
 assert.ok(service.routes.includes("alimentarAnimal"));
 assert.ok(service.routes.includes("alimentarTodos"));
 assert.ok(service.routes.includes("regarAnimal"));
 assert.ok(service.routes.includes("regarAnimalIndividual"));
 assert.ok(service.routes.includes("regarTodos"));
 const [group]=service.animalCareView(state,NOW);
 assert.equal(group.hungry,1);assert.equal(group.thirsty,1);
 assert.deepEqual(group.animals.map(x=>x.id),[31,32]);
 assert.equal(group.animals[0].name,"Mora");
 const dashboard=service.animalCareDashboard(state,NOW);
 assert.equal(dashboard.total,2);assert.equal(dashboard.hungry,1);assert.equal(dashboard.thirsty,1);
});

test("farm service loads active PostgreSQL event modifiers for normal crop actions",async()=>{
 const state=fullState();state.animals[0].n=0;state.animals[0].an=[];state.seeds[0]=1;state.seedLots[0]={eligible:1,excluded:0};
 const calls=[];
 const events=[
  {id:"7",type:"cosecha_x",params:{mult:2},status:"active",dur:6*HOUR,ends:NOW+3*HOUR},
  {id:"8",type:"crecimiento",params:{mult:1.5},status:"active",dur:6*HOUR,ends:NOW+3*HOUR},
 ];
 let working=structuredClone(state);
 const service=createFarmApplicationService({pool,rng:()=>0.99,actionRunner:async(_pool,options)=>{
  const client={query:async(sql,params)=>{calls.push({sql,params});return sql.includes("FROM game_events")?{rows:events,rowCount:2}:{rows:[],rowCount:1};}};
  const result=await options.execute(client,structuredClone(working),{id:"123"});working=result.state;return result;
 }});
 const seeded=await service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000110",route:"sembrar",payload:{plot:0,crop:0},now:NOW});
 assert.equal(seeded.state.plots[0].rem,4*HOUR);
 working.plots[0].rem=0;
 const harvested=await service.mutate({playerId:"123",requestId:"00000000-0000-4000-8000-000000000111",route:"cosechar",payload:{plot:0},now:NOW});
 assert.equal(harvested.result.gain,240);
 assert.ok(calls.some(x=>x.sql.includes("FROM game_events")));
});

test("Telegram Stars payment service is exposed only when the full legacy lifecycle is configured",()=>{
 const partial=createFarmApplicationService({pool});
 assert.equal(partial.telegramStars,null);
 const complete=createFarmApplicationService({pool,legacyLifecycle:{farmerWork:async()=>{}}});
 assert.equal(typeof complete.telegramStars.validatePreCheckout,"function");
 assert.equal(typeof complete.telegramStars.confirmPayment,"function");
 assert.equal(complete.telegramStarsCatalog.expectedAmount({type:"welcome",params:{}}),50);
});

test("Telegram Stars pre-checkout and successful payment run the same player lifecycle transaction",async()=>{
 const now=NOW,initial=createInitialPlayerState(now),queries=[];
 const player={id:"123",name:"Test Farmer",banned:false,state:initial};
 const client={
  query:async(sql,params=[])=>{
   queries.push({sql,params});
   if(sql.includes("SELECT id,banned,state FROM players"))return {rows:[player],rowCount:1};
   if(sql.includes("FROM game_events"))return {rows:[],rowCount:0};
   if(sql.includes("SELECT player_id,payment_type,amount,currency,status,payload FROM payment_events"))return {rows:[],rowCount:0};
   return {rows:[],rowCount:1};
  },
  release:()=>{},
 };
 const paymentPool={connect:async()=>client,query:client.query.bind(client)};
 const service=createFarmApplicationService({
  pool:paymentPool,now:()=>now,legacyLifecycle:{farmerWork:async()=>{}},
 });
 const pre=await service.telegramStars.validatePreCheckout({playerId:"123",invoicePayload:"wel",totalAmount:50,currency:"XTR"});
 assert.deepEqual(pre,{ok:true});
 const paid=await service.telegramStars.confirmPayment({
  playerId:"123",
  payment:{currency:"XTR",total_amount:50,invoice_payload:"wel",telegram_payment_charge_id:"charge-123"},
 });
 assert.equal(paid.status,"completed");
 assert.ok(queries.some(x=>x.sql.includes("INSERT INTO payment_events")));
 assert.ok(queries.some(x=>x.sql.includes("INSERT INTO farm_activity")));
 assert.ok(queries.some(x=>x.sql.includes("UPDATE players SET state")));
 assert.ok(queries.filter(x=>x.sql.includes("UPDATE players SET name")).length>=2);
});
