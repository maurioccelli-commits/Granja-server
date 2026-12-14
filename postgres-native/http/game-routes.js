import {randomUUID} from "node:crypto";
import {extractTelegramInitData,validateTelegramInitData} from "../auth/telegram.js";

const ROUTES=new Map([
 ["/api/estado","estado"],["/api/sembrar","sembrar"],["/api/cosechar","cosechar"],["/api/tirar","tirar"],
 ["/api/parcela","parcela"],["/api/regar","regar"],
 ["/api/comprar-semilla","comprarSemilla"],["/api/agua/comprar","agua/comprar"],["/api/avisos","avisos"],
 ["/api/granjero/prueba","granjero/prueba"],["/api/granjero/config","granjero/config"],["/api/granjero/semillas","granjero/semillas"],
 ["/api/adorno/colocar","adorno/colocar"],["/api/adorno/retirar","adorno/retirar"],["/api/tema/comprar","tema/comprar"],["/api/tema/usar","tema/usar"],
 ["/api/stake","stake"],["/api/unstake","unstake"],["/api/cobrar","cobrar"],
 ["/api/codigo/canjear","canjear"],
 ["/api/anuncio/inicio","anuncio/inicio"],["/api/anuncio/reclamar","anuncio/reclamar"],
 ["/api/mision/cobrar","mision/cobrar"],["/api/evento/reclamar","evento/reclamar"],["/api/mision/bonus","mision/bonus"],
 ["/api/mision/periodica","mision/periodica"],["/api/racha/cobrar","racha/cobrar"],
 ["/api/racha/hito","racha/hito"],["/api/tutorial/fin","tutorial/fin"],
 ["/api/logro/reclamar","logro/reclamar"],["/api/ranking/premio","ranking/premio"],
 ["/api/ranking/premio-mes","ranking/premio-mes"],["/api/pedido/entregar","pedido/entregar"],
 ["/api/coop/lista","coop/lista"],["/api/coop/crear","coop/crear"],["/api/coop/unirse","coop/unirse"],["/api/coop/salir","coop/salir"],["/api/coop/reclamar","coop/reclamar"],
 ["/api/coop/visita","coop/visita"],["/api/coop/ayuda","coop/ayuda"],
 ["/api/referido/vincular","referido/vincular"],["/api/referido/cobrar-cosecha","referido/cobrar-cosecha"],
 ["/api/referido/cobrar","referido/cobrar"],
 ["/api/animal/comprar","comprarAnimal"],["/api/animal/nivel","nivelAnimal"],
 ["/api/animal/nombre","nombreAnimal"],["/api/animal/alimentar","alimentar"],
 ["/api/animal/regar","regarAnimal"],["/api/animal/recoger","recoger"],
 ["/api/animal/vender","vender"],["/api/curar","curar"],["/api/remedio/comprar","comprarRemedio"],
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
 if(!value||typeof value!=="object"||Array.isArray(value))throw Object.assign(new Error("El cuerpo debe ser un objeto JSON"),{status:400});
 return value;
}
const isUuid=value=>typeof value==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

export function createGameActionHttpHandler({pool,service,botToken,now=()=>Date.now(),readBody=readJson}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 if(!service||typeof service.mutate!=="function"||typeof service.readState!=="function")throw new TypeError("Se requiere servicio de juego con mutate y readState");
 if(typeof botToken!=="string"||!botToken)throw new TypeError("Se requiere BOT_TOKEN");
 return async function handleGameAction(req,res,url=new URL(req.url||"/","http://localhost")){
  const route=ROUTES.get(url.pathname);if(!route)return false;
  const isStateRead=route==="estado";
  if((isStateRead&&req.method!=="GET")||(!isStateRead&&req.method!=="POST")){
   json(res,405,{error:"Método no permitido"});return true;
  }
  try{
   const requestNow=now();
   const user=validateTelegramInitData(extractTelegramInitData(req.headers),botToken,{now:requestNow});
   if(!user){json(res,401,{error:"No autorizado"});return true;}
   const found=await pool.query("SELECT id,banned FROM players WHERE telegram_user_id=$1",[user.id]);
   const player=found.rows?.[0];
   if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
   if(player.banned){json(res,403,{error:"Cuenta suspendida"});return true;}
   if(!service.legacyLifecycleReady){json(res,503,{error:"El ciclo completo del juego todavía no está habilitado"});return true;}
   if(!isStateRead&&String(req.headers?.["content-type"]||"").split(";")[0].trim().toLowerCase()!=="application/json"){
    json(res,415,{error:"Se requiere Content-Type application/json"});return true;
   }
   const payload=isStateRead?{}:await readBody(req),header=req.headers?.["x-request-id"];
   const requestId=isUuid(header)?header:randomUUID();
   const displayName=[user.first_name,user.last_name].filter(v=>typeof v==="string"&&v.trim()).join(" ").trim()||String(user.username||"").trim();
   const result=await service.mutate({playerId:String(player.id),requestId,route,payload,now:requestNow,displayName,trustedStartParam:user.startParam||""});
   if(route==="coop/visita"||route==="coop/lista"){json(res,200,result?.result??null);return true;}
   const refreshed=await service.readState(String(player.id),{now:requestNow});
   if(!isStateRead&&result?.result!==undefined)refreshed.actionResult=result.result;
   if(route==="coop/reclamar"&&result?.result?.premio!==undefined)refreshed.premio=result.result.premio;
   json(res,200,refreshed);return true;
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error en ruta de juego:",error);
   json(res,status,{error:status>=500?"No se pudo procesar la acción":String(error?.message||"Error").slice(0,200)});
   return true;
  }
 };
}
export const GAME_ACTION_HTTP_ROUTES=Object.freeze([...ROUTES.keys()]);
