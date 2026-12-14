import {addSeedLot} from "../domains/seeds.js";

const fail=message=>{throw Object.assign(new Error(message),{status:400});};
export function createCommunityActionHandlers({recordLedger=async()=>{}}={}){
 return Object.freeze({
  "community/reward":async(ctx,state,{kind,itemId,day,eventId=null}={})=>{
   if(!["channel","sponsor"].includes(kind)||typeof itemId!=="string"||!/^[a-z0-9_-]{1,64}$/.test(itemId)||!Number.isSafeInteger(day))fail("Recompensa de comunidad inválida");
   if(eventId!==null&&(typeof eventId!=="string"||eventId.length>128))fail("Evento de comunidad inválido");
   const inserted=await ctx.client.query(
    "INSERT INTO community_claims(player_id,kind,item_id,day_key,event_id,created_at) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING player_id",
    [String(ctx.playerId),kind,itemId,day,eventId,ctx.now],
   );
   if(!inserted.rowCount)fail("Ya reclamaste esta recompensa hoy");
   if(kind==="channel"){
    addSeedLot(state,0,1,"excluded");
    await recordLedger(ctx,[{resource:"seed:0",delta:1,metadata:{source:"community",eligible:false,itemId}}]);
    return {ok:true,kind,reward:1,currency:"seed",crop:0,eligible:false};
   }
   state.harv=(Number(state.harv)||0)+25;
   await recordLedger(ctx,[{resource:"harvest",delta:25,metadata:{source:"community",itemId}}]);
   return {ok:true,kind,reward:25,currency:"harvest"};
  },
 });
}
