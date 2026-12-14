import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPool} from "../db.js";
import {migrate} from "../migrate.js";
import {createPlayer,getPlayer} from "../players.js";
import {createMarketApplicationService} from "../application/market-service.js";

const state=({seeds=0,eligible=0,excluded=0,harv=0}={})=>({
 level:1,harv,seeds:Array.from({length:25},(_,i)=>i===0?seeds:0),
 stakes:Array(25).fill(0),earned:Array(25).fill(0),plots:[],animals:[],
 extra:{gxp:0,gmax:0,seedProv:Array.from({length:25},(_,i)=>i===0?{eligible,excluded}:{eligible:0,excluded:0}),pr:[],ag:0,rm:0}
});
test("PostgreSQL marketplace preserves atomic transfers, 2% fee, seed provenance, reviews and idempotency",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),base=BigInt(Date.now())*100000n+990n,sellerId=base.toString(),buyerId=(base+1n).toString(),now=Date.now();
 const listingIds=[];
 try{
  await migrate(pool);
  await createPlayer(pool,{id:sellerId,name:"Market seller",initialState:state({seeds:10,eligible:2,excluded:8})});
  await createPlayer(pool,{id:buyerId,name:"Market buyer",initialState:state({harv:1000})});
  const market=createMarketApplicationService({pool,active:true,crops:Array.from({length:25},(_,i)=>({name:"Crop "+i})),animals:[]});
  const publishId=randomUUID(),publishPayload={itemType:"seed",itemId:0,qty:5,payType:"harv",payId:0,unitPrice:100};
  const published=await market.publish({playerId:sellerId,requestId:publishId,payload:publishPayload,now});
  assert.equal(published.result.ok,true);listingIds.push(published.result.listingId);
  const duplicatePublish=await market.publish({playerId:sellerId,requestId:publishId,payload:publishPayload,now:now+1});
  assert.equal(duplicatePublish.replayed,true);assert.deepEqual(duplicatePublish.result,published.result);
  const buyerBefore=await getPlayer(pool,buyerId);assert.equal(buyerBefore.state.harv,1000);
  const buyId=randomUUID(),buyPayload={listingId:published.result.listingId,qty:2};
  const bought=await market.buy({playerId:buyerId,requestId:buyId,payload:buyPayload,now:now+2});
  assert.deepEqual(bought.result,{ok:true,listingId:published.result.listingId,qty:2,total:200,fee:4,sellerReceives:196});
  const duplicateBuy=await market.buy({playerId:buyerId,requestId:buyId,payload:buyPayload,now:now+3});
  assert.equal(duplicateBuy.replayed,true);assert.deepEqual(duplicateBuy.result,bought.result);
  const buyerAfter=await getPlayer(pool,buyerId),sellerAfter=await getPlayer(pool,sellerId);
  assert.equal(buyerAfter.state.harv,800);assert.equal(buyerAfter.state.seeds[0],2);
  assert.deepEqual(buyerAfter.state.extra.seedProv[0],{eligible:0,excluded:2});
  assert.equal(sellerAfter.state.harv,196);assert.equal(sellerAfter.state.seeds[0],5);
  assert.deepEqual(sellerAfter.state.extra.seedProv[0],{eligible:2,excluded:3});
  const listing=(await pool.query("SELECT qty_left,item_provenance FROM market_listings WHERE id=$1",[published.result.listingId])).rows[0];
  assert.equal(Number(listing.qty_left),3);assert.deepEqual(listing.item_provenance,{eligible:0,excluded:3});
  const reviewed=await market.review({playerId:buyerId,requestId:randomUUID(),payload:{listingId:published.result.listingId,rating:5},now:now+4});
  assert.equal(reviewed.result.ok,true);
  const cancelled=await market.cancel({playerId:sellerId,requestId:randomUUID(),payload:{listingId:published.result.listingId},now:now+5});
  assert.equal(cancelled.result.returned,3);
  const sellerFinal=await getPlayer(pool,sellerId);
  assert.equal(sellerFinal.state.seeds[0],8);
  assert.deepEqual(sellerFinal.state.extra.seedProv[0],{eligible:2,excluded:6});
  const ledger=await pool.query("SELECT kind,item_qty,pay_qty,fee FROM market_ledger WHERE listing_id=$1 ORDER BY id",[published.result.listingId]);
  assert.deepEqual(ledger.rows.map(r=>r.kind),["published","purchase","cancelled"]);
  assert.equal(Number(ledger.rows[1].fee),4);
  const listingState=await market.marketState(buyerId,now+6);
  assert.equal(listingState.activo,true);assert.equal(listingState.activeOwn,0);
 }finally{
  await pool.query("DELETE FROM market_reviews WHERE reviewer_id=ANY($1::bigint[]) OR seller_id=ANY($1::bigint[])",[[sellerId,buyerId]]).catch(()=>{});
  await pool.query("DELETE FROM market_ledger WHERE actor_id=ANY($1::bigint[]) OR counterparty_id=ANY($1::bigint[])",[[sellerId,buyerId]]).catch(()=>{});
  await pool.query("DELETE FROM market_requests WHERE actor_id=ANY($1::bigint[])",[[sellerId,buyerId]]).catch(()=>{});
  await pool.query("DELETE FROM market_listings WHERE seller_id=ANY($1::bigint[])",[[sellerId,buyerId]]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=ANY($1::bigint[])",[[sellerId,buyerId]]).catch(()=>{});
  await pool.end();
 }
});
test("market state lazily expires overdue offers and refunds their remaining stock before listing", {skip:!process.env.DATABASE_URL}, async()=>{
 const pool=createPool(),id=(BigInt(Date.now())*100000n+993n).toString(),now=Date.now();let listingId;
 try{
  await migrate(pool);
  const initial=state();initial.extra.ag=5;
  await createPlayer(pool,{id,name:"Expiry on read",initialState:initial});
  const market=createMarketApplicationService({pool,active:true});
  const published=await market.publish({playerId:id,requestId:randomUUID(),payload:{itemType:"water",qty:3,payType:"harv",unitPrice:1},now});
  listingId=published.result.listingId;
  const view=await market.marketState(id,now+73*60*60*1000);
  assert.equal(view.listings.some(x=>x.id===listingId),false);
  assert.equal((await getPlayer(pool,id)).state.extra.ag,5);
  const listing=await pool.query("SELECT status,qty_left FROM market_listings WHERE id=$1",[listingId]);
  assert.equal(listing.rows[0].status,"expired");assert.equal(Number(listing.rows[0].qty_left),3);
 }finally{
  if(listingId){await pool.query("DELETE FROM market_ledger WHERE listing_id=$1",[listingId]).catch(()=>{});await pool.query("DELETE FROM market_listings WHERE id=$1",[listingId]).catch(()=>{});}
  await pool.query("DELETE FROM market_requests WHERE actor_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM market_rate_limits WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM market_abuse_events WHERE player_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});await pool.end();
 }
});
test("PostgreSQL marketplace rejects self-purchase, unavailable stock, invalid resource and expired offers",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),id=(BigInt(Date.now())*100000n+991n).toString(),now=Date.now();
 try{
  await migrate(pool);await createPlayer(pool,{id,name:"Market validation",initialState:state({harv:20})});
  const market=createMarketApplicationService({pool,active:true});
  await assert.rejects(()=>market.publish({playerId:id,requestId:randomUUID(),payload:{itemType:"harv",qty:1,payType:"harv",unitPrice:1},now}),/mismo recurso/);
  const published=await market.publish({playerId:id,requestId:randomUUID(),payload:{itemType:"harv",qty:5,payType:"water",unitPrice:2},now});
  const bad=await market.buy({playerId:id,requestId:randomUUID(),payload:{listingId:published.result.listingId,qty:1},now:now+1}).catch(e=>e);
  assert.match(bad.message,/propia oferta/);
  await assert.rejects(()=>market.publish({playerId:id,requestId:randomUUID(),payload:{itemType:"not-a-resource",qty:1,payType:"harv",unitPrice:1},now}),/Tipo de recurso/);
  const expiry=await market.expireListings(now+73*60*60*1000);
  assert.equal(expiry.expired,1);
  const player=await getPlayer(pool,id);assert.equal(player.state.harv,20);
 }finally{
  await pool.query("DELETE FROM market_ledger WHERE actor_id=$1 OR counterparty_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM market_requests WHERE actor_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM market_listings WHERE seller_id=$1",[id]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=$1",[id]).catch(()=>{});await pool.end();
 }
});

