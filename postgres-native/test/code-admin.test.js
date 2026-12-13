import test from "node:test";
import assert from "node:assert/strict";
import {createCodeAdminHandlers} from "../application/code-admin.js";

const NOW=1_800_000_000_000;
function client({duplicate=false,exists=true}={}){
 const calls=[];
 return {calls,query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes("FROM game_codes WHERE code=$1"))return {rows:exists?[{code:params[0],starts_at:0,posted:false,status:"off"}]:[],rowCount:exists?1:0};
  if(sql.includes("SELECT code,rewards"))return {rows:[{code:"QUEUE1"}],rowCount:1};
  if(sql.includes("SELECT * FROM game_codes"))return {rows:[],rowCount:0};
  if(sql.includes("COUNT(*)::int AS total"))return {rows:[{total:0}],rowCount:1};
  if(sql.includes("INSERT INTO game_codes")&&duplicate)throw Object.assign(new Error("duplicate"),{code:"23505"});
  return {rows:[],rowCount:1};
 }};
}
const ctx=db=>({client:db,now:NOW,actor:"admin:123"});
test("admin code creation preserves reward fields, scheduling, publishing and audit",async()=>{
 const db=client(),handlers=createCodeAdminHandlers();
 const code=await handlers.crear(ctx(db),{code:"  promo-123 ",harv:2.5,crop:3,qty:4,aguas:2,remedios:1,parcelas:2,maxUses:25,durationH:24,startAt:NOW+3600000,note:" launch ",publicar:true});
 assert.equal(code,"PROMO-123");
 const insert=db.calls.find(x=>x.sql.includes("INSERT INTO game_codes"));
 const rewards=JSON.parse(insert.params[1]);
 assert.deepEqual(rewards,{harv:2.5,crop:3,qty:4,aguas:2,remedios:1,parcelas:2});
 assert.equal(insert.params[2],25);assert.equal(insert.params[3],NOW+3600000);
 assert.equal(insert.params[4],NOW+3600000+24*3600000);assert.equal(insert.params[7],false);
 assert.ok(db.calls.some(x=>x.sql.includes("INSERT INTO admin_audit")));
 assert.ok(db.calls.some(x=>x.sql.includes("telegram.code.publish")));
});
test("admin code creation validates legacy bounds and translates duplicate code errors",async()=>{
 const handlers=createCodeAdminHandlers(),db=client();
 await assert.rejects(()=>handlers.crear(ctx(db),{code:"AB",maxUses:1,harv:1}),/3 a 24/);
 await assert.rejects(()=>handlers.crear(ctx(db),{code:"VALID1",maxUses:0,harv:1}),/Cantidad de canjes/);
 await assert.rejects(()=>handlers.crear(ctx(db),{code:"VALID2",maxUses:1,harv:1,qty:100001}),/Semillas/);
 await assert.rejects(()=>handlers.crear(ctx(db),{code:"VALID3",maxUses:1,harv:1,aguas:1001}),/Aguas/);
 await assert.rejects(()=>handlers.crear(ctx(db),{code:"VALID4",maxUses:1,harv:"not-a-number"}),/Datos inválidos/);
 await assert.rejects(()=>handlers.crear(ctx(client({duplicate:true})),{code:"VALID5",maxUses:1,harv:1}),/ya existe/);
});
test("admin code actions deactivate, reactivate and queue publishing with audit",async()=>{
 const db=client(),handlers=createCodeAdminHandlers();
 await handlers.accion(ctx(db),{code:"QUEUE1",accion:"desactivado"});
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE game_codes SET status=$2")&&x.params[1]==="off"));
 await handlers.accion(ctx(db),{code:"QUEUE1",accion:"activo"});
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE game_codes SET status=$2")&&x.params[1]==="active"));
 await handlers.accion(ctx(db),{code:"QUEUE1",accion:"publicar"});
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE game_codes SET posted=FALSE")));
 assert.ok(db.calls.some(x=>x.sql.includes("telegram.code.publish")));
 await assert.rejects(()=>handlers.accion(ctx(db),{code:"QUEUE1",accion:"invalid"}),/Acción inválida/);
});
test("publishing callback records success or retryable failure",async()=>{
 const db=client(),handlers=createCodeAdminHandlers();
 assert.deepEqual(await handlers.publicado(ctx(db),{code:"QUEUE1"}),{ok:true,posted:true});
 assert.deepEqual(await handlers.publicado(ctx(db),{code:"QUEUE1",error:"Telegram timeout"}),{ok:false,posted:false});
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE game_codes SET posted=$2")&&x.params[1]===true));
 assert.ok(db.calls.some(x=>x.sql.includes("UPDATE game_codes SET posted=$2")&&x.params[1]===false));
});
test("publish queue and code listing use bounded pagination",async()=>{
 const db=client(),handlers=createCodeAdminHandlers();
 const queue=await handlers.porPublicar(db,NOW);
 assert.equal(queue.length,1);assert.match(db.calls[0].sql,/posted=FALSE/);
 const page=await handlers.listar(db,{limit:1000,offset:-10});
 assert.equal(page.limit,100);assert.equal(page.offset,0);assert.equal(page.total,0);
});
