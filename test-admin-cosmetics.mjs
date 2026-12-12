import assert from "node:assert/strict";
process.env.DEV_MODE="1";
process.env.MGR_ADMIN_SECRET="test-admin-cosmetics-secret";
const {openDb,createServer,createGame,THEMES,DECOR}=await import("./server.js");
const db=openDb(":memory:"),game=createGame(db),server=createServer(db);
const admin={"content-type":"application/json","x-mgr-admin-secret":process.env.MGR_ADMIN_SECRET};
const req=async(path,method="GET",headers=admin,body)=>{const r=await fetch("http://127.0.0.1:"+server.address().port+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});let data={};try{data=await r.json()}catch{}return {status:r.status,data};};
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
try{
 const id=992000001;game.estado(id,"Cosmetic Test");
 assert.equal((await req("/admin/jugador?id="+id,"GET",{})).status,401);
 let detail=await req("/admin/jugador?id="+id);
 assert.equal(detail.status,200);
 assert.deepEqual(detail.data.themes.owned,["pradera"]);
 assert.deepEqual(detail.data.decor.owned,[]);
 const theme=THEMES.find(x=>x.id!=="pradera"),decor=DECOR[0];
 let r=await req("/admin/cosmeticos","POST",{}, {id,tipo:"tema",item:theme.id,accion:"dar"});assert.equal(r.status,401);
 r=await req("/admin/cosmeticos","POST",admin,{id,tipo:"tema",item:theme.id,accion:"dar"});assert.equal(r.status,200);
 r=await req("/admin/cosmeticos","POST",admin,{id,tipo:"tema",item:theme.id,accion:"dar"});assert.equal(r.status,200,"dar un tema ya poseído debe ser idempotente");
 detail=await req("/admin/jugador?id="+id);assert.ok(detail.data.themes.owned.includes(theme.id));
 // Set it active through the existing game action, then removal must restore Pradera.
 game.usarTema(id,"Cosmetic Test",{theme:theme.id});
 r=await req("/admin/cosmeticos","POST",admin,{id,tipo:"tema",item:theme.id,accion:"quitar"});assert.equal(r.status,200);
 detail=await req("/admin/jugador?id="+id);assert.equal(detail.data.themes.active,"pradera");assert.ok(!detail.data.themes.owned.includes(theme.id));
 r=await req("/admin/cosmeticos","POST",admin,{id,tipo:"tema",item:"pradera",accion:"quitar"});assert.equal(r.status,400);
 r=await req("/admin/cosmeticos","POST",admin,{id,tipo:"adorno",item:decor.id,accion:"dar"});assert.equal(r.status,200);
 r=await req("/admin/cosmeticos","POST",admin,{id,tipo:"adorno",item:decor.id,accion:"dar"});assert.equal(r.status,200);
 detail=await req("/admin/jugador?id="+id);assert.deepEqual(detail.data.decor.owned,[decor.id]);
 r=await req("/admin/cosmeticos","POST",admin,{id,tipo:"adorno",item:decor.id,accion:"quitar"});assert.equal(r.status,200);
 detail=await req("/admin/jugador?id="+id);assert.deepEqual(detail.data.decor.owned,[]);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM admin_log WHERE action='cosmetico' AND player_id=?").get(id).n,6);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM payments WHERE player_id=?").get(id).n,0,"la gestión no debe simular pagos Stars");
 console.log("Admin cosmetics: auth, themes, ornaments, duplicate grants, active-theme fallback, logs and no payment side effects: OK");
}finally{await new Promise(ok=>server.close(ok));db.close();}
