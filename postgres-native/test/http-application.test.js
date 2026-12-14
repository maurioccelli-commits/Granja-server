import test from "node:test";
import assert from "node:assert/strict";
import {createPostgresHttpApplication} from "../http/application.js";

function fixture(){
 const pool={query:async()=>({rows:[]})};
 const service={
  mutate:async()=>({}),readState:async()=>({}),animalCareDashboard:()=>({}),
  mercadoPublicar:async()=>({}),mercadoComprar:async()=>({}),mercadoCancelar:async()=>({}),
  mercadoCalificar:async()=>({}),mercadoEstado:async()=>({}),
  adsgramCallback:async()=>({}),monetagPostback:async()=>({}),
 };
 return {pool,service,botToken:"test-token"};
}

test("PostgreSQL HTTP composition root mounts the independent handlers and leaves unknown paths unclaimed",async()=>{
 const app=createPostgresHttpApplication(fixture());
 let called=false;
 const req={url:"/not-a-route",method:"GET",headers:{}};
 const res={writeHead(){called=true;},end(){called=true;}};
 assert.equal(await app(req,res),false);
 assert.equal(called,false);
});

test("PostgreSQL HTTP composition root rejects missing application dependencies",()=>{
 assert.throws(()=>createPostgresHttpApplication({}),/pool PostgreSQL/);
 assert.throws(()=>createPostgresHttpApplication({pool:{query(){}},service:{},botToken:"x"}),/servicio PostgreSQL integrado/);
 assert.throws(()=>createPostgresHttpApplication({pool:{query(){}},service:{mutate(){}},botToken:""}),/BOT_TOKEN/);
});
