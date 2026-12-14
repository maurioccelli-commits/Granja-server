import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createPool,withTransaction} from "./db.js";
import {migrate} from "./migrate.js";
import {createFarmApplicationService} from "./application/farm-service.js";
import {createLegacyPublicStateConfig} from "./application/legacy-public-state-config.js";
import {createPostgresHttpApplication} from "./http/application.js";
import {processCodePublicationBatch} from "./application/code-publisher.js";
import {createCodeAdminHandlers} from "./application/code-admin.js";
import {startPostgresR2BackupScheduler} from "./application/r2-backup-scheduler.js";
import {randomUUID} from "node:crypto";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const PUBLIC_DIR=path.join(ROOT,"public");
const MIME_TYPES={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json; charset=utf-8",".webmanifest":"application/manifest+json",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg",".webp":"image/webp",".svg":"image/svg+xml",".ico":"image/x-icon",".woff2":"font/woff2"};

function escapeHtml(value){return String(value).replace(/[&<>]/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[ch]));}
function formatCodePublication(code){
 const rewards=code.rewards||{},crops=publicStateConfig.crops||[];
 const parts=[];
 if(Number(rewards.harv)>0)parts.push(Number(rewards.harv).toLocaleString("es-AR")+" 🌾 cosechas");
 if(Number(rewards.qty)>0)parts.push(Number(rewards.qty)+" × semillas de "+(crops[Number(rewards.crop)]?.name||"cultivo"));
 if(Number(rewards.aguas)>0)parts.push(Number(rewards.aguas)+" 💧 aguas");
 if(Number(rewards.remedios)>0)parts.push(Number(rewards.remedios)+" 💊 remedios");
 if(Number(rewards.parcelas)>0)parts.push(Number(rewards.parcelas)+" 🟫 parcelas");
 const expiry=Number(code.ends_at)>0?"Vale hasta el "+new Date(Number(code.ends_at)).toLocaleString("es-AR",{timeZone:"America/Argentina/Buenos_Aires"}):"Sin vencimiento";
 const appLink=publicStateConfig.appLink||process.env.BOT_LINK||"";
 const redeemUrl=appLink?appLink+(appLink.includes("?")?"&":"?")+"startapp=c_"+encodeURIComponent(code.code):"";
 const keyboard=[[{text:"📋 Copiar código",copy_text:{text:code.code}}]];
 if(redeemUrl)keyboard.push([{text:"🎁 CANJEAR EN LA GRANJA",url:redeemUrl}]);
 return {chat_id:process.env.CODES_CHAT,text:["🎁 <b>CÓDIGO MINI GRANJA</b> 🎁","","👉 <code>"+escapeHtml(code.code)+"</code> 👈","Tocá el código para copiarlo","","🏆 Premio: "+escapeHtml(parts.join(" + ")),"👥 Solo los primeros "+Number(code.max_uses).toLocaleString("es-AR")+" jugadores","⏳ "+expiry,"","🎮 Juego → 🎯 Misiones → 🎟️ Canjear código"].join("\n"),parse_mode:"HTML",disable_web_page_preview:true,reply_markup:{inline_keyboard:keyboard}};
}
async function publishTelegramCode(code){
 const token=process.env.BOT_TOKEN;
 if(!token||!process.env.CODES_CHAT)throw new Error("Telegram code publisher is not configured");
 const response=await fetch("https://api.telegram.org/bot"+token+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(formatCodePublication(code))});
 const data=await response.json().catch(()=>null);
 if(!response.ok||!data?.ok)throw new Error(String(data?.description||"Telegram sendMessage failed").slice(0,300));
 return data.result;
}

