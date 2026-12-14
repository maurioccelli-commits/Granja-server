import {randomUUID} from "node:crypto";
import {extractTelegramInitData,validateTelegramInitData} from "../auth/telegram.js";

const HOUR=3_600_000,DAY=24*HOUR,ARGENTINA_OFFSET=3*HOUR,LIMIT=25;
const json=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store"});res.end(JSON.stringify(data));};
const datePattern=/^(\d{4})-(\d{2})-(\d{2})$/;

async function readJson(req){
 const declared=Number(req.headers?.["content-length"]||0);
 if(declared>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});
 const chunks=[];let size=0;
 for await(const chunk of req){size+=chunk.length;if(size>16*1024)throw Object.assign(new Error("El cuerpo supera el tamaño permitido"),{status:413});chunks.push(chunk);}
 if(!size)return {};
 let body;try{body=JSON.parse(Buffer.concat(chunks).toString("utf8"));}catch{throw Object.assign(new Error("JSON inválido"),{status:400});}
 if(!body||typeof body!=="object"||Array.isArray(body))throw Object.assign(new Error("El cuerpo debe ser un objeto JSON"),{status:400});
 return body;
}

export function createLegacyReadHttpHandler({pool,service,botToken,fetchImpl=globalThis.fetch,now=()=>Date.now()}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 if(typeof service?.mutate!=="function")throw new TypeError("Se requiere servicio de ciclo de jugador");
 if(typeof botToken!=="string"||!botToken)throw new TypeError("Se requiere BOT_TOKEN");
 return async function handleLegacyRead(req,res,url=new URL(req.url||"/","http://localhost")){
  const path=url.pathname;
  if(path!=="/api/mi-granja"&&path!=="/api/community/estado"&&path!=="/api/ranking"&&path!=="/api/community/reclamar-canal"&&path!=="/api/community/abrir-patrocinador")return false;
  if((path==="/api/mi-granja"&&req.method!=="GET")||(path==="/api/ranking"&&req.method!=="POST")||((path==="/api/community/reclamar-canal"||path==="/api/community/abrir-patrocinador")&&req.method!=="POST")){json(res,405,{error:"Método no permitido"});return true;}
  if(path==="/api/community/estado"&&!["GET","POST"].includes(req.method)){json(res,405,{error:"Método no permitido"});return true;}
  try{
   const requestNow=now(),user=validateTelegramInitData(extractTelegramInitData(req.headers),botToken,{now:requestNow});
   if(!user){json(res,401,{error:"No autorizado"});return true;}
   const found=await pool.query("SELECT id,banned FROM players WHERE telegram_user_id=$1",[user.id]);
   const player=found.rows?.[0];
   if(!player){json(res,404,{error:"Jugador no encontrado"});return true;}
   if(player.banned){json(res,403,{error:"Cuenta suspendida"});return true;}
   const playerId=String(player.id);
   const displayName=[user.first_name,user.last_name].filter(v=>typeof v==="string"&&v.trim()).join(" ").trim()||String(user.username||"").trim();
   if(path==="/api/community/reclamar-canal"||path==="/api/community/abrir-patrocinador"){
    const body=await readJson(req);
    const itemId=String(path.endsWith("reclamar-canal")?body.channelId||"":body.sponsorId||"");
    if(!/^[a-z0-9_-]{1,64}$/.test(itemId)){json(res,400,{error:path.endsWith("reclamar-canal")?"Canal inválido":"Patrocinador inválido"});return true;}
    const kind=path.endsWith("reclamar-canal")?"channel":"sponsor";
    const item=kind==="channel"
     ?await pool.query("SELECT chat_id FROM community_channels WHERE id=$1 AND enabled=TRUE",[itemId])
     :await pool.query("SELECT url FROM community_sponsors WHERE id=$1 AND enabled=TRUE",[itemId]);
    if(!item.rowCount){json(res,400,{error:kind==="channel"?"Canal no disponible":"Patrocinador no disponible"});return true;}
    if(kind==="channel"){
     let membership;
     try{
      if(typeof fetchImpl!=="function")throw new Error("fetch no disponible");
      const response=await fetchImpl("https://api.telegram.org/bot"+botToken+"/getChatMember",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:item.rows[0].chat_id,user_id:user.id})});
      const payload=await response.json();
      if(!response.ok||payload?.ok!==true||!payload.result)throw new Error("Telegram no pudo verificar la suscripción");
      membership=payload.result;
     }catch{json(res,502,{error:"No se pudo verificar la suscripción. Intentá nuevamente."});return true;}
     if(!["creator","administrator","member"].includes(membership.status)&&!(membership.status==="restricted"&&membership.is_member)){json(res,400,{error:"Todavía no figurás como suscripto al canal"});return true;}
     await service.mutate({playerId,requestId:randomUUID(),route:"community/reward",payload:{kind,itemId,day:Math.floor((requestNow+ARGENTINA_OFFSET)/DAY)},now:requestNow,displayName,trustedStartParam:user.startParam||""});
     json(res,200,await service.readState(playerId,{now:requestNow}));
     return true;
    }
    let duplicate=false;
    try{
     await service.mutate({playerId,requestId:randomUUID(),route:"community/reward",payload:{kind,itemId,day:Math.floor((requestNow+ARGENTINA_OFFSET)/DAY)},now:requestNow,displayName,trustedStartParam:user.startParam||""});
    }catch(error){if(/Ya reclamaste esta recompensa hoy/.test(String(error?.message||"")))duplicate=true;else throw error;}
    json(res,200,{ok:true,duplicate,reward:duplicate?0:25,currency:"harvest",url:item.rows[0].url});
    return true;
   }
   await service.mutate({playerId,requestId:randomUUID(),route:"estado",payload:{},now:requestNow,displayName,trustedStartParam:user.startParam||""});
   if(path==="/api/ranking"){
    if(typeof service.rankingView!=="function"){json(res,503,{error:"El ranking PostgreSQL todavía no está disponible"});return true;}
    json(res,200,await service.rankingView(playerId,requestNow));
    return true;
   }
   if(path==="/api/mi-granja"){
    const rawDate=url.searchParams.get("date"),beforeRaw=url.searchParams.get("before");
    let from=requestNow-DAY,to=requestNow,selectedDate=null;
    if(rawDate!==null){
     const match=datePattern.exec(rawDate);
     if(!match){json(res,400,{error:"Fecha inválida. Usá AAAA-MM-DD."});return true;}
     const y=Number(match[1]),month=Number(match[2]),day=Number(match[3]),check=new Date(Date.UTC(y,month-1,day));
     if(check.getUTCFullYear()!==y||check.getUTCMonth()!==month-1||check.getUTCDate()!==day){json(res,400,{error:"La fecha indicada no existe."});return true;}
     from=Date.UTC(y,month-1,day)+ARGENTINA_OFFSET;to=from+DAY;selectedDate=rawDate;
    }
    let before=null;
    if(beforeRaw!==null){before=Number(beforeRaw);if(!Number.isSafeInteger(before)||before<=0){json(res,400,{error:"Cursor inválido."});return true;}}
    const result=before===null
     ? await pool.query("SELECT id,event_type,description,created_at AS created FROM farm_activity WHERE player_id=$1 AND created_at >= $2 AND created_at < $3 ORDER BY id DESC LIMIT $4",[playerId,from,to,LIMIT+1])
     : await pool.query("SELECT id,event_type,description,created_at AS created FROM farm_activity WHERE player_id=$1 AND created_at >= $2 AND created_at < $3 AND id < $4 ORDER BY id DESC LIMIT $5",[playerId,from,to,String(before),LIMIT+1]);
    const rows=result.rows||[],hasMore=rows.length>LIMIT,items=rows.slice(0,LIMIT);
    json(res,200,{items,nextCursor:hasMore&&items.length?String(items[items.length-1].id):null,selectedDate,range:{from,to},limit:LIMIT});
    return true;
   }
   const day=Math.floor((requestNow+ARGENTINA_OFFSET)/DAY);
   const [channels,sponsors,claims]=await Promise.all([
    pool.query("SELECT id,title,url FROM community_channels WHERE enabled=TRUE ORDER BY created_at,id"),
    pool.query("SELECT id,title FROM community_sponsors WHERE enabled=TRUE ORDER BY created_at,id"),
    pool.query("SELECT kind,item_id FROM community_claims WHERE player_id=$1 AND day_key=$2",[playerId,day]),
   ]);
   const claimed=new Set((claims.rows||[]).map(row=>row.kind+":"+row.item_id));
   json(res,200,{
    channels:(channels.rows||[]).map(row=>({...row,claimed:claimed.has("channel:"+row.id),reward:"1 semilla de zanahoria"})),
    sponsors:(sponsors.rows||[]).map(row=>({...row,claimed:claimed.has("sponsor:"+row.id),reward:"25 cosechas"})),
    day,
   });
   return true;
  }catch(error){
   const status=Number.isInteger(error?.status)&&error.status>=400&&error.status<=599?error.status:500;
   if(status>=500)console.error("Error en lecturas legacy:",error);
   json(res,status,{error:status>=500?"No se pudo cargar la información":String(error?.message||"Error").slice(0,200)});
   return true;
  }
 };
}
