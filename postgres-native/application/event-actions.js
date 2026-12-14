import {addSeedLot} from "../domains/seeds.js";

const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const finite=value=>Number.isFinite(Number(value))?Number(value):0;
export function createEventActionHandlers({recordLedger=async()=>{},cropCount=25}={}){
 return Object.freeze({
  "evento/reclamar":async(ctx,state,{id}={})=>{
   const eventId=Number(id);
   if(!Number.isSafeInteger(eventId)||eventId<=0)fail("Evento inválido");
   const result=await ctx.client.query(
    "SELECT id,params FROM game_events WHERE id=$1 AND type='regalo' AND status='active' AND starts_at<=$2 AND (ends_at=0 OR ends_at>$2) FOR SHARE",
    [eventId,ctx.now],
   );
   const event=result.rows?.[0];if(!event)fail("Ese regalo ya no está disponible");
   state.extra??={};const claimed=state.extra.eg||(state.extra.eg=[]);
   if(claimed.includes(eventId))fail("Ya reclamaste este regalo");
   const params=event.params||{},crop=Number(params.crop),qty=finite(params.qty),harvest=finite(params.harv);
   if(qty>0){
    if(!Number.isInteger(crop)||crop<0||crop>=cropCount||!Number.isInteger(qty)||qty>1e6)fail("El regalo contiene semillas inválidas");
    addSeedLot(state,crop,qty,"eligible");
   }
   if(harvest>0)state.harv=finite(state.harv)+harvest;
   claimed.push(eventId);if(claimed.length>40)claimed.shift();
   const entries=[];
   if(qty>0)entries.push({resource:`seed:${crop}`,delta:qty,metadata:{source:"event",eventId,eligible:true}});
   if(harvest>0)entries.push({resource:"harvest",delta:harvest,metadata:{source:"event",eventId}});
   if(entries.length)await recordLedger(ctx,entries);
   return {ok:true,eventId,harvest,seedQty:qty,crop:qty>0?crop:null};
  },
 });
}
