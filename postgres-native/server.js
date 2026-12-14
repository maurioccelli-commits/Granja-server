import http from "node:http";
import {createPool} from "./db.js";
import {migrate} from "./migrate.js";
import {createFarmApplicationService} from "./application/farm-service.js";
import {createLegacyPublicStateConfig} from "./application/legacy-public-state-config.js";
import {createPostgresHttpApplication} from "./http/application.js";

const pool=createPool();
const port=Number(process.env.PORT||3000);
const publicStateConfig=createLegacyPublicStateConfig(process.env);
const service=createFarmApplicationService({
  pool,
  publicStateConfig,
  farmerOffline:{},
  legacyLifecycle:{},
  crops:publicStateConfig.crops,
  animals:publicStateConfig.animals,
  themes:publicStateConfig.themes,
  decor:publicStateConfig.decor,
  adsConfig:publicStateConfig.adsConfig,
  referralsEnabled:publicStateConfig.referralsEnabled,
  appLink:publicStateConfig.appLink,
  starsEnabled:process.env.STARS_ENABLED==="true",
  starsConfig:{
    starsPrice:Number(process.env.STARS_PRICE||50),
    packSize:publicStateConfig.rules.packSize,
    accelStars:publicStateConfig.accelStars,
    beeStars:Number(process.env.BEE_STARS||150),
    welcomeStars:Number(process.env.STARS_WELCOME_PRICE||publicStateConfig.welcome.stars),
    gainMin:Number(process.env.GAIN_MIN||1.3),
    gainMax:Number(process.env.GAIN_MAX||2),
  },
  marketActive:process.env.MARKET_ENABLED==="true",
});
const handleApplication=createPostgresHttpApplication({
  pool,service,botToken:process.env.BOT_TOKEN,
  webhookSecret:process.env.WEBHOOK_SECRET,
});

const json=(res,status,body)=>{
  res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
  res.end(JSON.stringify(body));
};
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url||"/","http://localhost");
  if(req.method==="GET"&&url.pathname==="/health"){
    json(res,200,{ok:true,service:"mini-granja-postgresql"});
    return;
  }
  if(req.method==="GET"&&url.pathname==="/ready"){
    try{
      await pool.query("SELECT 1");
      if(!service.legacyLifecycleReady){
        json(res,503,{ok:false,database:"postgresql",lifecycle:false});
        return;
      }
      json(res,200,{ok:true,database:"postgresql",lifecycle:true});
    }catch{
      json(res,503,{ok:false,database:"unavailable"});
    }
    return;
  }
  try{
    if(await handleApplication(req,res))return;
    json(res,404,{error:"Ruta no implementada"});
  }catch(error){
    console.error("Error no controlado en HTTP PostgreSQL:",error);
    if(!res.headersSent)json(res,500,{error:"Error interno"});
    else res.destroy();
  }
});

async function shutdown(signal){
  console.log(`Recibida señal ${signal}; cerrando servidor y pool`);
  server.close(async()=>{await pool.end();process.exit(0);});
  setTimeout(()=>process.exit(1),10_000).unref();
}
process.once("SIGTERM",()=>shutdown("SIGTERM"));
process.once("SIGINT",()=>shutdown("SIGINT"));

try{
  await migrate(pool);
  if(!service.legacyLifecycleReady)throw new Error("El ciclo completo del juego no está configurado; se cancela el arranque fail-closed");
  server.listen(port,"0.0.0.0",()=>console.log(`Mini Granja PostgreSQL escuchando en ${port}`));
}catch(error){
  console.error("No se pudo iniciar el backend PostgreSQL:",error);
  await pool.end();
  process.exit(1);
}
