import assert from "node:assert/strict";
import { openDb, createMarketRiskMonitor } from "./server.js";

let now = 1_800_700_000_000;
const db = openDb(":memory:");
try {
  const monitor = createMarketRiskMonitor(db, () => now);
  const addPurchase = (listing, buyer, seller, at = now) => db.prepare(`INSERT INTO market_ledger
    (listing_id,actor_id,counterparty_id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created)
    VALUES(?,?,?,'purchase','seed',0,1,'harv',0,10,0,?)`).run(listing,buyer,seller,at);

  addPurchase("normal-1", 101, 202);
  assert.deepEqual(monitor.inspectPurchase({ listingId:"normal-1", buyerId:101, sellerId:202 }), []);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_risk_events").get().n, 0);

  for (let i=0;i<8;i++) addPurchase("repeat-"+i, 301, 402, now - (8-i)*1000);
  const flags = monitor.inspectPurchase({ listingId:"repeat-trigger", buyerId:301, sellerId:402 });
  assert.ok(flags.some(x=>x.kind==="rapid_repeat_pair"));
  assert.equal(flags.find(x=>x.kind==="rapid_repeat_pair").observedCount, 8);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_risk_events WHERE kind='rapid_repeat_pair'").get().n, 1);

  addPurchase("repeat-extra", 301, 402);
  monitor.inspectPurchase({ listingId:"repeat-extra", buyerId:301, sellerId:402 });
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_risk_events WHERE kind='rapid_repeat_pair'").get().n, 1);

  addPurchase("reverse", 402, 301);
  const reciprocal = monitor.inspectPurchase({ listingId:"reverse-trigger", buyerId:402, sellerId:301 });
  assert.ok(reciprocal.some(x=>x.kind==="reciprocal_trading"));
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_risk_events WHERE kind='reciprocal_trading'").get().n, 1);

  // Circuito dirigido de tres jugadores: A compra a B, B a C y C a A.
  addPurchase("cycle-ab", 501, 502, now-3000);
  addPurchase("cycle-bc", 502, 503, now-2000);
  addPurchase("cycle-ca", 503, 501, now-1000);
  const cycleFlags=monitor.inspectPurchase({listingId:"cycle-ca",buyerId:503,sellerId:501});
  assert.ok(cycleFlags.some(x=>x.kind==="group_trade_cycle"));
  assert.equal(cycleFlags.find(x=>x.kind==="group_trade_cycle").observedCount,3);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_risk_events WHERE kind='group_trade_cycle'").get().n,1);
  // El ciclo no impide registrar ni procesar la operación.
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_ledger WHERE listing_id='cycle-ca' AND kind='purchase'").get().n,1);
  // Una cuenta que comercia con cinco contrapartes distintas genera señal de concentración.
  for (let i=0;i<4;i++) addPurchase("hub-"+i,700,710+i,now-4000+i*500);
  // La compra ya está asentada en el ledger cuando se evalúa la señal.
  addPurchase("hub-trigger",700,714);
  const hubFlags=monitor.inspectPurchase({listingId:"hub-trigger",buyerId:700,sellerId:714});
  assert.ok(hubFlags.some(x=>x.kind==="market_account_hub"));
  assert.equal(hubFlags.find(x=>x.kind==="market_account_hub").observedCount,5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_risk_events WHERE kind='market_account_hub' AND buyer_id=700").get().n,1);
  // La señal no bloquea ni elimina la compra ya registrada.
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_ledger WHERE listing_id='hub-trigger'").get().n,1);

  // Dos jugadores en ambos sentidos no constituyen un circuito de grupo.
  addPurchase("two-way-ab",601,602,now-1000);
  addPurchase("two-way-ba",602,601,now-500);
  const twoWay=monitor.inspectPurchase({listingId:"two-way-ba",buyerId:602,sellerId:601});
  assert.ok(!twoWay.some(x=>x.kind==="group_trade_cycle"));
  const row = db.prepare("SELECT * FROM market_risk_events WHERE kind='reciprocal_trading' AND buyer_id=402 AND seller_id=301 ORDER BY id DESC LIMIT 1").get();
  assert.equal(row.buyer_id, 402);
  assert.equal(row.seller_id, 301);
  assert.equal("pay_qty" in row, false);
  assert.equal("request_body" in row, false);
  assert.equal(row.status, "open");
  assert.equal(row.review_note, "");
  // El panel administrativo puede revisar, descartar y reabrir sin borrar la auditoría.
  db.prepare("UPDATE market_risk_events SET status=?,review_note=?,reviewed_at=? WHERE id=?")
    .run("reviewed","Operación legítima verificada",now,row.id);
  let reviewed=db.prepare("SELECT status,review_note,reviewed_at FROM market_risk_events WHERE id=?").get(row.id);
  assert.deepEqual({...reviewed},{status:"reviewed",review_note:"Operación legítima verificada",reviewed_at:now});
  db.prepare("UPDATE market_risk_events SET status=?,review_note=?,reviewed_at=? WHERE id=?")
    .run("dismissed","Sin indicios adicionales",now+1,row.id);
  reviewed=db.prepare("SELECT status,review_note FROM market_risk_events WHERE id=?").get(row.id);
  assert.deepEqual({...reviewed},{status:"dismissed",review_note:"Sin indicios adicionales"});
  db.prepare("UPDATE market_risk_events SET status='open',reviewed_at=0 WHERE id=?").run(row.id);
  assert.equal(db.prepare("SELECT status FROM market_risk_events WHERE id=?").get(row.id).status,"open");
  assert.deepEqual(Object.keys(monitor).sort(), ["inspectPurchase"]);
  console.log("Market risk monitor: repetición, intercambio recíproco y circuitos de tres jugadores; deduplicación y revisión no bloqueante: OK");
} finally { db.close(); }
