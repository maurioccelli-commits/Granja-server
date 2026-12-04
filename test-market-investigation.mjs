import assert from "node:assert/strict";
import {openDb,marketPlayerInvestigation,setMarketRestriction,clearMarketRestriction} from "./server.js";
const db=openDb(":memory:");
try{
 const add=db.prepare("INSERT INTO players(id,name,harv,seed,stake,stake_t,plots,created) VALUES(?,?,?,?,?,?,?,?)");
 add.run(11,"Comprador",500,0,0,900,"[]",100);add.run(22,"Vendedor",700,0,0,800,"[]",200);
 db.prepare("INSERT INTO market_ledger(listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created) VALUES('L1',11,22,'purchase','seed',3,4,'harv',0,100,2,1000)").run();
 db.prepare("INSERT INTO market_reviews(listing_id,reviewer_id,seller_id,rating,created) VALUES('L1',11,22,5,1100)").run();
 db.prepare("INSERT INTO market_risk_events(kind,buyer_id,seller_id,listing_id,observed_count,window_start,occurred) VALUES('rapid_repeat_pair',11,22,'L1',8,0,1200)").run();
 db.prepare("INSERT INTO market_abuse_events(player_id,route,reason,occurred) VALUES(11,'mercado/comprar','rate_limit',1300)").run();
 setMarketRestriction(db,{playerId:11,durationHours:6,reason:"Prueba de restricción documentada"},1400);
 clearMarketRestriction(db,11,1500);
 db.prepare("INSERT INTO market_listings(id,seller_id,item_type,item_id,qty_total,qty_left,pay_type,pay_id,unit_price,status,created,expires,updated) VALUES('L2',22,'seed',3,10,6,'harv',0,25,'active',900,999999,900)").run();
 const b=marketPlayerInvestigation(db,11,2000),s=marketPlayerInvestigation(db,22,2000);
 assert.equal(b.trade.purchases,1);assert.equal(b.trade.itemsBought,4);assert.equal(b.reviewsGiven.length,1);assert.equal(b.risks.length,1);assert.equal(b.abuse.length,1);
 assert.equal(b.restrictions.summary.applied,1);assert.equal(b.restrictions.summary.lifted,1);assert.equal(b.restrictions.history.length,2);assert.equal(b.restrictions.current,null);
 assert.equal(s.restrictions.summary.applied,0);assert.equal(s.restrictions.history.length,0);
 assert.equal(s.trade.sales,1);assert.equal(s.trade.received,98);assert.equal(s.reputation.average,5);assert.equal(s.listings.length,1);
 assert.equal(marketPlayerInvestigation(db,999,2000),null);assert.throws(()=>marketPlayerInvestigation(db,0,2000),/Id de jugador inválido/);
 console.log("Market player investigation: ficha comercial de solo lectura OK");
}finally{db.close()}
