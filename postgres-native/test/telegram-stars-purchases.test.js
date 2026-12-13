import test from "node:test";
import assert from "node:assert/strict";
import { createTelegramStarsCatalog } from "../application/telegram-stars-catalog.js";
import { parseTelegramStarsPayload } from "../application/telegram-stars.js";
import { createTelegramStarsPurchaseHandlers } from "../application/telegram-stars-purchases.js";
import { CROPS,HOUR } from "../domains/crops.js";

function stateFixture(now=1_800_000_000_000) {
  return {
    harv:0,seeds:Array(25).fill(0),seedLots:Array.from({length:25},()=>({eligible:0,excluded:0})),
    stakes:Array(25).fill(0),earned:Array(25).fill(0),plots:[{c:0,rem:5*HOUR,tot:5*HOUR,lt:now,sa:now,x:false},null,null],
    animals:[{n:0,fu:0,pt:0,st:0},{n:0,fu:0,pt:0,st:0},{n:0,fu:0,pt:0,st:0},{n:0,fu:0,pt:0,st:0},{n:1,fu:0,pt:now,st:0,wa:now}],
    extra:{wa:[0,0,0],ag:0,rm:0,dc:[],dp:[]},
  };
}
const playerFor=state=>({id:"123",banned:false,state});
const invoice=payload=>parseTelegramStarsPayload(payload);

test("legacy Stars product handler validates and grants every product family with correct provenance",async()=>{
  const now=1_800_000_000_000,catalog=createTelegramStarsCatalog(),handlers=createTelegramStarsPurchaseHandlers({catalog,preparePlayer:async()=>{},rng:()=>0});
  const state=stateFixture(now),player=playerFor(state);
  const apply=async(payload,amount)=>{
    const parsed=invoice(payload);assert.ok(parsed,payload);
    assert.equal((await handlers.validateInvoice({player,invoice:parsed,totalAmount:amount,now})).ok,true,payload);
    const result=await handlers.applyPurchase({player,state,invoice:parsed,payment:{total_amount:amount},now});
    assert.equal(result.ok,true,payload);return result;
  };
  await apply("wel",50);
  assert.equal(state.harv,3000);assert.equal(state.extra.ag,10);assert.equal(state.extra.rm,3);
  assert.equal(state.seeds[1],5);assert.deepEqual(state.seedLots[1],{eligible:0,excluded:5});
  assert.equal(state.plots.length,4);assert.equal(state.extra.wp,1);
  await apply("adn:girasoles",25);assert.deepEqual(state.extra.dc,["girasoles"]);
  await apply("ani:4:2",300);assert.equal(state.animals[4].n,3);
  await apply("agq:3",3);assert.equal(state.extra.ag,13);
  await apply("agu:24",2);assert.equal(state.extra.ag,15);
  await apply("rmd:6",5);assert.equal(state.extra.rm,9);
  await apply("grj:7",100);assert.equal(state.extra.fm.until,now+7*24*HOUR);assert.equal(state.extra.fm.tr,true);
  await apply("ria:12:4",1);assert.equal(state.animals[4].wa,now+12*HOUR);assert.ok(state.animals[4].an.every(record=>record.wa===now+12*HOUR));
  await apply("rie:12:0",1);assert.equal(state.extra.wa[0],now+12*HOUR);
  await apply("sem:0:20",100);assert.equal(state.seeds[0],20);assert.deepEqual(state.seedLots[0],{eligible:0,excluded:20});
  await apply("semillas10",50);assert.equal(state.seeds[0],30);
  await apply("acel:0",10);assert.equal(state.plots[0].rem,4*HOUR);
  assert.equal(CROPS.length,25);
});

test("Stars purchases reject stale state, invalid amount and locked crop without mutation",async()=>{
  const now=1_800_000_000_000,catalog=createTelegramStarsCatalog(),handlers=createTelegramStarsPurchaseHandlers({catalog,preparePlayer:async()=>{}}),state=stateFixture(now),player=playerFor(state);
  const wrong=await handlers.validateInvoice({player,invoice:invoice("wel"),totalAmount:49,now});
  assert.equal(wrong.ok,false);assert.equal(state.extra.wp,undefined);
  const full=stateFixture(now);full.animals[4].n=5;
  const noCapacity=await handlers.validateInvoice({player:playerFor(full),invoice:invoice("ani:4"),totalAmount:150,now});
  assert.equal(noCapacity.ok,false);
  const locked=await handlers.validateInvoice({player,invoice:invoice("sem:5:10"),totalAmount:catalog.cropPackStars[5],now});
  assert.equal(locked.ok,false);
  const dryState=stateFixture(now);dryState.plots=[null,null,null];
  const noPlot=await handlers.validateInvoice({player:playerFor(dryState),invoice:invoice("rie:12:todas"),totalAmount:1,now});
  assert.equal(noPlot.ok,false);
});

test("Stars corral watering validates every individual animal timer",async()=>{
 const now=1_800_000_000_000,catalog=createTelegramStarsCatalog(),handlers=createTelegramStarsPurchaseHandlers({catalog,preparePlayer:async()=>{}}),state=stateFixture(now);
 state.animals[4].n=2;
 state.animals[4].an=[{id:1,fu:now,wa:now},{id:2,fu:now,wa:now+6*HOUR}];
 state.animals[4].wa=now;
 const invoiceData=invoice("ria:12:4");
 const accepted=await handlers.validateInvoice({player:playerFor(state),invoice:invoiceData,totalAmount:1,now});
 assert.equal(accepted.ok,true);
 state.animals[4].an[1].wa=now+20*HOUR;
 const rejected=await handlers.validateInvoice({player:playerFor(state),invoice:invoiceData,totalAmount:1,now});
 assert.equal(rejected.ok,false);
});

test("Stars invoice quote computes current availability and price without mutating the player",async()=>{
 const now=1_800_000_000_000,catalog=createTelegramStarsCatalog(),state=stateFixture(now),player=playerFor(state);
 let prepared=0;
 const handlers=createTelegramStarsPurchaseHandlers({catalog,preparePlayer:async({state,mode})=>{prepared++;assert.equal(mode,"quote");assert.notEqual(state,player.state);state.harv+=1;}});
 const plot=await handlers.quoteInvoice({client:{},player,invoice:invoice("rie:12:todas"),now});
 assert.deepEqual(plot,{ok:true,amount:1});
 const animal=await handlers.quoteInvoice({client:{},player,invoice:invoice("ria:24:4"),now});
 assert.deepEqual(animal,{ok:true,amount:2});
 const seeds=await handlers.quoteInvoice({client:{},player,invoice:invoice("sem:0:10"),now});
 assert.deepEqual(seeds,{ok:true,amount:50});
 assert.equal(prepared,3);
 assert.equal(state.plots[0].rem,5*HOUR);
 assert.equal(state.extra.wa[0],0);
 const unavailable=stateFixture(now);unavailable.animals[4].n=0;unavailable.animals[4].an=[];
 const rejected=await handlers.quoteInvoice({client:{},player:playerFor(unavailable),invoice:invoice("ria:12:4"),now});
 assert.equal(rejected.ok,false);
 assert.equal(unavailable.animals[4].n,0);
});
