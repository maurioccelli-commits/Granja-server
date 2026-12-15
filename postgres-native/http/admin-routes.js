import {timingSafeEqual} from "node:crypto";
import {withTransaction} from "../db.js";
import {getMGRExchangePool,getMGRPoolLiquidityPosition} from "../../mgr-exchange.js";
import {MGR_MAINNET_DISTRIBUTION,verifyMGRMainnetDistribution} from "../../mgr-mainnet-distribution-audit.js";
import {randomUUID} from "node:crypto";
import {addSeedLot,takeSeedLot} from "../domains/seeds.js";
import {addAnimal,normalizeAnimal} from "../domains/animals.js";
import {createFarmerState} from "../domains/farmer.js";
import {REFERRAL_RULES} from "../domains/referrals.js";
import {createCodeAdminHandlers} from "../application/code-admin.js";
import {spawnSync} from "node:child_process";
import {createRailwayUsage} from "../../railway-usage.js";
import {readMgrAdminRoute} from "../application/mgr-admin-readonly.js";
import {checkMgrActivationReadiness,getMgrRuntimeConfig,setMgrUnifiedActivation} from "../application/mgr-activation.js";

const HOUR=3_600_000;
function postgresR2Config(env=process.env){
 const account=String(env.R2_ACCOUNT_ID||"").trim();
 const endpoint=String(env.R2_ENDPOINT||(account?"https://"+account+".r2.cloudflarestorage.com":"")).trim();
 const bucket=String(env.R2_BUCKET||env.R2_BUCKET_NAME||"").trim();
 const access=String(env.AWS_ACCESS_KEY_ID||env.R2_ACCESS_KEY_ID||"").trim();
 const secret=String(env.AWS_SECRET_ACCESS_KEY||env.R2_SECRET_ACCESS_KEY||"").trim();
 return {endpoint,bucket,access,secret,configured:Boolean(endpoint&&bucket&&access&&secret)};
}
function listPostgresR2Backups(env=process.env){
 const cfg=postgresR2Config(env);
 if(!cfg.configured)return {configured:false,bucket:null,backups:[],error:"Configuración R2 incompleta"};
 const prefixes=["postgresql-production",env.R2_PREFIX||"postgresql-production","postgresql/","postgresql-migration-20261214/"];
 const unique=[...new Set(prefixes.map(x=>String(x).replace(/^\/+|\/+$/g,"")+"/"))];
 const backups=[];
 const childEnv={...env,AWS_ACCESS_KEY_ID:cfg.access,AWS_SECRET_ACCESS_KEY:cfg.secret};
 for(const prefix of unique){
  const result=spawnSync("aws",["--endpoint-url",cfg.endpoint,"--region","auto","s3api","list-objects-v2","--bucket",cfg.bucket,"--prefix",prefix,"--max-items","500","--output","json"],{env:childEnv,encoding:"utf8",timeout:20000,maxBuffer:2*1024*1024});
  if(result.error||result.status!==0)throw new Error(String(result.stderr||result.error?.message||"No se pudo consultar el catálogo R2").slice(0,500));
  const parsed=JSON.parse(result.stdout||"{}");
  for(const item of parsed.Contents||[]){
   const key=String(item.Key||"");
   if(!key.endsWith(".dump")||key.endsWith(".dump.manifest"))continue;
   backups.push({id:key,name:key.split("/").pop(),prefix,createdAt:Date.parse(item.LastModified||"")||null,size:Number(item.Size)||0,kind:prefix.includes("migration")?"ensayo aislado de migración":/(staging|drill)/i.test(prefix)?"prefijo staging/drill; origen por verificar":"respaldo PostgreSQL"});
  }
 }
 backups.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
 return {configured:true,bucket:cfg.bucket,backups:backups.slice(0,200),catalog:{available:true,discovered:backups.length},source:"cloudflare_r2_postgresql"};
}

