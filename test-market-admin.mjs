import assert from "node:assert/strict";
process.env.DEV_MODE="1";
process.env.MGR_ADMIN_SECRET="test-market-admin-secret";
const {openDb,createServer,createDemoMarketRiskEvent}=await import("./server.js");
const db=openDb(":memory:"); const server=createServer(db);
const ah={"content-type":"application/json","x-mgr-admin-secret":process.env.MGR_ADMIN_SECRET};
const uh=id=>({"content-type":"application/json","x-dev-user":String(id)});
const req=async(path,method="GET",headers=ah,body)=>{const r=await fetch("http://127.0.0.1:"+server.address().port+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});let data={};try{data=await r.json()}catch{}return {status:r.status,data}};
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
try {
 const id=990000001; assert.equal((await req("/api/estado","GET",uh(id))).status,200);
 for(const path of ["/admin/mercado","/admin/mercado/abuso","/admin/mercado/decisiones","/admin/mercado/riesgo","/admin/mercado/restricciones","/admin/mercado/jugador?id="+id]) assert.equal((await req(path,"GET",{})).status,401,path+" debe exigir clave");
 const m=await req("/admin/mercado"); assert.equal(m.status,200); for(const k of ["listings","ledger","reviews"]) assert.ok(Array.isArray(m.data[k]));
 const a=await req("/admin/mercado/abuso"); assert.equal(a.status,200); assert.ok(Array.isArray(a.data.events));
 const r=await req("/admin/mercado/riesgo"); assert.equal(r.status,200); assert.ok(Array.isArray(r.data.events)); assert.equal(r.data.reviewOnly,true);
 const c=await req("/admin/mercado/restricciones"); assert.equal(c.status,200); assert.ok(Array.isArray(c.data.active));
 const d=await req("/admin/mercado/decisiones"); assert.equal(d.status,200); assert.ok(Array.isArray(d.data.decisions));
 const inv=await req("/admin/mercado/jugador?id="+id); assert.equal(inv.status,200); for(const k of ["player","trade","reputation","transactions","listings","reviewsReceived","reviewsGiven","risks","abuse","notes","decisions","restrictions"]) assert.ok(k in inv.data,k);
 const note=await req("/admin/mercado/jugador/nota","POST",ah,{playerId:id,note:"Revisión automatizada del expediente"}); assert.equal(note.status,201);
 const dec=await req("/admin/mercado/jugador/decision","POST",ah,{playerId:id,decision:"further_review",rationale:"Se solicita una revisión adicional del historial comercial"}); assert.equal(dec.status,201);
 const rest=await req("/admin/mercado/restringir","POST",ah,{playerId:id,durationHours:1,reason:"Prueba de restricción comercial temporal"}); assert.equal(rest.status,200);
 assert.ok((await req("/admin/mercado/restricciones")).data.active.some(x=>x.player_id===id));
 const lift=await req("/admin/mercado/restriccion/levantar","POST",ah,{playerId:id}); assert.equal(lift.status,200); assert.equal(lift.data.cleared,true);
 const demo=createDemoMarketRiskEvent(db,Date.now()); const reviewed=await req("/admin/mercado/riesgo/revisar","POST",ah,{id:demo.id,status:"reviewed",note:"Evento sintético revisado por test"}); assert.equal(reviewed.status,200);
 assert.equal((await req("/admin/mercado/restringir","POST",{"content-type":"application/json"},{playerId:id,durationHours:1,reason:"No autorizado"})).status,401);
 console.log("Market admin HTTP: auth, dashboard, abuse, risk, restrictions, investigation, notes and decisions: OK");
} finally { await new Promise(ok=>server.close(ok)); db.close(); }
