import {randomUUID} from "node:crypto";
import {extractTelegramInitData,validateTelegramInitData} from "../auth/telegram.js";
import {checkMarketRateLimit} from "../application/market-rate-limit.js";

const ROUTES=new Map([
 ["/api/mercado/estado","estado"],
 ["/api/mercado/publicar","publicar"],
 ["/api/mercado/comprar","comprar"],
 ["/api/mercado/cancelar","cancelar"],
 ["/api/mercado/calificar","calificar"],
]);
const MAX_BODY=16*1024;
const json=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data));};
async function readJson(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>MAX_BODY)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>MAX_BODY)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});chunks.push(chunk);}
 if(!size)return {};
 let value;try{value=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Object.assign(new Error("JSON inválido"),{status:400});}
 if(!value||typeof value!=="object"||Array.isArray(value))throw Object.assign(new Error("El cuerpo del mercado debe ser un objeto JSON"),{status:400});
 return value;
}
const isUuid=value=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function createMarketHttpHandler({pool,service,botToken,now=()=>Date.now(),readBody=readJson,rateLimit=checkMarketRateLimit}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 for(const key of ["mercadoPublicar","mercadoComprar","mercadoCancelar","mercadoCalificar","mercadoEstado"])
  if(typeof service?.[key]!=="function")throw new TypeError("Falta el servicio de mercado: "+key);
 if(typeof service?.mutate!=="function")throw new TypeError("Se requiere el servicio de acciones para actualizar el estado legacy");
 if(typeof botToken!=="string"||!botToken)throw new TypeError("Se requiere BOT_TOKEN");
 return async function handleMarket(req,res,url=new URL(req.url||"/","http://localhost")){
  const route=ROUTES.get(url.pathname);if(!route)return false;
  if(req.method!=="POST"){json(res,405,{error:"Método no permitido"});return true;}
  try{
   const user=validateTelegramInitData(extractTelegramInitData(req.headers),botToken,{now:now()});
   if(!user){json(res,401,{error:"No autorizado"});return true;}
   const found=await pool.query("SELECT id,banned FROM players WHERE telegram_user_id=$1",[user.id]);
   const player=found.rows?.[0];
   if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
   if(player.banned){json(res,403,{error:"Cuenta suspendida"});return true;}
   if(String(req.headers?.["content-type"]||"").split(";")[0].trim().toLowerCase()!=="application/json"){
    json(res,415,{error:"Se requiere Content-Type application/json"});return true;
   }
   const payload=await readBody(req),header=req.headers?.["x-request-id"];
   const requestId=isUuid(header)?header:randomUUID();
   const nowValue=now();
   await rateLimit(pool,String(player.id),"mercado/"+route,nowValue);
   const name=[user.first_name,user.last_name].filter(v=>typeof v==="string"&&v.trim()).join(" ").trim()||String(user.username||"").trim();
   let result;
   if(route==="estado"){
    await service.mutate({playerId:String(player.id),requestId,route:"mercado/estado",payload:{},now:nowValue,displayName:name});
    result=await service.mercadoEstado(String(player.id),nowValue);
   }
   else{
    const args={playerId:String(player.id),requestId,name,payload,now:nowValue};
    if(route==="publicar")result=await service.mercadoPublicar(args);
    else if(route==="comprar")result=await service.mercadoComprar(args);
    else if(route==="cancelar")result=await service.mercadoCancelar(args);
    else result=await service.mercadoCalificar(args);
   }
   json(res,200,result?.result??result);
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error en ruta de mercado:",error);
   json(res,status,{error:status>=500?"No se pudo procesar la operación del mercado":String(error?.message||"Error").slice(0,200)});
  }
  return true;
 };
}
export const MARKET_HTTP_ROUTES=Object.freeze([...ROUTES.keys()]);
