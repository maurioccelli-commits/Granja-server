import { randomUUID } from "node:crypto";
import { extractTelegramInitData,validateTelegramInitData } from "../auth/telegram.js";

const ACTIONS=new Map([
 ["/api/animal/alimentar","alimentar"],
 ["/api/animal/regar","regarAnimal"],
 ["/api/animal/alimentar-individual","alimentarAnimal"],
 ["/api/animal/regar-individual","regarAnimalIndividual"],
 ["/api/animal/alimentar-todos","alimentarTodos"],
 ["/api/animal/regar-todos","regarTodos"],
 ["/api/animal/comprar","comprarAnimal"],
 ["/api/animal/nivel","nivelAnimal"],
 ["/api/animal/nombre","nombreAnimal"],
 ["/api/animal/recoger","recoger"],
 ["/api/animal/vender","vender"],
 ["/api/curar","curar"],
 ["/api/remedio/comprar","comprarRemedio"],
]);
const MAX_BODY=16*1024;
const json=(res,status,data)=>{
 res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});
 res.end(JSON.stringify(data));
};
async function readJson(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>MAX_BODY)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>MAX_BODY)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
  chunks.push(chunk);
 }
 if(!size)return {};
 let body;
 try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}
 catch{throw Object.assign(new Error("JSON inválido"),{status:400});}
 if(!body||typeof body!=="object"||Array.isArray(body))throw Object.assign(new Error("El cuerpo debe ser un objeto JSON"),{status:400});
 return body;
}
const uuid=value=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function createAnimalHttpHandler({pool,service,botToken,now=()=>Date.now(),readBody=readJson}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 if(!service||typeof service.mutate!=="function"||typeof service.readState!=="function"||typeof service.animalCareDashboard!=="function")throw new TypeError("Se requiere servicio de granja con proyección de cuidado animal");
 if(typeof botToken!=="string"||!botToken)throw new TypeError("Se requiere BOT_TOKEN");
 return async function handleAnimalHttp(req,res,url=new URL(req.url||"/","http://localhost")){
  const pathname=url.pathname;
  if(pathname!=="/api/animal/cuidado"&&!ACTIONS.has(pathname))return false;
  try{
   const initData=extractTelegramInitData(req.headers);
   const user=validateTelegramInitData(initData,botToken,{now:now()});
   if(!user){json(res,401,{error:"No autorizado"});return true;}
   const found=await pool.query(
    "SELECT id,banned FROM players WHERE telegram_user_id=$1",
    [user.id],
   );
   const player=found.rows?.[0];
   if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
   if(player.banned){json(res,403,{error:"Cuenta suspendida"});return true;}
   const playerId=String(player.id);
   if(pathname==="/api/animal/cuidado"){
    if(req.method!=="GET"){json(res,405,{error:"Método no permitido"});return true;}
    const state=await service.readState(playerId,{now:now()});
    const care=service.animalCareDashboard(state,now());
    json(res,200,{ok:true,...care});
    return true;
   }
   if(req.method!=="POST"){json(res,405,{error:"Método no permitido"});return true;}
   if(String(req.headers?.["content-type"]||"").split(";")[0].trim().toLowerCase()!=="application/json"){
    json(res,415,{error:"Se requiere Content-Type application/json"});return true;
   }
   const payload=await readBody(req);
   const requestHeader=req.headers?.["x-request-id"];
   const requestId=uuid(requestHeader)?requestHeader:randomUUID();
   const displayName=[user.first_name,user.last_name].filter(value=>typeof value==="string"&&value.trim()).join(" ").trim()||String(user.username||"").trim();
   const result=await service.mutate({playerId,requestId,route:ACTIONS.get(pathname),payload,now:now(),displayName,trustedStartParam:user.startParam||""});
   // Match the Mini App contract: successful actions return the refreshed public state,
   // never the raw internal JSONB object. renderState is a read-only projection.
   const refreshed=await service.readState(playerId,{now:now()});
   if(result?.result!==undefined)refreshed.actionResult=result.result;
   json(res,200,refreshed);
   return true;
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error en rutas de cuidado animal:",error);
   json(res,status,{error:status>=500?"No se pudo procesar la acción":String(error?.message||"Error").slice(0,200)});
   return true;
  }
 }
}
