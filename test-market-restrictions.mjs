import assert from "node:assert/strict";
import { openDb, getMarketRestriction, assertMarketNotRestricted, setMarketRestriction, clearMarketRestriction, listMarketRestrictions } from "./server.js";

const db = openDb(":memory:");
const now = 1_800_800_000_000;
try {
  db.prepare("INSERT INTO players(id,name,harv,seed,stake,stake_t,plots,created) VALUES(?,?,?,?,?,?,?,?)")
    .run(4401,"Granjero de prueba",100,0,0,now,"[]",now);

  assert.equal(getMarketRestriction(db,4401,now),null);
  assert.equal(assertMarketNotRestricted(db,4401,now),true);

  const applied = setMarketRestriction(db,{playerId:4401,durationHours:24,reason:"Revisión manual de actividad comercial"},now);
  assert.equal(applied.ok,true);
  assert.equal(applied.restriction.player_id,4401);
  assert.equal(applied.restriction.expires_at,now+24*60*60_000);
  assert.throws(()=>assertMarketNotRestricted(db,4401,now),e=>e.status===403 && /restricción temporal/.test(e.message));
  assert.equal(assertMarketNotRestricted(db,4402,now),true);

  const renewed = setMarketRestriction(db,{playerId:4401,durationHours:6,reason:"La revisión manual continúa"},now+1000);
  assert.equal(renewed.restriction.expires_at,now+1000+6*60*60_000);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_restrictions WHERE player_id=4401").get().n,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM market_restriction_log WHERE player_id=4401 AND action='restricted'").get().n,2);

  const active = listMarketRestrictions(db,now+2000);
  assert.equal(active.active.length,1);
  assert.equal(active.active[0].name,"Granjero de prueba");
  assert.equal(active.history.length,2);

  assert.deepEqual(clearMarketRestriction(db,4401,now+3000),{ok:true,cleared:true});
  assert.equal(getMarketRestriction(db,4401,now+3001),null);
  assert.deepEqual(clearMarketRestriction(db,4401,now+4000),{ok:true,cleared:false});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM admin_log WHERE action IN ('market_restriction_set','market_restriction_lifted')").get().n,3);
  const summary = listMarketRestrictions(db,now+4000).summary;
  assert.equal(summary.length,1);
  assert.equal(summary[0].player_id,4401);
  assert.equal(summary[0].applied,2);
  assert.equal(summary[0].lifted,1);
  assert.equal(summary[0].active,0);
  assert.equal(summary[0].last_reason,"La revisión manual continúa");


  assert.equal(getMarketRestriction(db,4401,now+7*60*60_000),null);
  assert.throws(()=>setMarketRestriction(db,{playerId:4401,durationHours:2,reason:"Motivo suficientemente largo"},now),e=>e.status===400);
  assert.throws(()=>setMarketRestriction(db,{playerId:4401,durationHours:1,reason:"corto"},now),e=>e.status===400);
  assert.throws(()=>setMarketRestriction(db,{playerId:9999,durationHours:1,reason:"Motivo suficientemente largo"},now),e=>e.status===404);
  assert.throws(()=>clearMarketRestriction(db,0,now),e=>e.status===400);

  console.log("Market restrictions: manuales, temporales, auditadas, renovables, reversibles y no globales: OK");
} finally { db.close(); }
