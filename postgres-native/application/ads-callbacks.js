import {randomUUID,timingSafeEqual} from "node:crypto";
import {withTransaction} from "../db.js";
import {isValidPlayerId} from "../player-actions.js";

const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const DAY=24*60*60*1000;
function secureEqual(provided,expected){
 if(!expected||typeof provided!=="string")return false;
 const a=Buffer.from(provided),b=Buffer.from(String(expected));
 return a.length===b.length&&timingSafeEqual(a,b);
}
function get(query,key){
 if(query&&typeof query.get==="function")return query.get(key);
 return query?.[key]??null;
}
function safeText(value,max){return String(value||"").slice(0,max)||null;}

export function createAdsProviderCallbacks({pool,mutate,config={}}={}){
 if(!pool||typeof pool.query!=="function")throw new TypeError("Se requiere pool PostgreSQL");
 if(typeof mutate!=="function")throw new TypeError("Se requiere el servicio de acciones de jugador");
 return Object.freeze({
  async adsgramCallback({secret,userId,now=Date.now()}={}){
   if(!secureEqual(secret,config.adsSecret))fail("no",401);
   const id=String(userId||"");
   if(!isValidPlayerId(id))fail("userid inválido");
   const result=await pool.query(
    "SELECT ymid FROM ad_tickets WHERE player_id=$1 AND provider='adsgram' AND status='pending' AND created_at>$2 AND expires_at>$3 ORDER BY created_at DESC LIMIT 1",
    [id,now-10*60_000,now],
   );
   if(!result.rowCount)fail("sin solicitud de video pendiente");
   return mutate({playerId:id,requestId:randomUUID(),route:"ad/reward",payload:{provider:"adsgram",ymid:result.rows[0].ymid,source:"adsgram_callback"},now});
  },
  async monetagPostback({secret,query,now=Date.now()}={}){
   if(!secureEqual(secret,config.monetagSecret))fail("no",401);
   const ymid=String(get(query,"ymid")||"");
   if(!/^(\d+)_([A-Za-z0-9._-]+)$/.test(ymid))fail("ymid inválido");
   const eventType=String(get(query,"event_type")||"").toLowerCase();
   const rewardType=String(get(query,"reward_event_type")||"").toLowerCase();
   if(!["impression","click"].includes(eventType)||!["valued","non_valued"].includes(rewardType))
    return {ok:true,ignorado:true};
   const rawPrice=get(query,"estimated_price"),parsed=rawPrice===null||rawPrice===""?null:Number(rawPrice);
   const price=Number.isFinite(parsed)&&parsed>=0?parsed:null;
   const eventKey=ymid+":"+eventType+":"+rewardType;
   const logged=await withTransaction(pool,async client=>{
    const selected=await client.query("SELECT player_id,expires_at,status FROM ad_tickets WHERE ymid=$1 FOR UPDATE",[ymid]);
    const ticket=selected.rows[0]||null;
    if(ticket&&ymid.split("_",1)[0]!==String(ticket.player_id))fail("ymid inválido");
    await client.query(
     `INSERT INTO ad_events(provider,event_key,player_id,created_at,event_type,reward_event_type,zone_id,sub_zone_id,request_var,telegram_id,estimated_price)
      VALUES('monetag',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(provider,event_key) DO NOTHING`,
     [eventKey,ticket?String(ticket.player_id):null,now,eventType,rewardType,
      safeText(get(query,"zone_id"),128),safeText(get(query,"sub_zone_id"),128),
      safeText(get(query,"request_var"),256),safeText(get(query,"telegram_id"),64),price],
    );
    if(rewardType==="non_valued"&&ticket?.status==="pending")
     await client.query("UPDATE ad_tickets SET status='non_valued' WHERE ymid=$1 AND status='pending'",[ymid]);
    if(ticket&&ticket.status==="pending"&&Number(ticket.expires_at)<now)
     await client.query("UPDATE ad_tickets SET status='expired' WHERE ymid=$1 AND status='pending'",[ymid]);
    return ticket;
   });
   if(rewardType==="non_valued")return {ok:true,registrado:true,recompensa:false};
   const ticket=logged;
   if(!ticket||Number(ticket.expires_at)<now||ticket.status==="non_valued"||ticket.status==="expired")
    return {ok:true,registrado:true,recompensa:false};
   const already=await pool.query("SELECT 1 FROM ad_rewards WHERE ymid=$1",[ymid]);
   if(already.rowCount)return {ok:true,duplicate:true};
   const mutation=await mutate({playerId:String(ticket.player_id),requestId:randomUUID(),route:"ad/reward",payload:{provider:"monetag",ymid,source:"monetag_callback"},now});
   const outcome=mutation?.result??mutation;
   if(outcome?.duplicate)return {ok:true,duplicate:true};
   if(outcome?.notRewarded||outcome?.expired)return {ok:true,registrado:true,recompensa:false};
   return {ok:true,recompensado:true};
  },
 });
}