test("marketplace risk monitor flags eight repeated trades within ten minutes without blocking the purchase",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),base=BigInt(Date.now())*100000n+992n,sellerId=base.toString(),buyerId=(base+1n).toString(),now=Date.now();
 let listingId;
 try{
  await migrate(pool);
  const sellerState=state();sellerState.extra.ag=10;
  await createPlayer(pool,{id:sellerId,name:"Risk seller",initialState:sellerState});
  await createPlayer(pool,{id:buyerId,name:"Risk buyer",initialState:state({harv:100})});
  const market=createMarketApplicationService({pool,active:true});
  const published=await market.publish({playerId:sellerId,requestId:randomUUID(),payload:{itemType:"water",qty:10,payType:"harv",unitPrice:1},now});
  listingId=published.result.listingId;
  for(let i=0;i<7;i++)await pool.query(
   "INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created_at) VALUES($1,$2,$3,'purchase','water',0,1,'harv',0,1,0,$4)",
   [listingId,buyerId,sellerId,now-7000+i*500],
  );
  const result=await market.buy({playerId:buyerId,requestId:randomUUID(),payload:{listingId,qty:1},now:now+1});
  assert.equal(result.result.ok,true);
  const risk=await pool.query("SELECT kind,observed_count,status FROM market_risk_events WHERE listing_id=$1",[listingId]);
  assert.equal(risk.rowCount,1);assert.equal(risk.rows[0].kind,"rapid_repeat_pair");
  assert.equal(Number(risk.rows[0].observed_count),8);assert.equal(risk.rows[0].status,"open");
 }finally{
  if(listingId){await pool.query("DELETE FROM market_risk_events WHERE listing_id=$1",[listingId]).catch(()=>{});await pool.query("DELETE FROM market_ledger WHERE listing_id=$1",[listingId]).catch(()=>{});await pool.query("DELETE FROM market_listings WHERE id=$1",[listingId]).catch(()=>{});}
  await pool.query("DELETE FROM market_requests WHERE actor_id=ANY($1::bigint[])",[[sellerId,buyerId]]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=ANY($1::bigint[])",[[sellerId,buyerId]]).catch(()=>{});await pool.end();
 }
});

