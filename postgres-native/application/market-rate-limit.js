import {withTransaction} from "../db.js";

export const MARKET_RATE_LIMITS=Object.freeze({
 all:Object.freeze({max:60,windowMs:60_000}),
 "mercado/estado":Object.freeze({max:30,windowMs:60_000}),
 "mercado/publicar":Object.freeze({max:5,windowMs:10*60_000}),
 "mercado/comprar":Object.freeze({max:20,windowMs:60_000}),
 "mercado/cancelar":Object.freeze({max:10,windowMs:60_000}),
 "mercado/calificar":Object.freeze({max:10,windowMs:60_000}),
});

export async function checkMarketRateLimit(pool,playerId,route,now=Date.now()){
 const specific=MARKET_RATE_LIMITS[route];
 const buckets=[["all",MARKET_RATE_LIMITS.all],...(specific?[[route,specific]]:[])];
 const result=await withTransaction(pool,async client=>{
  await client.query("SELECT id FROM players WHERE id=$1 FOR UPDATE",[String(playerId)]);
  const states=[];
  for(const [bucket,rule] of buckets){
   const row=await client.query("SELECT window_start,request_count FROM request_rate_limits WHERE player_id=$1 AND bucket=$2 FOR UPDATE",[String(playerId),bucket]);
   const prior=row.rows[0],active=prior&&now>=Number(prior.window_start)&&now-Number(prior.window_start)<rule.windowMs;
   states.push({bucket,rule,start:active?Number(prior.window_start):now,count:active?Number(prior.request_count):0});
  }
  const blocked=states.filter(x=>x.count>=x.rule.max);
  if(blocked.length){
   const retryAfter=Math.max(...blocked.map(x=>Math.max(1,Math.ceil((x.start+x.rule.windowMs-now)/1000))));
   await client.query("INSERT INTO request_abuse_events(player_id,route,reason,occurred_at) VALUES($1,$2,$3,$4)",[String(playerId),String(route).slice(0,80),blocked.map(x=>x.bucket).join(","),now]);
   await client.query("DELETE FROM request_abuse_events WHERE occurred_at<$1",[now-30*24*60*60_000]);
   return {allowed:false,retryAfter};
  }
  for(const item of states)await client.query("INSERT INTO request_rate_limits(player_id,bucket,window_start,request_count) VALUES($1,$2,$3,$4) ON CONFLICT(player_id,bucket) DO UPDATE SET window_start=EXCLUDED.window_start,request_count=EXCLUDED.request_count",[String(playerId),item.bucket,item.start,item.count+1]);
  return {allowed:true};
 });
 if(!result.allowed)throw Object.assign(new Error("Demasiadas solicitudes. Esperá antes de volver a intentar."),{status:429,retryAfter:result.retryAfter});
 return result;
}