const pool=createPool();
const codeAdmin=createCodeAdminHandlers();
const AUTO_CODE_REWARDS=[{aguas:2},{harv:300},{qty:3,crop:0},{remedios:1},{aguas:1,harv:150},{qty:2,crop:1}];
async function maybeCreateAutomaticCode(){
 const now=Date.now();
 await withTransaction(pool,async client=>{
  await client.query("SELECT pg_advisory_xact_lock($1)",[781244902]);
  const setting=await client.query("SELECT value FROM app_settings WHERE key='codes_auto_enabled' FOR UPDATE");
  if(setting.rows[0]?.value!==true)return;
  const last=await client.query("SELECT COALESCE(MAX(created_at),0)::bigint AS created FROM game_codes WHERE note='auto'");
  if(now-Number(last.rows[0]?.created||0)<6*60*60*1000)return;
  const reward=AUTO_CODE_REWARDS[Math.floor(Math.random()*AUTO_CODE_REWARDS.length)];
  const code=await codeAdmin.crear({client,actor:"system",now,requestId:randomUUID()},{...reward,maxUses:100,durationH:6,note:"auto",publicar:true});
  await client.query("UPDATE game_codes SET seed_eligible=TRUE WHERE code=$1",[code]);
  console.log("Automatic Telegram code queued:",code);
 });
}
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
  authorizeAdmin:async({actorId,action})=>String(actorId)==="admin"&&String(action).startsWith("market."),
});
const handleApplication=createPostgresHttpApplication({
  pool,service,botToken:process.env.BOT_TOKEN,
  webhookSecret:process.env.WEBHOOK_SECRET,
  adminSecret:process.env.MGR_ADMIN_SECRET,
  publicStateConfig,env:process.env,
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
    if(url.pathname.startsWith("/api/")){json(res,404,{error:"Ruta no implementada"});return;}
    if(req.method==="GET"||req.method==="HEAD"){
      let decoded;
      try{decoded=decodeURIComponent(url.pathname);}catch{json(res,400,{error:"Ruta inválida"});return;}
      const relative=decoded==="/"?"index.html":decoded==="/admin"?"admin.html":decoded.replace(/^\/+/, "");
      const file=path.resolve(PUBLIC_DIR,relative);
      if(file!==PUBLIC_DIR&&!file.startsWith(PUBLIC_DIR+path.sep)){json(res,404,{error:"No encontrado"});return;}
      let stat;
      try{stat=await fs.promises.stat(file);}catch{stat=null;}
      if(!stat?.isFile()){json(res,404,{error:"No encontrado"});return;}
      const adminAsset=decoded==="/admin"||decoded==="/admin.html"||decoded.startsWith("/mgr/");
      res.writeHead(200,{"content-type":MIME_TYPES[path.extname(file).toLowerCase()]||"application/octet-stream","x-content-type-options":"nosniff",...(adminAsset?{"cache-control":"no-store, no-cache, must-revalidate","pragma":"no-cache","expires":"0"}:{})});
      if(req.method==="HEAD"){res.end();return;}
      fs.createReadStream(file).pipe(res);
      return;
    }
    json(res,404,{error:"Ruta no implementada"});
  }catch(error){
    console.error("Error no controlado en HTTP PostgreSQL:",error);
    if(!res.headersSent)json(res,500,{error:"Error interno"});
    else res.destroy();
  }
});

let stopR2BackupScheduler=()=>{};
async function shutdown(signal){
  stopR2BackupScheduler();
  console.log(`Recibida señal ${signal}; cerrando servidor y pool`);
  server.close(async()=>{await pool.end();process.exit(0);});
  setTimeout(()=>process.exit(1),10_000).unref();
}
process.once("SIGTERM",()=>shutdown("SIGTERM"));
process.once("SIGINT",()=>shutdown("SIGINT"));

try{
  await migrate(pool);
  if(!service.legacyLifecycleReady)throw new Error("El ciclo completo del juego no está configurado; se cancela el arranque fail-closed");
  stopR2BackupScheduler=startPostgresR2BackupScheduler({pool,scriptPath:path.join(ROOT,"postgres-native/scripts/pg-backup.sh"),env:process.env});
  server.listen(port,"0.0.0.0",()=>console.log(`Mini Granja PostgreSQL escuchando en ${port}`));

if(process.env.BOT_TOKEN&&process.env.CODES_CHAT){
 let publishingCodes=false;
 const publishPendingCodes=async()=>{
  if(publishingCodes)return;
  publishingCodes=true;
  try{
   await maybeCreateAutomaticCode();
   const result=await processCodePublicationBatch(pool,{publishCode:publishTelegramCode,limit:10,leaseMs:60_000});
   if(result.claimed)console.log("Telegram code publication batch:",JSON.stringify(result));
  }catch(error){console.error("Telegram code publication worker failed:",error);}
  finally{publishingCodes=false;}
 };
 void publishPendingCodes();
 const codePublisherTimer=setInterval(()=>void publishPendingCodes(),30_000);
 codePublisherTimer.unref?.();
}

}catch(error){
  console.error("No se pudo iniciar el backend PostgreSQL:",error);
  await pool.end();
  process.exit(1);
}