test("concurrent buyers cannot oversell the final marketplace unit",{skip:!process.env.DATABASE_URL},async()=>{
 const pool=createPool(),base=BigInt(Date.now())*100000n+997n,sellerId=base.toString(),buyerA=(base+1n).toString(),buyerB=(base+2n).toString(),now=Date.now();
 let listingId;
 try{
  await migrate(pool);
  await createPlayer(pool,{id:sellerId,name:"Race seller",initialState:state({seeds:1,eligible:1})});
  await createPlayer(pool,{id:buyerA,name:"Race buyer A",initialState:state({harv:500})});
  await createPlayer(pool,{id:buyerB,name:"Race buyer B",initialState:state({harv:500})});
  const market=createMarketApplicationService({pool,active:true,crops:Array.from({length:25},(_,i)=>({name:"Crop "+i})),animals:[]});
  const published=await market.publish({playerId:sellerId,requestId:randomUUID(),payload:{itemType:"seed",itemId:0,qty:1,payType:"harv",payId:0,unitPrice:100},now});
  listingId=published.result.listingId;
  const results=await Promise.allSettled([
   market.buy({playerId:buyerA,requestId:randomUUID(),payload:{listingId,qty:1},now:now+1}),
   market.buy({playerId:buyerB,requestId:randomUUID(),payload:{listingId,qty:1},now:now+1}),
  ]);
  assert.equal(results.filter(result=>result.status==="fulfilled").length,1);
  assert.equal(results.filter(result=>result.status==="rejected").length,1);
  const listing=(await pool.query("SELECT status,qty_left FROM market_listings WHERE id=$1",[listingId])).rows[0];
  assert.equal(Number(listing.qty_left),0);
  assert.equal(listing.status,"filled");
  const ledger=await pool.query("SELECT kind,item_qty FROM market_ledger WHERE listing_id=$1 ORDER BY id",[listingId]);
  assert.deepEqual(ledger.rows.map(row=>row.kind),["published","purchase"]);
  assert.equal(Number(ledger.rows[1].item_qty),1);
  const buyers=await Promise.all([getPlayer(pool,buyerA),getPlayer(pool,buyerB)]);
  assert.equal(buyers.filter(player=>player.state.seeds[0]===1).length,1);
  assert.equal(buyers.filter(player=>player.state.harv===400).length,1);
 }finally{
  if(listingId){await pool.query("DELETE FROM market_reviews WHERE listing_id=$1",[listingId]).catch(()=>{});await pool.query("DELETE FROM market_ledger WHERE listing_id=$1",[listingId]).catch(()=>{});await pool.query("DELETE FROM market_listings WHERE id=$1",[listingId]).catch(()=>{});}
  await pool.query("DELETE FROM market_requests WHERE actor_id=ANY($1::bigint[])",[[sellerId,buyerA,buyerB]]).catch(()=>{});
  await pool.query("DELETE FROM players WHERE id=ANY($1::bigint[])",[[sellerId,buyerA,buyerB]]).catch(()=>{});
  await pool.end();
 }
});
