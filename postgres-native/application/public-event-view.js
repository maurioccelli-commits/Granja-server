import {eventView} from "../domains/weather.js";

/** Read-only public event projection. It never synchronizes event status or claims gifts. */
export async function buildPublicEventView(client,player,now){
 if(!client||typeof client.query!=="function")throw new TypeError("Se requiere cliente PostgreSQL");
 const result=await client.query(
  "SELECT id,type,title,description AS descr,params,status,duration_ms AS dur,ends_at,remaining_ms AS rem,starts_at AS starts,created_at AS created FROM game_events WHERE status IN ('active','paused') OR (status='scheduled' AND starts_at <= $1) ORDER BY id DESC LIMIT 5",
  [now]
 );
 const claimed=new Set((player.extra?.eg||[]).map(String));
 return result.rows.map(row=>{
  const projectedStatus=row.status==="scheduled"?"active":row.status;
  const projectedEnds=row.status==="scheduled"?Number(row.starts)+Number(row.rem):Number(row.ends_at);
  const params=typeof row.params==="string"?JSON.parse(row.params||"{}"):(row.params||{});
  const view=eventView({
   id:String(row.id),type:row.type,title:row.title,descr:row.descr,params,
   status:projectedStatus,dur:Number(row.dur),ends:projectedEnds,
   rem:Number(row.rem),starts:Number(row.starts),created:Number(row.created)
  },now);
  const gift=row.type==="regalo"&&projectedStatus==="active"
   ?{crop:Number(params.crop)||0,qty:Number(params.qty)||0,harv:Number(params.harv)||0,claimed:claimed.has(String(row.id))}
   :null;
  return {id:view.id,type:view.type,title:view.title,desc:view.desc,fx:view.fx,status:view.status,endsIn:view.endsIn,remaining:view.remaining,gift};
 });
}
