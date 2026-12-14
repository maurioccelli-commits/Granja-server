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

test("composed game, animal and market routes are dispatched instead of falling through to 404",async()=>{
 const app=createPostgresHttpApplication(fixture());
 async function request(url,method){
  let status=0,body="";
  const req={url,method,headers:{}};
  const res={writeHead(code){status=code;},end(value){body=String(value||"");}};
  assert.equal(await app(req,res),true);
  return {status,body:JSON.parse(body)};
 }
 assert.equal((await request("/api/estado","GET")).status,401);
 assert.equal((await request("/api/animal/cuidado","GET")).status,401);
 assert.equal((await request("/api/mercado/estado","POST")).status,401);
});

test("native farm service boots with the complete legacy lifecycle and PostgreSQL catalogs",async()=>{
 const {createFarmApplicationService}=await import("../application/farm-service.js");
 const {createLegacyPublicStateConfig}=await import("../application/legacy-public-state-config.js");
 const pool={query:async()=>({rows:[]}),connect:async()=>{throw new Error("No DB access expected during composition");}};
 const config=createLegacyPublicStateConfig({});
 const service=createFarmApplicationService({
  pool,publicStateConfig:config,farmerOffline:{},legacyLifecycle:{},
  crops:config.crops,animals:config.animals,themes:config.themes,decor:config.decor,
  adsConfig:config.adsConfig,referralsEnabled:config.referralsEnabled,appLink:config.appLink,
 });
 assert.equal(service.legacyLifecycleReady,true);
 assert.equal(typeof service.mutate,"function");
 assert.equal(typeof service.readState,"function");
 assert.equal(typeof service.telegramStars.confirmPayment,"function");
 assert.equal(typeof service.adsgramCallback,"function");
 assert.equal(typeof service.mercadoComprar,"function");
});

test("Stars HTTP endpoints stay unmounted when the PostgreSQL feature flag is disabled",async()=>{
 const {createFarmApplicationService}=await import("../application/farm-service.js");
 const {createLegacyPublicStateConfig}=await import("../application/legacy-public-state-config.js");
 const pool={query:async()=>({rows:[]}),connect:async()=>{throw new Error("No DB access expected during composition");}};
 const config=createLegacyPublicStateConfig({});
 const service=createFarmApplicationService({pool,publicStateConfig:config,farmerOffline:{},legacyLifecycle:{},starsEnabled:false});
 assert.equal(service.legacyLifecycleReady,true);
 assert.equal(service.telegramStars,null);
 const app=createPostgresHttpApplication({pool,service,botToken:"test-token"});
 let status=0;
 const req={url:"/api/telegram/stars/invoice",method:"POST",headers:{}};
 const res={writeHead(code){status=code;},end(){}};
 assert.equal(await app(req,res),false);
});
