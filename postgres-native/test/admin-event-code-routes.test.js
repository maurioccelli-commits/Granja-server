import test from "node:test";
import assert from "node:assert/strict";
import {Readable} from "node:stream";
import {createPostgresAdminHttpHandler} from "../http/admin-routes.js";

const secret="admin-events-codes-secret",now=Date.UTC(2026,11,14,12);
function response(){return {status:0,headers:{},body:"",writeHead(status,headers){this.status=status;this.headers=headers;},end(body=""){this.body=body;}};}
function setup(){
 const calls=[];
 const tx={async query(sql,args=[]){
  calls.push({scope:"tx",sql,args});
  if(sql.includes("INSERT INTO game_events")&&sql.includes("RETURNING id"))return {rowCount:1,rows:[{id:"44"}]};
  if(sql.includes("SELECT * FROM game_events WHERE id=$1 FOR UPDATE"))return {rowCount:1,rows:[{id:"44",title:"Evento test",status:"active",ends_at:now+3600000,remaining_ms:3600000}]};
  if(sql.includes("SELECT code,starts_at,posted,status FROM game_codes"))return {rowCount:1,rows:[{code:"TEST123",starts_at:0,posted:true,status:"active"}]};
  return {rowCount:1,rows:[]};
 },release(){}};
 const pool={async query(sql,args=[]){
  calls.push({scope:"pool",sql,args});
  if(sql.includes("FROM game_events ORDER BY id DESC"))return {rows:[{id:"9",type:"regalo",title:"Regalo",description:"Premio",params:{crop:0,qty:5,harv:0},status:"active",duration_ms:3600000,ends_at:now+3600000,remaining_ms:3600000,starts_at:0,created_at:now}]};
  if(sql.includes("COUNT(*)::int AS total FROM game_events"))return {rows:[{total:1}]};
  if(sql.includes("FROM game_codes ORDER BY"))return {rows:[{code:"TEST123",rewards:{harv:100,crop:0,qty:0,aguas:0,remedios:0,parcelas:0},max_uses:10,used:0,status:"active",posted:true}]};
  if(sql.includes("COUNT(*)::int AS total FROM game_codes"))return {rows:[{total:1}]};
  if(sql.includes("SELECT occurred_at,detail FROM admin_audit"))return {rows:[]};
  return {rowCount:1,rows:[]};
 },async connect(){return tx;}};
 const handler=createPostgresAdminHttpHandler({pool,secret,publicStateConfig:{crops:Array.from({length:10},(_,i)=>({name:"Crop "+i})),animals:[],themes:[],decor:[]},now:()=>now});
 return {handler,calls};
}
function request(path,method="GET",body,authorized=true){
 const bytes=body===undefined?Buffer.alloc(0):Buffer.from(JSON.stringify(body));
 const req=Readable.from(bytes.length?[bytes]:[]);
 req.url=path;req.method=method;req.headers={...(authorized?{"x-mgr-admin-secret":secret}:{}),"content-type":"application/json","content-length":String(bytes.length)};
 return req;
}
async function call(handler,path,method,body){
 const req=request(path,method,body),res=response();await handler(req,res,new URL(path,"http://localhost"));return {res,body:res.body?JSON.parse(res.body):null};
}
test("admin events list preserves legacy response projection and syncs scheduled/ended states",async()=>{
 const {handler,calls}=setup(),{res,body}=await call(handler,"/admin/eventos","GET");
 assert.equal(res.status,200);assert.equal(body.eventos[0].id,9);assert.equal(body.eventos[0].desc,"Premio");
 assert.equal(body.eventos[0].fx,"Regalo: 5 semillas");assert.equal(body.tipos.regalo.name,"Regalo para todos");
 assert.ok(calls.some(x=>x.sql.includes("status='active'")&&x.sql.includes("scheduled")));
});
test("admin event create validates input and writes the event plus audit in one transaction",async()=>{
 const {handler,calls}=setup(),{res,body}=await call(handler,"/admin/evento","POST",{type:"regalo",title:"Regalo de prueba",desc:"Semillas",durationH:24,params:{crop:0,qty:5,harv:100},iniciar:true});
 assert.equal(res.status,200);assert.equal(body.id,44);
 assert.ok(calls.some(x=>x.scope==="tx"&&x.sql.includes("INSERT INTO game_events")));
 assert.ok(calls.some(x=>x.scope==="tx"&&x.sql.includes("INSERT INTO admin_audit")));
});
test("admin event action pauses an active event and stores remaining time",async()=>{
 const {handler,calls}=setup(),{res}=await call(handler,"/admin/evento/accion","POST",{id:44,accion:"pausar"});
 assert.equal(res.status,200);assert.ok(calls.some(x=>x.scope==="tx"&&x.sql.includes("UPDATE game_events SET status=$2")));
});
test("admin codes list and create are PostgreSQL-backed; publishing is explicitly fail-closed",async()=>{
 const {handler,calls}=setup(),listed=await call(handler,"/admin/codigos","GET");
 assert.equal(listed.res.status,200);assert.equal(listed.body.codigos[0].code,"TEST123");
 const created=await call(handler,"/admin/codigo","POST",{code:"NEW123",harv:100,maxUses:10,durationH:24});
 assert.equal(created.res.status,200);assert.equal(created.body.code,"NEW123");
 assert.ok(calls.some(x=>x.scope==="tx"&&x.sql.includes("INSERT INTO game_codes")));
 const publishing=await call(handler,"/admin/codigo","POST",{code:"PUB123",harv:100,maxUses:10,publicar:true});
 assert.equal(publishing.res.status,400);
});
test("admin code status actions are audited and Telegram publish action stays disabled",async()=>{
 const {handler,calls}=setup(),changed=await call(handler,"/admin/codigo/accion","POST",{code:"TEST123",accion:"desactivado"});
 assert.equal(changed.res.status,200);assert.ok(calls.some(x=>x.scope==="tx"&&x.sql.includes("UPDATE game_codes SET status=$2")));
 const publishing=await call(handler,"/admin/codigo/accion","POST",{code:"TEST123",accion:"publicar"});
 assert.equal(publishing.res.status,400);
});
test("admin event and code routes still require the admin secret",async()=>{
 const {handler}=setup(),req=request("/admin/eventos","GET",undefined,false),res=response();
 await handler(req,res,new URL(req.url,"http://localhost"));assert.equal(res.status,401);
});

test("automatic code setting can be safely paused and audited in PostgreSQL",async()=>{
 const {handler,calls}=setup(),paused=await call(handler,"/admin/codigo/auto","POST",{on:false});
 assert.equal(paused.res.status,200);assert.equal(paused.body.auto,false);
 assert.ok(calls.some(x=>x.scope==="tx"&&x.sql.includes("INSERT INTO app_settings")));
 assert.ok(calls.some(x=>x.scope==="tx"&&x.sql.includes("INSERT INTO admin_audit")));
});
