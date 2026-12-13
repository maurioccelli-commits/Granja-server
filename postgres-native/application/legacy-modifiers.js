// Preloads the event window once per player transaction so offline replay stays synchronous.
import {combineModifiers} from "../domains/weather.js";

export async function loadLegacyModifierTimeline(client,from,to,{weatherEnabled=true}={}){
 if(!client||typeof client.query!=="function")throw new TypeError("Se requiere cliente PostgreSQL para cargar modificadores");
 if(!Number.isFinite(from)||!Number.isFinite(to)||to<from)throw new TypeError("Ventana histórica de modificadores inválida");
 const result=await client.query(
  `SELECT type,params,status,duration_ms AS dur,ends_at AS ends,id
   FROM game_events
   WHERE status IN ('active','ended')
     AND ends_at >= $1
     AND ends_at-duration_ms <= $2
   ORDER BY id ASC`,
  [from,to],
 );
 const events=result.rows.map(row=>({
  id:Number(row.id),type:row.type,params:row.params||{},status:row.status,
  dur:Number(row.dur),ends:Number(row.ends),
 }));
 return at=>{
  if(!Number.isFinite(at)||at<from||at>to)throw new RangeError("Timestamp fuera de la ventana histórica de modificadores");
  return combineModifiers(events,at,{weatherEnabled,historical:true});
 };
}