const CODE_ADMIN=createCodeAdminHandlers();
const EVENT_TYPES={
 anuncio:{name:"Anuncio",desc:"Solo muestra un cartel (sin efecto en el juego)",fields:[]},
 cosecha_x:{name:"Cosecha multiplicada",desc:"Las cosechas pagan más 🌾",fields:[{k:"mult",label:"Multiplicador",min:1.1,max:5,def:2}]},
 dobles:{name:"Más cosechas dobles",desc:"Sube la chance de cosecha doble al sembrar",fields:[{k:"pct",label:"Chance %",min:6,max:100,def:25}]},
 crecimiento:{name:"Crecimiento rápido",desc:"Lo que se siembra durante el evento crece más rápido",fields:[{k:"mult",label:"Velocidad",min:1.1,max:4,def:2}]},
 agua_desc:{name:"Agua en oferta",desc:"Descuento al pagar agua con 🌾",fields:[{k:"pct",label:"Descuento %",min:5,max:90,def:50}]},
 semillas_desc:{name:"Semillas en oferta",desc:"Descuento al comprar semillas con 🌾",fields:[{k:"pct",label:"Descuento %",min:5,max:90,def:30}]},
 remedios_desc:{name:"Remedios en oferta",desc:"Descuento al comprar o usar remedios con 🌾",fields:[{k:"pct",label:"Descuento %",min:5,max:90,def:50}]},
 animales_x:{name:"Corral generoso",desc:"Los productos de los animales valen más 🌾",fields:[{k:"mult",label:"Multiplicador",min:1.1,max:5,def:2}]},
 videos_x:{name:"Videos x más",desc:"Los videos dan más semillas y aguas",fields:[{k:"mult",label:"Multiplicador",min:2,max:5,def:2,int:true}]},
 regalo:{name:"Regalo para todos",desc:"Cada jugador puede reclamar un regalo una vez",fields:[{k:"crop",label:"Planta (0=zanahoria…)",min:0,max:9,def:0,int:true},{k:"qty",label:"Semillas",min:0,max:100,def:5,int:true},{k:"harv",label:"🌾",min:0,max:100000,def:0,int:true}]},
};
function eventFx(type,p={}){
 const value=p.mult??p.pct;
 if(type==="anuncio")return "";
 if(type==="cosecha_x")return "Las cosechas pagan x"+value+" 🌾";
 if(type==="dobles")return "Chance de cosecha doble: "+value+"%";
 if(type==="crecimiento")return "Lo que siembres crece x"+value+" más rápido";
 if(type==="agua_desc")return "Agua con "+value+"% de descuento (en 🌾)";
 if(type==="semillas_desc")return "Semillas con "+value+"% de descuento (en 🌾)";
 if(type==="remedios_desc")return "Remedios con "+value+"% de descuento (en 🌾)";
 if(type==="animales_x")return "Productos de animales x"+value+" 🌾";
 if(type==="videos_x")return "Los videos dan x"+value+" semillas y aguas";
 if(type==="regalo")return "Regalo: "+[p.qty>0?p.qty+" semillas":"",p.harv>0?p.harv+" 🌾":""].filter(Boolean).join(" + ");
 return "";
}
const json=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data));};
const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const pageParam=(url,key,fallback,max)=>{const value=Number(url.searchParams.get(key));return Number.isFinite(value)?Math.max(1,Math.min(max,Math.floor(value))):fallback;};
function authorized(req,secret){
 if(typeof secret!=="string"||!secret)return false;
 const provided=String(req.headers?.["x-mgr-admin-secret"]||"");
 const a=Buffer.from(provided),b=Buffer.from(secret);
 return a.length===b.length&&timingSafeEqual(a,b);
}
async function readBody(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});chunks.push(chunk);}
 if(!size)return {};
 let body;try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Object.assign(new Error("JSON inválido"),{status:400});}
 if(!body||typeof body!=="object"||Array.isArray(body))fail("El cuerpo debe ser un objeto JSON");
 return body;
}
function validId(value){return /^[a-z0-9_-]{1,64}$/.test(String(value||""));}
function validTelegramUrl(value){
 try{
  const url=new URL(String(value||""));
  return url.protocol==="https:"&&["t.me","telegram.me"].includes(url.hostname)&&!url.username&&!url.password&&url.pathname.startsWith("/")&&!url.pathname.includes("..")&&((url.searchParams.has("start")&&url.searchParams.get("start"))||(url.searchParams.has("startapp")&&url.searchParams.get("startapp"))||url.pathname.split("/").filter(Boolean).length>=2);
 }catch{return false;}
}
async function audit(client,action,detail,now,playerId=null){
 await client.query("INSERT INTO admin_audit(occurred_at,actor,action,player_id,detail) VALUES($1,'admin',$2,$3,$4::jsonb)",[now,action,playerId,JSON.stringify(detail)]);
}
export function createPostgresAdminHttpHandler({pool,service,secret,publicStateConfig={},adsConfig=publicStateConfig.adsConfig||{},env=process.env,now=()=>Date.now()}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 const getRailwayUsage=createRailwayUsage({env});
 return async function handleAdmin(req,res,url=new URL(req.url||"/","http://localhost")){
  const path=url.pathname;
  const known=new Set(["/admin/stats","/admin/monetizacion","/admin/community","/admin/community/channel","/admin/community/sponsor","/admin/community/channel/delete","/admin/community/toggle","/admin/jugadores","/admin/alertas","/admin/registro","/admin/jugador","/admin/referidos","/admin/mgr/readonly-status","/admin/mgr/ston-pool-read-only","/admin/mgr/audit-distribution","/admin/mgr/test-wallet-status","/admin/mgr/dashboard","/admin/mgr/players","/admin/mgr/withdrawals","/admin/mgr/wallets","/admin/mgr/ledger","/admin/mgr/prize-fund","/admin/mgr/activation-status","/admin/mgr/activation","/admin/mgr/wallets/decision","/admin/dar","/admin/suspender","/admin/cosmeticos","/admin/granjero","/admin/eventos","/admin/evento","/admin/evento/accion","/admin/codigos","/admin/codigo","/admin/codigo/auto","/admin/codigo/accion","/admin/db/backups","/admin/db/backups/r2-health","/admin/railway-consumo","/admin/mercado","/admin/mercado/abuso","/admin/mercado/decisiones","/admin/mercado/jugador","/admin/mercado/riesgo","/admin/mercado/restricciones","/admin/mercado/jugador/decision","/admin/mercado/jugador/nota","/admin/mercado/riesgo/revisar","/admin/mercado/restringir","/admin/mercado/restriccion/levantar"]);
  if(!known.has(path))return false;
  if(!authorized(req,secret)){json(res,401,{error:"No autorizado"});return true;}
  const readOnly=["/admin/db/backups","/admin/db/backups/r2-health","/admin/railway-consumo","/admin/mercado","/admin/mercado/abuso","/admin/mercado/decisiones","/admin/mercado/jugador","/admin/mercado/riesgo","/admin/mercado/restricciones","/admin/eventos","/admin/codigos","/admin/stats","/admin/monetizacion","/admin/community","/admin/jugadores","/admin/alertas","/admin/registro","/admin/jugador","/admin/referidos","/admin/mgr/readonly-status","/admin/mgr/ston-pool-read-only","/admin/mgr/audit-distribution","/admin/mgr/test-wallet-status","/admin/mgr/dashboard","/admin/mgr/players","/admin/mgr/withdrawals","/admin/mgr/wallets","/admin/mgr/ledger","/admin/mgr/prize-fund","/admin/mgr/activation-status"].includes(path);
  if((readOnly&&req.method!=="GET")||(!readOnly&&req.method!=="POST")){json(res,405,{error:"Método no permitido"});return true;}
  try{
   const timestamp=now();
   if(path==="/admin/mgr/activation-status"){
    const [config,readiness]=await Promise.all([getMgrRuntimeConfig(pool),checkMgrActivationReadiness({pool,env,crops:publicStateConfig?.crops||[]})]);
    json(res,200,{...config,readiness,readOnly:true});return true;
   }
   if(path==="/admin/mgr/activation"){
    const body=await readBody(req);
    const result=await setMgrUnifiedActivation({pool,enabled:body.enabled,actor:"admin",now:timestamp,env,crops:publicStateConfig?.crops||[]});
    json(res,200,result);return true;
   }
   if(path==="/admin/mgr/wallets/decision"){
    const body=await readBody(req),playerId=Number(body.playerId),decision=String(body.decision||"");
    if(!Number.isSafeInteger(playerId)||playerId<=0||!["approved","rejected"].includes(decision)){json(res,400,{error:"Decisión o jugador inválido"});return true;}
    const client=await pool.connect();
    try{
     await client.query("BEGIN");
     const current=await client.query("SELECT address,network,status FROM mgr_wallets WHERE player_id=$1 FOR UPDATE",[playerId]);
     const wallet=current.rows[0];
     if(!wallet){await client.query("ROLLBACK");json(res,404,{error:"No existe una wallet vinculada para ese jugador"});return true;}
     if(wallet.network!=="mainnet"||wallet.status!=="pending"){await client.query("ROLLBACK");json(res,409,{error:"Solo se pueden decidir wallets Mainnet pendientes"});return true;}
     await client.query("UPDATE mgr_wallets SET status=$1,updated=$2 WHERE player_id=$3",[decision,timestamp,playerId]);
     await client.query("INSERT INTO admin_audit(occurred_at,actor,action,player_id,detail) VALUES($1,'admin',$2,$3,$4::jsonb)",
      [timestamp,"mgr_wallet_"+decision,playerId,JSON.stringify({address:wallet.address,network:wallet.network})]);
     await client.query("COMMIT");
     json(res,200,{ok:true,playerId,status:decision,updated:timestamp});
    }catch(error){await client.query("ROLLBACK").catch(()=>{});throw error;}
    finally{client.release();}
    return true;
   }
   const mgrReadOnly=await readMgrAdminRoute({pool,path,url,env,now});
   if(mgrReadOnly){json(res,mgrReadOnly.status,mgrReadOnly.body);return true;}
   if(path==="/admin/mgr/audit-distribution"){
    try{
     const audit=await verifyMGRMainnetDistribution();
     json(res,Array.isArray(audit.results)?200:503,audit);
    }catch(error){
     json(res,502,{ok:false,readOnly:true,operation:"mainnet_distribution_balance_audit",network:"mainnet",status:"verification_internal_error",error:String(error?.message||"No se pudo auditar la distribución").slice(0,240),balancesChanged:false,ledgerChanged:false,withdrawalsChanged:false,transactionsEnabled:false});
    }
    return true;
   }
   if(path==="/admin/mgr/ston-pool-read-only"){
    try{
     const p=await getMGRExchangePool({env});
     const owner=MGR_MAINNET_DISTRIBUTION.find(item=>item.id==="liquidity")?.owner;
     let position={available:false,reason:"STON.fi no informó una posición LP verificable."};
     try{position=await getMGRPoolLiquidityPosition({poolAddress:p.poolAddress,ownerAddress:owner,lpTotalSupplyRaw:p.lpTotalSupplyRaw,reserveMGR:p.reserveMGR,reserveGRAM:p.reserveGRAM});}
     catch(error){position={available:false,reason:String(error?.message||"No se pudo consultar la posición LP").slice(0,220)};}
     const outsideShare=position.available?Math.max(0,100-position.sharePercent):null;
     json(res,200,{source:"STON.fi",pair:p.pair,updatedAt:p.updatedAt,priceMGRPerGram:p.priceMGRPerGRAM,tvlUsd:p.tvlUsd,volume24hUsd:p.volume24hUsd,lpFeePercent:p.lpFeePercent,protocolFeePercent:p.protocolFeePercent,apy1d:p.apy1d,apy7d:p.apy7d,apy30d:p.apy30d,token0:{symbol:"MGR",reserve:p.reserveMGR},token1:{symbol:"GRAM",reserve:p.reserveGRAM},position:{...position,lpBalance:position.available?position.lpBalanceRaw:null,lpTotalSupply:position.available?position.lpTotalSupplyRaw:p.lpTotalSupplyRaw},liquidity:{outsideOurWalletSharePercent:outsideShare,outsideWalletLpDetected:outsideShare==null?null:outsideShare>0.000001},periods:[],readOnly:true,transactionsEnabled:false});
    }catch(error){json(res,502,{error:String(error?.message||"No se pudo consultar STON.fi").slice(0,200),readOnly:true,transactionsEnabled:false});}
    return true;
   }
   if(path==="/admin/railway-consumo"){
    const period=String(url.searchParams.get("period")||"1h");
    const report=await getRailwayUsage(period,{force:url.searchParams.get("force")==="1"});
    json(res,200,report);return true;
   }
   if(path==="/admin/db/backups"||path==="/admin/db/backups/r2-health"){
    const catalog=listPostgresR2Backups(process.env);
    if(path==="/admin/db/backups"){
     json(res,200,{backups:catalog.backups,external:{configured:catalog.configured,bucket:catalog.bucket,catalog:catalog.catalog||{available:false,discovered:0,error:catalog.error}},source:catalog.source||"cloudflare_r2_postgresql"});return true;
    }
    json(res,200,{configured:catalog.configured,bucket:catalog.bucket,catalog:catalog.catalog||{available:false,discovered:0,error:catalog.error},latestBackup:catalog.backups?.[0]?{name:catalog.backups[0].name,createdAt:catalog.backups[0].createdAt,size:catalog.backups[0].size}:null,scheduler:{enabled:process.env.PG_R2_BACKUP_SCHEDULER!=="false"&&catalog.configured,intervalHours:Number(process.env.PG_BACKUP_INTERVAL_HOURS||6)}});return true;
   }

   const marketAdminPaths=["/admin/mercado","/admin/mercado/abuso","/admin/mercado/decisiones","/admin/mercado/jugador","/admin/mercado/riesgo","/admin/mercado/restricciones","/admin/mercado/jugador/decision","/admin/mercado/jugador/nota","/admin/mercado/riesgo/revisar","/admin/mercado/restringir","/admin/mercado/restriccion/levantar"];
   if(marketAdminPaths.includes(path)){
    if(!service||service.marketEnabled!==true){json(res,503,{error:"Administración del mercado no está habilitada"});return true;}
    if(path==="/admin/mercado"||path==="/admin/mercado/decisiones"||path==="/admin/mercado/riesgo"||path==="/admin/mercado/restricciones"){
     const snapshot=await service.adminMercado({actorId:"admin",now:timestamp});
     if(path==="/admin/mercado"){json(res,200,snapshot);return true;}
     if(path==="/admin/mercado/decisiones"){json(res,200,{decisions:snapshot.decisions||[]});return true;}
     if(path==="/admin/mercado/restricciones"){const history=await pool.query("SELECT player_id,action,expires_at,reason,occurred_at AS occurred FROM market_restriction_log ORDER BY occurred_at DESC LIMIT 200");json(res,200,{active:snapshot.restrictions||[],history:history.rows||[]});return true;}
     const totals={};
     for(const event of snapshot.risks||[]){const key=String(event.kind||"unknown");totals[key]=(totals[key]||0)+1;}
     json(res,200,{demoEnabled:false,events:snapshot.risks||[],totals,reviewOnly:true,windowDays:30});return true;
    }
    if(path==="/admin/mercado/abuso"){
     const [events,totals]=await Promise.all([
      pool.query("SELECT player_id,route,reason,occurred_at AS occurred FROM request_abuse_events ORDER BY occurred_at DESC LIMIT 100"),
      pool.query("SELECT COUNT(*)::int AS total,COUNT(DISTINCT player_id)::int AS players FROM request_abuse_events WHERE occurred_at>=$1",[timestamp-30*24*HOUR]),
     ]);
     json(res,200,{events:events.rows||[],totals:totals.rows[0]||{total:0,players:0},retentionDays:30});return true;
    }
    if(path==="/admin/mercado/jugador"){
     const id=String(url.searchParams.get("id")||"");if(!/^[1-9][0-9]{0,14}$/.test(id))fail("Id de jugador inválido");
     const [player,notes,decisions,restriction,activity]=await Promise.all([
      pool.query("SELECT id,name,banned,updated_at FROM players WHERE id=$1",[id]),
      pool.query("SELECT id,note,created_at FROM market_player_notes WHERE player_id=$1 ORDER BY created_at DESC LIMIT 50",[id]),
      pool.query("SELECT id,decision,rationale,created_at FROM market_admin_decisions WHERE player_id=$1 ORDER BY created_at DESC LIMIT 50",[id]),
      pool.query("SELECT expires_at,reason FROM market_restrictions WHERE player_id=$1 AND expires_at>$2",[id,timestamp]),
      pool.query("SELECT id,kind,item_type,item_id,item_qty,pay_type,pay_id,pay_qty,fee,created_at FROM market_ledger WHERE actor_id=$1 OR counterparty_id=$1 ORDER BY created_at DESC LIMIT 50",[id]),
     ]);
     if(!player.rowCount){json(res,404,{error:"Jugador no encontrado"});return true;}
     json(res,200,{player:player.rows[0],notes:notes.rows||[],decisions:decisions.rows||[],restriction:restriction.rows[0]||null,activity:activity.rows||[]});return true;
    }
    const body=await readBody(req);
    if(path==="/admin/mercado/jugador/nota"){
     const playerId=String(body.playerId||"");if(!/^[1-9][0-9]{0,14}$/.test(playerId))fail("Id de jugador inválido");
     const result=await service.adminNotaMercado({actorId:"admin",playerId,note:body.note,now:timestamp});json(res,201,result);return true;
    }
    if(path==="/admin/mercado/jugador/decision"){
     const playerId=String(body.playerId||"");if(!/^[1-9][0-9]{0,14}$/.test(playerId))fail("Id de jugador inválido");
     const result=await service.adminDecisionMercado({actorId:"admin",playerId,decision:body.decision,rationale:body.rationale,now:timestamp});json(res,201,result);return true;
    }
    if(path==="/admin/mercado/riesgo/revisar"){
     const result=await service.adminRevisarRiesgoMercado({actorId:"admin",id:Number(body.id),status:String(body.status||""),note:body.note,now:timestamp});json(res,200,result);return true;
    }
    if(path==="/admin/mercado/restringir"){
     const result=await service.adminRestringirMercado({actorId:"admin",playerId:String(body.playerId||""),durationHours:Number(body.durationHours),reason:body.reason,now:timestamp});json(res,200,result);return true;
    }
    if(path==="/admin/mercado/restriccion/levantar"){
     const result=await service.adminLevantarRestriccionMercado({actorId:"admin",playerId:String(body.playerId||""),now:timestamp});json(res,200,result);return true;
    }
   }
   if(path==="/admin/mgr/dashboard"){
    json(res,200,{
     accountingAvailable:false,
     schemaVersion:null,
     migration:{status:"not_migrated",integrity:"No disponible: esquema contable MGR no migrado a PostgreSQL"},
     totals:{withdrawalsPending:null,ledgerEntries:null,wallets:null},
     distributions:[],ledger:[],dailyConversions:[],dailyMaximumConversion:null,day:null,
     provenancePolicy:{eligible:"Pendiente de conectar la contabilidad PostgreSQL.",excluded:"Semillas regaladas o entregadas por administración: no convertibles."},
     source:"postgresql_accounting_not_migrated",
     readOnly:true,transactionsEnabled:false,
    });return true;
   }
   if(path==="/admin/mgr/players"||path==="/admin/mgr/withdrawals"||path==="/admin/mgr/wallets"||path==="/admin/mgr/ledger"){
    const page=pageParam(url,"page",1,100000),limit=pageParam(url,"limit",25,100);
    if(path==="/admin/mgr/wallets")json(res,200,{items:[],total:0,page,pages:1,limit,counts:{}});
    else json(res,200,{items:[],total:0,page,pages:1,limit});
    return true;
   }
   if(path==="/admin/mgr/readonly-status"){
    json(res,200,{
     network:"mainnet",tokenEnabled:false,transactionsEnabled:false,
     maxSupply:1_000_000_000,decimals:9,
     minimumConversion:null,dailyMaximumConversion:null,
     allocated:null,masterAddress:null,treasuryOwnerAddress:null,treasuryJettonWalletAddress:null,
     playersWithBalance:null,ledgerEntries:null,pendingWithdrawals:null,accountingSchema:null,
     accountingAvailable:false,accountingStatus:"not_migrated",
     source:"postgresql_accounting_not_migrated",readOnly:true,
    });return true;
   }
   if(path==="/admin/mgr/test-wallet-status"){
    json(res,200,{network:"mainnet",walletProofTestEnabled:false,transactionsEnabled:false,walletStorage:false,readOnly:true});return true;
   }
   if(path==="/admin/referidos"){
    const q=String(url.searchParams.get("q")||"").trim().slice(0,40),pattern="%"+q+"%";
    const [totals,rows]=await Promise.all([
     pool.query("SELECT COUNT(*)::int AS total,COALESCE(SUM(qualified::int),0)::int AS qualified FROM referrals"),
     pool.query("SELECT r.invitee_id,r.inviter_id,r.referred_at,r.qualified,i.name AS invitee_name,i.state->'extra' AS invitee_extra,v.name AS inviter_name FROM referrals r JOIN players i ON i.id=r.invitee_id LEFT JOIN players v ON v.id=r.inviter_id WHERE $1='' OR r.invitee_id::text ILIKE $2 OR COALESCE(i.name,'') ILIKE $2 OR r.inviter_id::text ILIKE $2 OR COALESCE(v.name,'') ILIKE $2 ORDER BY r.referred_at DESC,r.invitee_id DESC LIMIT 500",[q,pattern]),
    ]);
    const aggregate=totals.rows[0]||{},referidos=(rows.rows||[]).map(row=>{
     const extra=row.invitee_extra&&typeof row.invitee_extra==="object"?row.invitee_extra:{},progress=Number(extra.lc?.h)||0;
     return {invitado:{id:String(row.invitee_id),nombre:row.invitee_name||"(sin nombre)"},invitador:{id:String(row.inviter_id),nombre:row.inviter_name||"(cuenta no encontrada)"},fecha:Number(row.referred_at)||0,calificado:!!row.qualified,progreso:Math.min(REFERRAL_RULES.meta,progress)};
    });
    json(res,200,{total:Number(aggregate.total)||0,calificados:Number(aggregate.qualified)||0,meta:REFERRAL_RULES.meta,referidos});return true;
   }
   if(path==="/admin/jugador"){
    const id=String(url.searchParams.get("id")||"");
    if(!/^\d+$/.test(id)){json(res,400,{error:"ID de jugador inválido"});return true;}
    const found=await pool.query("SELECT id,name,banned,state,created_at,updated_at FROM players WHERE id=$1",[id]);
    const player=found.rows?.[0];if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
    const state=player.state||{},extra=state.extra||{},plots=Array.isArray(state.plots)?state.plots:[],groups=Array.isArray(state.animals)?state.animals:[];
    const [videos,payments]=await Promise.all([
     pool.query("SELECT COUNT(*)::int AS total,COUNT(*) FILTER(WHERE provider='monetag')::int AS mon,COUNT(*) FILTER(WHERE provider='monetag' AND occurred_at>$1)::int AS mon24,COUNT(*) FILTER(WHERE occurred_at>$1)::int AS h24,COUNT(*) FILTER(WHERE occurred_at>$2)::int AS d7,MAX(occurred_at) AS ultimo FROM ad_log WHERE player_id=$3",[timestamp-24*HOUR,timestamp-7*24*HOUR,id]),
     pool.query("SELECT amount AS stars,external_id AS charge_id,created_at AS created FROM payment_events WHERE player_id=$1 AND provider='telegram_stars' AND status='completed' ORDER BY created_at DESC LIMIT 20",[id]),
    ]);
    const animalDefs=publicStateConfig.animals||[],cropDefs=publicStateConfig.crops||[],fm=extra.fm||{},orderInfo=extra.pedidos||{};
    const sickPlots=plots.filter(plot=>plot&&(plot.en||plot.sick)).length;
    const sickAnimals=groups.reduce((sum,group)=>sum+(group.an||[]).filter(animal=>animal.en).length,0);
    const daysInMonth=new Date(timestamp+3*HOUR).getUTCMonth()===11?31:new Date(Date.UTC(new Date(timestamp+3*HOUR).getUTCFullYear(),new Date(timestamp+3*HOUR).getUTCMonth()+1,0)).getUTCDate();
    const video=videos.rows[0]||{};
    json(res,200,{
     id:String(player.id),name:player.name||"",suspendido:!!player.banned,
     semillas:state.seeds||Array(25).fill(0),stakes:state.stakes||Array(25).fill(0),cultivos:cropDefs.map(item=>item.name),
     harv:Number(state.harv)||0,plantadas:plots.filter(plot=>plot&&(plot.crop!==undefined||plot.c!==undefined)).length,parcelas:plots.length,
     racha:Number(extra.racha??extra.streak)||0,activo:Number(player.updated_at)||0,creado:Number(player.created_at)||0,
     animales:animalDefs.map((_,index)=>Number(groups[index]?.n)||0),animalesInfo:animalDefs.map(item=>({name:item.name,max:item.max})),
     videos:{total:Number(video.total)||0,mon:Number(video.mon)||0,mon24:Number(video.mon24)||0,h24:Number(video.h24)||0,d7:Number(video.d7)||0,ultimo:video.ultimo==null?null:Number(video.ultimo)},
     aguas:Number(extra.ag)||0,remedios:Number(extra.rm)||0,enfermos:{parcelas:sickPlots,animales:sickAnimals},
     secas:plots.filter(plot=>plot&&(plot.dry||plot.dead)).length,
     stock:Array.isArray(extra.stock)?extra.stock:[],pedidos:{hechos:Number(orderInfo.hechos)||0,total:Number(orderInfo.total)||0},
     calendario:Number(extra.calendario)||0,diasMes:daysInMonth,pagos:payments.rows||[],
     themes:{owned:Array.isArray(extra.th)?extra.th:[],active:extra.ta||"pradera",defs:publicStateConfig.themes||[]},
     decor:{owned:Array.isArray(extra.dc)?extra.dc:[],defs:publicStateConfig.decor||[]},
     granjero:{activo:Number(fm.until)>timestamp,hasta:Number(fm.until)||0},
    });return true;
   }
   if(path==="/admin/jugadores"){
    const q=String(url.searchParams.get("q")||"").trim().slice(0,100),page=pageParam(url,"page",1,100000),limit=pageParam(url,"limit",25,100),offset=(page-1)*limit;
    const pattern="%"+q.replace(/[\\%_]/g,character=>"\\"+character)+"%";
    const [count,items]=await Promise.all([
     pool.query("SELECT COUNT(*)::int AS total FROM players WHERE $1='' OR id::text ILIKE $2 OR COALESCE(name,'') ILIKE $2",[q,pattern]),
     pool.query("SELECT id,name,banned AS suspendido,updated_at AS activo FROM players WHERE $1='' OR id::text ILIKE $2 OR COALESCE(name,'') ILIKE $2 ORDER BY updated_at DESC,id DESC LIMIT $3 OFFSET $4",[q,pattern,limit,offset]),
    ]);
    const total=Number(count.rows[0]?.total)||0;
    json(res,200,{items:items.rows||[],total,page,pages:Math.max(1,Math.ceil(total/limit)),limit});return true;
   }
   if(path==="/admin/alertas"){
    const q=String(url.searchParams.get("q")||"").trim().slice(0,100),page=pageParam(url,"page",1,100000),limit=pageParam(url,"limit",25,100),offset=(page-1)*limit,pattern="%"+q+"%";
    const [count,items]=await Promise.all([
     pool.query("SELECT COUNT(*)::int AS total FROM alerts a LEFT JOIN players p ON p.id=a.player_id WHERE $1='' OR a.kind ILIKE $2 OR a.detail ILIKE $2 OR COALESCE(p.name,'') ILIKE $2 OR a.player_id::text ILIKE $2",[q,pattern]),
     pool.query("SELECT a.id,a.kind,COALESCE(p.name,'(jugador no disponible)') AS name,a.player_id,a.detail,a.occurred_at AS ts FROM alerts a LEFT JOIN players p ON p.id=a.player_id WHERE $1='' OR a.kind ILIKE $2 OR a.detail ILIKE $2 OR COALESCE(p.name,'') ILIKE $2 OR a.player_id::text ILIKE $2 ORDER BY a.occurred_at DESC,a.id DESC LIMIT $3 OFFSET $4",[q,pattern,limit,offset]),
    ]);
    const total=Number(count.rows[0]?.total)||0;
    json(res,200,{items:items.rows||[],total,page,pages:Math.max(1,Math.ceil(total/limit)),limit});return true;
   }
   if(path==="/admin/registro"){
    const logQ=String(url.searchParams.get("logQ")||"").trim().slice(0,100),logPage=pageParam(url,"logPage",1,100000),logLimit=pageParam(url,"logLimit",25,100),pagosPage=pageParam(url,"pagosPage",1,100000),pagosLimit=pageParam(url,"pagosLimit",25,100),pattern="%"+logQ+"%";
    const [logCount,logs,paymentCount,payments]=await Promise.all([
     pool.query("SELECT COUNT(*)::int AS total FROM admin_audit WHERE $1='' OR action ILIKE $2 OR actor ILIKE $2 OR detail::text ILIKE $2 OR COALESCE(player_id::text,'') ILIKE $2",[logQ,pattern]),
     pool.query("SELECT action,player_id,detail::text AS detail,occurred_at AS ts FROM admin_audit WHERE $1='' OR action ILIKE $2 OR actor ILIKE $2 OR detail::text ILIKE $2 OR COALESCE(player_id::text,'') ILIKE $2 ORDER BY occurred_at DESC,id DESC LIMIT $3 OFFSET $4",[logQ,pattern,logLimit,(logPage-1)*logLimit]),
     pool.query("SELECT COUNT(*)::int AS total FROM payment_events WHERE provider='telegram_stars' AND status='completed'"),
     pool.query("SELECT player_id,amount AS stars,external_id AS charge_id,created_at AS created FROM payment_events WHERE provider='telegram_stars' AND status='completed' ORDER BY created_at DESC,external_id DESC LIMIT $1 OFFSET $2",[pagosLimit,(pagosPage-1)*pagosLimit]),
    ]);
    const logTotal=Number(logCount.rows[0]?.total)||0,paymentTotal=Number(paymentCount.rows[0]?.total)||0;
    const pageInfo=(total,page,limit)=>({total,page,limit,pages:Math.max(1,Math.ceil(total/limit))});
    json(res,200,{log:logs.rows||[],logPage:pageInfo(logTotal,logPage,logLimit),pagos:payments.rows||[],pagosPage:pageInfo(paymentTotal,pagosPage,pagosLimit)});return true;
   }
   if(path==="/admin/stats"){
    const [counts,rows,payments,videos]=await Promise.all([
     pool.query("SELECT COUNT(*)::int AS total,COUNT(*) FILTER(WHERE updated_at>$1)::int AS activos24h,COUNT(*) FILTER(WHERE updated_at>$2)::int AS activos7d,COUNT(*) FILTER(WHERE created_at>$1)::int AS nuevos24h,COUNT(*) FILTER(WHERE banned)::int AS suspendidos FROM players",[timestamp-24*HOUR,timestamp-7*24*HOUR]),
     pool.query("SELECT state FROM players"),
     pool.query("SELECT COUNT(*) FILTER(WHERE status='completed')::int AS pagos,COALESCE(SUM(amount) FILTER(WHERE status='completed'),0)::numeric AS total,COALESCE(SUM(amount) FILTER(WHERE status='completed' AND created_at>$1),0)::numeric AS total24h,COALESCE(SUM(amount) FILTER(WHERE status='completed' AND created_at>$2),0)::numeric AS total7d FROM payment_events WHERE provider='telegram_stars' AND currency='XTR'",[timestamp-24*HOUR,timestamp-7*24*HOUR]),
     pool.query("SELECT COUNT(*)::int AS total,COUNT(*) FILTER(WHERE occurred_at>$1)::int AS h24,COUNT(*) FILTER(WHERE provider='adsgram')::int AS ads_total,COUNT(*) FILTER(WHERE provider='adsgram' AND occurred_at>$1)::int AS ads_h24,COUNT(*) FILTER(WHERE provider='monetag')::int AS mon_total,COUNT(*) FILTER(WHERE provider='monetag' AND occurred_at>$1)::int AS mon_h24 FROM ad_log",[timestamp-24*HOUR]),
    ]);
    let harvest=0,seeds=0,staked=0,animals=0;
    for(const row of rows.rows||[]){
     const state=row.state||{};
     harvest+=Number(state.harv)||0;
     for(let i=0;i<(state.seeds||[]).length;i++)seeds+=Number(state.seeds[i])||0;
     for(let i=0;i<(state.stakes||[]).length;i++)staked+=(Number(state.stakes[i])||0)*(Number(publicStateConfig.crops?.[i]?.price)||0);
     for(const group of state.animals||[])animals+=Number(group?.n)||0;
    }
    const v=videos.rows[0]||{},p=payments.rows[0]||{},j=counts.rows[0]||{};
    json(res,200,{
     now:timestamp,
     jugadores:{total:Number(j.total)||0,activos24h:Number(j.activos24h)||0,activos7d:Number(j.activos7d)||0,nuevos24h:Number(j.nuevos24h)||0,suspendidos:Number(j.suspendidos)||0},
     economia:{cosecha:Math.round(harvest),semillas:Math.round(seeds),stakeadoEnCosecha:Math.round(staked),animales:animals},
     stars:{pagos:Number(p.pagos)||0,total:Number(p.total)||0,total24h:Number(p.total24h)||0,total7d:Number(p.total7d)||0},
     videos:{total:Number(v.total)||0,h24:Number(v.h24)||0,ads:{total:Number(v.ads_total)||0,h24:Number(v.ads_h24)||0},mon:{total:Number(v.mon_total)||0,h24:Number(v.mon_h24)||0},configurado:!!(adsConfig.adsBlockId||adsConfig.monetagZone),adsgram:!!adsConfig.adsBlockId,monetag:!!adsConfig.monetagZone},
    });
    return true;
   }
   if(path==="/admin/monetizacion"){
    const aggregate=async since=>{
     const args=since===null?[]:[since];
     const where=since===null?"":" AND created_at >= $1";
     const result=await pool.query("SELECT COUNT(*)::int AS events,COUNT(*) FILTER(WHERE event_type='impression')::int AS impressions,COUNT(*) FILTER(WHERE event_type='click')::int AS clicks,COUNT(*) FILTER(WHERE reward_event_type='valued')::int AS valued,COUNT(*) FILTER(WHERE reward_event_type='non_valued')::int AS non_valued,COALESCE(SUM(estimated_price) FILTER(WHERE event_type='impression' AND reward_event_type='valued'),0)::numeric AS revenue FROM ad_events WHERE provider='monetag'"+where,args);
     const row=result.rows[0]||{},revenue=Number(row.revenue)||0,impressions=Number(row.impressions)||0;
     return {...row,nonValued:Number(row.non_valued)||0,revenue,cpm:impressions?revenue/impressions*1000:0};
    };
    const [total,last24h,players,recent]=await Promise.all([
     aggregate(null),aggregate(timestamp-24*HOUR),
     pool.query("SELECT e.player_id,COALESCE(p.name,'(jugador no disponible)') AS name,COUNT(DISTINCT split_part(e.event_key,':',1))::int AS videos,COUNT(*) FILTER(WHERE e.event_type='impression')::int AS impressions,COUNT(*) FILTER(WHERE e.event_type='click')::int AS clicks,COALESCE(SUM(e.estimated_price) FILTER(WHERE e.event_type='impression' AND e.reward_event_type='valued'),0)::numeric AS revenue FROM ad_events e LEFT JOIN players p ON p.id=e.player_id WHERE e.provider='monetag' AND e.player_id IS NOT NULL GROUP BY e.player_id,p.name ORDER BY revenue DESC,videos DESC LIMIT 50"),
     pool.query("SELECT e.player_id,COALESCE(p.name,'(sin jugador asociado)') AS name,split_part(e.event_key,':',1) AS ymid,e.event_type,e.reward_event_type,e.estimated_price,e.created_at AS received_at FROM ad_events e LEFT JOIN players p ON p.id=e.player_id WHERE e.provider='monetag' ORDER BY e.created_at DESC,e.id DESC LIMIT 50"),
    ]);
    const items=(players.rows||[]).map(row=>{const revenue=Number(row.revenue)||0,impressions=Number(row.impressions)||0;return {...row,revenue,cpm:impressions?revenue/impressions*1000:0};});
    json(res,200,{total,last24h,players:items,recent:recent.rows||[],configured:!!adsConfig.monetagSecret&&!!adsConfig.monetagZone});
    return true;
   }
   if(path==="/admin/community"){
    const [channels,sponsors]=await Promise.all([
     pool.query("SELECT id,title,url,chat_id,enabled,created_at AS created,updated_at AS updated FROM community_channels ORDER BY created_at DESC"),
     pool.query("SELECT id,title,url,enabled,created_at AS created,updated_at AS updated FROM community_sponsors ORDER BY created_at DESC"),
    ]);
    json(res,200,{channels:channels.rows||[],sponsors:sponsors.rows||[]});return true;
   }
   if(path==="/admin/eventos"){
    await pool.query("UPDATE game_events SET status='active',ends_at=starts_at+remaining_ms,updated_at=$1 WHERE status='scheduled' AND starts_at<=$1",[timestamp]);
    await pool.query("UPDATE game_events SET status='ended',updated_at=$1 WHERE status='active' AND ends_at<=$1",[timestamp]);
    const page=pageParam(url,"page",1,100000),limit=pageParam(url,"limit",50,100),offset=(page-1)*limit;
    const [items,count]=await Promise.all([
     pool.query("SELECT * FROM game_events ORDER BY id DESC LIMIT $1 OFFSET $2",[limit,offset]),
     pool.query("SELECT COUNT(*)::int AS total FROM game_events"),
    ]);
    const eventos=(items.rows||[]).map(e=>{const params=e.params||{};return {id:Number(e.id),type:e.type,title:e.title,desc:e.description,params,fx:eventFx(e.type,params),status:e.status,durH:Number(e.duration_ms)/HOUR,endsIn:e.status==="active"?Math.max(0,Number(e.ends_at)-timestamp):null,remaining:["paused","draft","scheduled"].includes(e.status)?Number(e.remaining_ms):null,startsIn:e.status==="scheduled"?Math.max(0,Number(e.starts_at)-timestamp):null,startsAt:e.status==="scheduled"?Number(e.starts_at):null,created:Number(e.created_at)};});
    const total=Number(count.rows[0]?.total)||0;
    json(res,200,{tipos:EVENT_TYPES,eventos,page,limit,offset,total,hasMore:offset+limit<total,nextPage:offset+limit<total?page+1:null});return true;
   }
   if(path==="/admin/codigos"){
    const page=pageParam(url,"page",1,100000),limit=pageParam(url,"limit",25,100),offset=(page-1)*limit;
    const [listed,lastError,lastPublished,autoSetting]=await Promise.all([
     CODE_ADMIN.listar(pool,{limit,offset}),
     pool.query("SELECT occurred_at,detail FROM admin_audit WHERE action='código error' ORDER BY id DESC LIMIT 1"),
     pool.query("SELECT occurred_at,detail FROM admin_audit WHERE action='código publicado' ORDER BY id DESC LIMIT 1"),
     pool.query("SELECT value FROM app_settings WHERE key='codes_auto_enabled'"),
    ]);
    const error=lastError.rows[0]||null,detail=error?.detail||{},code=String(detail.code||"");
    let historico=false,motivo=null;
    if(error){
     const current=code?await pool.query("SELECT status,ends_at FROM game_codes WHERE code=$1",[code]):{rows:[]},item=current.rows[0];
     historico=!item||item.status!=="active"||(Number(item.ends_at)>0&&Number(item.ends_at)<=timestamp);
     motivo=!item?"El código ya no está disponible":item.status!=="active"?"El código fue desactivado":Number(item.ends_at)>0&&Number(item.ends_at)<=timestamp?"El código venció y no se volverá a publicar":"La publicación sigue pendiente de reintento";
    }
    const cultivos=(publicStateConfig.crops||[]).map(item=>item.name);
    json(res,200,{canal:!!(process.env.BOT_TOKEN&&process.env.CODES_CHAT),auto:autoSetting.rows[0]?.value===true,autoCfg:{everyH:6,validH:6,maxUses:100,rewards:[{aguas:2},{harv:300},{qty:3,crop:0},{remedios:1},{aguas:1,harv:150},{qty:2,crop:1}]},error:error?{ts:Number(error.occurred_at),detail:detail.error||"",code,historico,motivo}:null,publicacion:lastPublished.rows[0]?{ts:Number(lastPublished.rows[0].occurred_at),detail:lastPublished.rows[0].detail}:null,cultivos,codigos:listed.items,...listed,page,pages:Math.max(1,Math.ceil(listed.total/limit))});return true;
   }
   const body=await readBody(req);
   if(path==="/admin/evento"){
    const type=String(body.type||""),definition=EVENT_TYPES[type];
    if(!definition)fail("Tipo de evento inválido");
    const title=String(body.title||"").trim(),desc=String(body.desc||"").trim(),durationH=Number(body.durationH),params=body.params??{};
    if(!title||title.length>60)fail("El título debe tener entre 1 y 60 caracteres");
    if(desc.length>200)fail("La descripción es muy larga (máximo 200)");
    if(!Number.isFinite(durationH)||durationH<0.1||durationH>720)fail("La duración debe ser entre 0,1 h y 720 h");
    if(!params||typeof params!=="object"||Array.isArray(params))fail("Parámetros inválidos");
    const normalized={};
    for(const field of definition.fields){const value=Number(params[field.k]??field.def);if(!Number.isFinite(value)||value<field.min||value>field.max||(field.int&&!Number.isInteger(value)))fail(field.label+": valor inválido (rango "+field.min+"–"+field.max+")");normalized[field.k]=value;}
    if(type==="regalo"&&normalized.crop>=((publicStateConfig.crops||[]).length||10))fail("Planta inválida");
    if(type==="regalo"&&normalized.qty<=0&&normalized.harv<=0)fail("El regalo está vacío");
    const startAt=Number(body.startAt)||0;if(startAt>timestamp+365*24*HOUR)fail("La fecha de inicio es demasiado lejana");
    const duration=Math.round(durationH*HOUR),scheduled=!body.iniciar&&startAt>timestamp,status=body.iniciar?"active":scheduled?"scheduled":"draft";
    const starts=scheduled?startAt:0,ends=body.iniciar?timestamp+duration:0;
    let id;
    await withTransaction(pool,async client=>{
     const inserted=await client.query("INSERT INTO game_events(type,title,description,params,status,duration_ms,ends_at,remaining_ms,starts_at,created_at,updated_at) VALUES($1,$2,$3,$4::jsonb,$5,$6,$7,$6,$8,$9,$9) RETURNING id",[type,title,desc,JSON.stringify(normalized),status,duration,ends,starts,timestamp]);
     id=Number(inserted.rows[0].id);await audit(client,body.iniciar?"evento iniciar":scheduled?"evento programar":"evento crear",{id,title,type},timestamp);
    });
    json(res,200,{ok:true,id});return true;
   }
   if(path==="/admin/evento/accion"){
    const id=Number(body.id),action=String(body.accion||"");
    if(!Number.isSafeInteger(id)||id<=0)fail("Evento inválido");
    await withTransaction(pool,async client=>{
     const found=await client.query("SELECT * FROM game_events WHERE id=$1 FOR UPDATE",[id]);if(!found.rowCount)fail("Evento no encontrado");
     const event=found.rows[0];let status=event.status,ends=Number(event.ends_at),remaining=Number(event.remaining_ms),starts=0;
     if(action==="iniciar"&&["draft","scheduled"].includes(status)){status="active";ends=timestamp+remaining;}
     else if(action==="pausar"&&status==="active"){status="paused";remaining=Math.max(0,ends-timestamp);ends=0;}
     else if(action==="reanudar"&&status==="paused"){status="active";ends=timestamp+remaining;}
     else if(action==="cancelar"&&["draft","scheduled","active","paused"].includes(status)){status="cancelled";ends=0;remaining=0;}
     else fail("No se puede "+action+" un evento "+status);
     await client.query("UPDATE game_events SET status=$2,ends_at=$3,remaining_ms=$4,starts_at=$5,updated_at=$6 WHERE id=$1",[id,status,ends,remaining,starts,timestamp]);
     await audit(client,"evento "+action,{id,title:event.title},timestamp);
    });
    json(res,200,{ok:true});return true;
   }
   if(path==="/admin/codigo"){
    if(body.publicar===true&&!(process.env.BOT_TOKEN&&process.env.CODES_CHAT))fail("La publicación en canal no está configurada; el código no fue creado.");
    let code;
    await withTransaction(pool,async client=>{code=await CODE_ADMIN.crear({client,actor:"admin",now:timestamp,requestId:randomUUID()}, {...body,publicar:body.publicar===true});});
    json(res,200,{ok:true,code});return true;
   }
   if(path==="/admin/codigo/accion"){
    if(body.accion==="publicar"&&!(process.env.BOT_TOKEN&&process.env.CODES_CHAT))fail("La publicación en canal no está configurada.");
    await withTransaction(pool,async client=>{await CODE_ADMIN.accion({client,actor:"admin",now:timestamp,requestId:randomUUID()},{code:body.code,accion:body.accion});});
    json(res,200,{ok:true});return true;
   }
   if(path==="/admin/codigo/auto"){
    const enabled=body.on===true;
    if(enabled&&!(process.env.BOT_TOKEN&&process.env.CODES_CHAT))fail("Configurá BOT_TOKEN y CODES_CHAT antes de activar los códigos automáticos.");
    await withTransaction(pool,async client=>{
     await client.query("INSERT INTO app_settings(key,value,updated_at) VALUES('codes_auto_enabled',$1::jsonb,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=EXCLUDED.updated_at",[JSON.stringify(enabled),timestamp]);
     await audit(client,"códigos automáticos",{enabled},timestamp);
    });
    json(res,200,{ok:true,auto:enabled});return true;
   }
   if(path==="/admin/dar"){
    const id=String(body.id||""),harv=Number(body.harv||0),qty=Number(body.qty||0),crop=Number(body.crop),aguas=Number(body.aguas||0),remedios=Number(body.remedios||0),animal=Number(body.animal),aqty=Number(body.aqty||0),nota=String(body.nota||"").slice(0,200);
    if(!/^\d+$/.test(id)||![harv,qty,aguas,remedios,aqty].every(Number.isSafeInteger)||![harv,qty,aguas,remedios,aqty].some(value=>value!==0))fail("Ingresá cantidades enteras válidas");
    const definitions=publicStateConfig.animals||[],crops=publicStateConfig.crops||[];
    if(qty!==0&&(!Number.isInteger(crop)||crop<0||crop>=crops.length))fail("Cultivo inválido");
    if(aqty!==0&&(!Number.isInteger(animal)||animal<0||animal>=definitions.length))fail("Animal inválido");
    await withTransaction(pool,async client=>{
     const found=await client.query("SELECT state FROM players WHERE id=$1 FOR UPDATE",[id]);
     if(!found.rowCount)fail("Jugador no encontrado");
     const state=found.rows[0].state||{},extra=state.extra||(state.extra={}),ledger=[];
     if(harv){const next=(Number(state.harv)||0)+harv;if(next<0)fail("El jugador no tiene suficiente cosecha");state.harv=next;ledger.push(["harvest",harv,{}]);}
     if(qty>0){addSeedLot(state,crop,qty,"excluded");ledger.push([`seed:${crop}`,qty,{source:"admin",eligible:false}]);}
     else if(qty<0){takeSeedLot(state,crop,-qty,"excluded");ledger.push([`seed:${crop}`,qty,{source:"admin"}]);}
     if(aguas){const next=(Number(extra.ag)||0)+aguas;if(next<0)fail("El jugador no tiene suficiente agua");extra.ag=next;ledger.push(["water",aguas,{}]);}
     if(remedios){const next=(Number(extra.rm)||0)+remedios;if(next<0)fail("El jugador no tiene suficientes remedios");extra.rm=next;ledger.push(["medicine",remedios,{}]);}
     if(aqty){
      const group=state.animals[animal],definition=definitions[animal];
      if(!group)fail("Grupo animal no disponible");
      if(aqty>0){
       if((Number(group.n)||0)+aqty>Number(definition.max||0))fail("Se supera el máximo de animales de esta especie");
       for(let n=0;n<aqty;n++)addAnimal(group,timestamp);
      }else{
       normalizeAnimal(group,timestamp);
       if((Number(group.n)||0)<-aqty)fail("El jugador no tiene tantos animales");
       for(let n=0;n< -aqty;n++){group.an.pop();group.n--;}
       normalizeAnimal(group,timestamp);
      }
      ledger.push([`animal:${animal}`,aqty,{}]);
     }
     await client.query("UPDATE players SET state=$2::jsonb,updated_at=$3 WHERE id=$1",[id,JSON.stringify(state),timestamp]);
     for(const [resource,delta,metadata] of ledger)await client.query("INSERT INTO game_ledger(player_id,kind,resource,delta,reference,metadata,created_at) VALUES($1,'admin_grant',$2,$3,$4,$5::jsonb,$6)",[id,resource,delta,randomUUID(),JSON.stringify({...metadata,note:nota}),timestamp]);
     await audit(client,"player_grant",{harv,qty,crop:qty?crop:null,aguas,remedios,animal:aqty?animal:null,aqty,nota,seedEligibility:qty>0?"excluded":null},timestamp,id);
    });
    json(res,200,{ok:true});return true;
   }
   if(path==="/admin/suspender"){
    const id=String(body.id||""),suspender=body.suspender;
    if(!/^\d+$/.test(id)||typeof suspender!=="boolean")fail("Datos de suspensión inválidos");
    await withTransaction(pool,async client=>{
     const changed=await client.query("UPDATE players SET banned=$2,updated_at=$3 WHERE id=$1 RETURNING id",[id,suspender,timestamp]);
     if(!changed.rowCount)fail("Jugador no encontrado");
     await audit(client,suspender?"player_suspend":"player_reactivate",{suspender},timestamp,id);
    });
    json(res,200,{ok:true,suspendido:suspender});return true;
   }
   if(path==="/admin/cosmeticos"){
    const id=String(body.id||""),type=String(body.tipo||""),item=String(body.item||""),action=String(body.accion||""),note=String(body.nota||"").slice(0,200);
    if(!/^\d+$/.test(id)||!["tema","adorno"].includes(type)||!["dar","quitar"].includes(action))fail("Datos cosméticos inválidos");
    const defs=type==="tema"?(publicStateConfig.themes||[]):(publicStateConfig.decor||[]);
    if(!defs.some(value=>value.id===item))fail("Elemento cosmético inexistente");
    await withTransaction(pool,async client=>{
     const found=await client.query("SELECT state FROM players WHERE id=$1 FOR UPDATE",[id]);if(!found.rowCount)fail("Jugador no encontrado");
     const state=found.rows[0].state||{},extra=state.extra||(state.extra={}),key=type==="tema"?"th":"dc",owned=Array.isArray(extra[key])?extra[key]:(extra[key]=[]);
     if(action==="dar"){if(!owned.includes(item))owned.push(item);}
     else{extra[key]=owned.filter(value=>value!==item);if(type==="tema"&&extra.ta===item)extra.ta="pradera";if(type==="adorno"&&Array.isArray(extra.dp))extra.dp=extra.dp.filter(value=>value.id!==item);}
     await client.query("UPDATE players SET state=$2::jsonb,updated_at=$3 WHERE id=$1",[id,JSON.stringify(state),timestamp]);
     await audit(client,"player_cosmetic",{type,item,action,note},timestamp,id);
    });
    json(res,200,{ok:true});return true;
   }
   if(path==="/admin/granjero"){
    const id=String(body.id||""),days=Number(body.dias||0),remove=body.quitar===true;
    if(!/^\d+$/.test(id)||(!remove&&(!Number.isSafeInteger(days)||days===0||Math.abs(days)>3650)))fail("Cantidad de días inválida");
    await withTransaction(pool,async client=>{
     const found=await client.query("SELECT state FROM players WHERE id=$1 FOR UPDATE",[id]);if(!found.rowCount)fail("Jugador no encontrado");
     const state=found.rows[0].state||{},extra=state.extra||(state.extra={}),fm=extra.fm||(extra.fm=createFarmerState(timestamp,publicStateConfig.crops?.length||25));
     if(remove)fm.until=timestamp;
     else fm.until=Math.max(timestamp,Number(fm.until)||timestamp)+days*24*HOUR;
     fm.lt=timestamp;
     await client.query("UPDATE players SET state=$2::jsonb,updated_at=$3 WHERE id=$1",[id,JSON.stringify(state),timestamp]);
     await audit(client,"player_farmer_days",{days,remove,until:fm.until},timestamp,id);
    });
    json(res,200,{ok:true});return true;
   }
   if(path==="/admin/community/channel"){
    const id=String(body.id||""),title=String(body.title||"").trim(),link=String(body.url||""),chatId=String(body.chatId||"");
    if(!validId(id)||!title||title.length>80||!/^https:\/\/(t\.me|telegram\.me)\/[A-Za-z0-9_+/-]+$/.test(link)||!(/^(?:@[A-Za-z0-9_]{5,}|-100\d{5,})$/.test(chatId)))fail("Datos de canal inválidos");
    await withTransaction(pool,async client=>{
     await client.query("INSERT INTO community_channels(id,title,url,chat_id,enabled,created_at,updated_at) VALUES($1,$2,$3,$4,TRUE,$5,$5) ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,url=EXCLUDED.url,chat_id=EXCLUDED.chat_id,updated_at=EXCLUDED.updated_at",[id,title,link,chatId,timestamp]);
     await audit(client,"community_channel_upsert",{id,title},timestamp);
    });
    json(res,200,{ok:true,id});return true;
   }
   if(path==="/admin/community/sponsor"){
    const id=String(body.id||""),title=String(body.title||"").trim(),link=String(body.url||"");
    if(!validId(id)||!title||title.length>80||!validTelegramUrl(link))fail("Usá un enlace válido de Mini App de Telegram (t.me con start, startapp o ruta de Mini App)");
    await withTransaction(pool,async client=>{
     await client.query("INSERT INTO community_sponsors(id,title,url,secret_enc,enabled,created_at,updated_at) VALUES($1,$2,$3,'',TRUE,$4,$4) ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,url=EXCLUDED.url,secret_enc='',enabled=TRUE,updated_at=EXCLUDED.updated_at",[id,title,link,timestamp]);
     await audit(client,"community_sponsor_upsert",{id,title},timestamp);
    });
    json(res,200,{ok:true,id});return true;
   }
   if(path==="/admin/community/channel/delete"){
    const id=String(body.id||"");if(!validId(id))fail("ID de canal inválido");
    await withTransaction(pool,async client=>{
     const changed=await client.query("DELETE FROM community_channels WHERE id=$1 RETURNING id",[id]);
     if(!changed.rowCount)fail("Canal no encontrado");
     await audit(client,"community_channel_delete",{id},timestamp);
    });
    json(res,200,{ok:true,id});return true;
   }
   if(path==="/admin/community/toggle"){
    const kind=String(body.kind||""),id=String(body.id||""),enabled=body.enabled===true?true:body.enabled===false?false:null;
    if(!["channel","sponsor"].includes(kind)||!validId(id)||enabled===null)fail("Datos inválidos");
    const table=kind==="channel"?"community_channels":"community_sponsors";
    await withTransaction(pool,async client=>{
     const changed=await client.query("UPDATE "+table+" SET enabled=$2,updated_at=$3 WHERE id=$1 RETURNING id",[id,enabled,timestamp]);
     if(!changed.rowCount)fail("Elemento no encontrado");
     await audit(client,"community_"+kind+"_toggle",{id,enabled},timestamp);
    });
    json(res,200,{ok:true,enabled});return true;
   }
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error en administración PostgreSQL:",error);
   json(res,status,{error:status>=500?"No se pudo completar la operación administrativa":String(error?.message||"Error").slice(0,200)});
   return true;
  }
 };
}
