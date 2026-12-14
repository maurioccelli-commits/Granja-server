import {randomUUID} from "node:crypto";
import {extractTelegramInitData,validateTelegramInitData} from "../auth/telegram.js";
import {getMGRExchangePool,simulateMGRExchangeQuote} from "../../mgr-exchange.js";

const json=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data));};
const DISABLED={ok:false,readOnly:true,transactionsEnabled:false,error:"Las operaciones MGR/TON están bloqueadas mientras se completa la integración PostgreSQL y la validación de Mainnet."};
const routes=new Set(["/api/ton/status","/api/ton/proof-payload","/api/ton/wallet","/api/ton/convertir","/api/ton/intercambiar","/api/ton/retirar","/api/exchange/mgr/pool","/api/exchange/mgr/quote","/api/exchange/mgr/proof-payload","/api/exchange/mgr/trial-status","/api/exchange/mgr/verify-wallet","/api/exchange/mgr/transaction"]);
async function readJson(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});chunks.push(chunk);}
 if(!size)return {};
 try{const value=JSON.parse(Buffer.concat(chunks).toString("utf8"));if(!value||typeof value!=="object"||Array.isArray(value))throw new Error();return value;}
 catch{throw Object.assign(new Error("JSON inválido"),{status:400});}
}
export function createMgrReadOnlyHttpHandler({pool,service,botToken,env=process.env,fetchImpl=globalThis.fetch,now=()=>Date.now()}={}){
 if(!pool||typeof pool.query!=="function"||typeof service?.mutate!=="function")throw new TypeError("Se requiere pool y servicio PostgreSQL");
 return async function handleMgrReadOnly(req,res,url=new URL(req.url||"/","http://localhost")){
  if(!routes.has(url.pathname))return false;
  if(req.method!=="POST"){json(res,405,{error:"Método no permitido"});return true;}
  try{
   const timestamp=now(),user=validateTelegramInitData(extractTelegramInitData(req.headers),botToken,{now:timestamp});
   if(!user){json(res,401,{error:"No autorizado"});return true;}
   const found=await pool.query("SELECT id,banned FROM players WHERE telegram_user_id=$1",[user.id]);
   const player=found.rows?.[0];if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
   if(player.banned){json(res,403,{error:"Cuenta suspendida"});return true;}
   if(!service.legacyLifecycleReady){json(res,503,{error:"El ciclo completo del juego todavía no está habilitado"});return true;}
   const body=await readJson(req);
   const playerId=String(player.id);
   await service.mutate({playerId,requestId:randomUUID(),route:"estado",payload:{},now:timestamp,displayName:[user.first_name,user.last_name].filter(Boolean).join(" "),trustedStartParam:user.startParam||""});
   if(url.pathname==="/api/ton/status"){
    const result=await pool.query("SELECT state FROM players WHERE id=$1",[playerId]);
    const state=result.rows[0]?.state||{};
    json(res,200,{
     activo:false,seeds:(state.seeds||Array(25).fill(0)).map(value=>Math.floor(Number(value)||0)),
     mgrBalance:null,wallet:null,withdrawals:[],history:[],
     conversion:{valuePerToken:Number(env.MGR_VALUE_PER_TOKEN||120000),minMgr:Number(env.MGR_MIN_CONVERT||0.001),maxSupply:1_000_000_000,allocated:null,network:"mainnet",accountingAvailable:false},
     readOnly:true,transactionsEnabled:false,
    });
    return true;
   }
   if(url.pathname==="/api/exchange/mgr/pool"){
    try{
     const result=await getMGRExchangePool({env,fetchImpl});
     json(res,200,{...result,transactionsEnabled:false,trialEnabled:false,trialAuthorized:false,readOnly:true});
    }catch(error){json(res,502,{ok:false,readOnly:true,transactionsEnabled:false,error:String(error?.message||"No se pudo consultar STON.fi").slice(0,200)});}
    return true;
   }
   if(url.pathname==="/api/exchange/mgr/quote"){
    try{
     const result=await simulateMGRExchangeQuote({direction:body.direction,amount:body.amount,fetchImpl});
     json(res,200,{...result,readOnly:true,transactionsEnabled:false});
    }catch(error){json(res,422,{ok:false,readOnly:true,transactionsEnabled:false,error:String(error?.message||"No se pudo cotizar").slice(0,200)});}
    return true;
   }
   if(url.pathname==="/api/exchange/mgr/trial-status"){
    json(res,200,{ok:true,trialEnabled:false,authorized:false,trialState:{status:"disabled",reason:"La prueba MGR no está habilitada."}});
    return true;
   }
   json(res,423,DISABLED);return true;
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error en endpoint MGR de solo lectura:",error);
   json(res,status,{error:status>=500?"No se pudo consultar el estado MGR":String(error?.message||"Error").slice(0,180),readOnly:true,transactionsEnabled:false});
   return true;
  }
 };
}
