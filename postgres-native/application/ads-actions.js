import {randomBytes} from "node:crypto";
import {addSeedLot} from "../domains/seeds.js";
import {HOUR} from "../domains/crops.js";
import {AD_REWARD_TYPES,chooseAdCrop,nextAdProvider,adUsage} from "../domains/ads.js";

const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const num=value=>Number.isFinite(Number(value))?Number(value):0;
const DEFAULTS={adHourlyLimit:30,adDailyLimit:120,monetagHourlyLimit:30,monetagDailyLimit:120,adCooldownSec:30,adMinWatchSec:10,adAccelMin:30,adRemedy:1,adTicketTtlMs:48*HOUR};

function providerLimits(provider,config){
 return provider==="monetag"
  ?{hourlyLimit:num(config.monetagHourlyLimit)||DEFAULTS.monetagHourlyLimit,dailyLimit:num(config.monetagDailyLimit)||DEFAULTS.monetagDailyLimit}
  :{hourlyLimit:num(config.adHourlyLimit)||DEFAULTS.adHourlyLimit,dailyLimit:num(config.adDailyLimit)||DEFAULTS.adDailyLimit};
}
async function checkAdAllowed(client,playerId,provider,now,config){
 const {hourlyLimit,dailyLimit}=providerLimits(provider,config);
 const result=await client.query(
  `SELECT
    (SELECT COUNT(*)::int FROM ad_log WHERE player_id=$1 AND provider=$2 AND occurred_at>$3) AS day_count,
    (SELECT COUNT(*)::int FROM ad_log WHERE player_id=$1 AND provider=$2 AND occurred_at>$4) AS hour_count,
    (SELECT MAX(occurred_at) FROM ad_log WHERE player_id=$1 AND occurred_at>$3) AS last_any`,
  [String(playerId),provider,now-24*HOUR,now-HOUR],
 );
 const usage=adUsage({day:result.rows[0].day_count,hour:result.rows[0].hour_count,last:result.rows[0].last_any},{
  hourlyLimit,dailyLimit,cooldownSeconds:num(config.adCooldownSec)||DEFAULTS.adCooldownSec,now,
 });
 if(usage.leftDay<=0)fail("Llegaste al límite de videos de hoy");
 if(usage.leftHour<=0)fail("Llegaste al límite de videos por hora, probá más tarde");
 if(usage.cooldown>0)fail("Esperá "+usage.cooldown+" s para ver otro video");
 return {usage,hourlyLimit,dailyLimit};
}
function isGrowing(plot){return !!plot&&num(plot.rem)>0&&!plot.dead;}
function applyReward(state,ticket,provider,now,{rng,config,modifiers}){
 state.extra??={};
 const reward={provider,type:ticket.reward_type};
 const ledger=[];
 if(ticket.reward_type==="semillas"){
  const crop=chooseAdCrop(rng());
  addSeedLot(state,crop,1,"eligible");
  reward.crop=crop;reward.qty=1;ledger.push({resource:"seed:"+crop,delta:1,metadata:{provider,ymid:ticket.ymid,provenance:"eligible"}});
 }else if(ticket.reward_type==="remedio"){
  const quantity=Math.round(num(config.adRemedy||DEFAULTS.adRemedy)*num(modifiers()?.vid||1));
  state.extra.rm=num(state.extra.rm)+quantity;reward.qty=quantity;
  if(quantity>0)ledger.push({resource:"remedy",delta:quantity,metadata:{provider,ymid:ticket.ymid}});
 }else if(ticket.reward_type==="agua"){
  state.extra.ag=num(state.extra.ag)+1;reward.qty=1;
  ledger.push({resource:"water",delta:1,metadata:{provider,ymid:ticket.ymid}});
 }else if(ticket.reward_type==="acelerar"){
  const plot=Number.isInteger(ticket.plot_index)?state.plots?.[ticket.plot_index]:null;
  if(!isGrowing(plot))fail("Esa parcela ya no tiene un cultivo creciendo");
  const acceleration=Math.max(0,num(config.adAccelMin)||DEFAULTS.adAccelMin)*60_000;
  plot.rem=Math.max(0,num(plot.rem)-acceleration);
  if(plot.sk&&plot.rem<=plot.sk)delete plot.sk;
  reward.plot=ticket.plot_index;reward.minutes=Math.round(acceleration/60_000);
 }else fail("Tipo de video inválido");
 state.extra.vp=provider;
 state.extra.adProviderLast=provider;
 return {reward,ledger};
}

export function createAdsActionHandlers({config={},modifiers=()=>({}),rng=Math.random,track=async()=>{},recordLedger=async()=>{}}={}){
 const cfg={...DEFAULTS,...config};
 const applyTicket=async(ctx,state,ticket,provider,source="client")=>{
  if(ticket.status==="non_valued")return {ok:true,notRewarded:true,ymid:ticket.ymid};
  if(ticket.status==="rewarded")return {ok:true,duplicate:true,ymid:ticket.ymid};
  if(ticket.status!=="pending")return {ok:true,expired:true,ymid:ticket.ymid};
  if(Number(ticket.expires_at)<=ctx.now){
   await ctx.client.query("UPDATE ad_tickets SET status='expired' WHERE ymid=$1 AND status='pending'",[ticket.ymid]);
   return {ok:true,expired:true,ymid:ticket.ymid};
  }
  const {dailyLimit}=await checkAdAllowed(ctx.client,ctx.playerId,provider,ctx.now,cfg);
  const claimed=await ctx.client.query(
   "INSERT INTO ad_rewards(ymid,player_id,provider,rewarded_at) VALUES($1,$2,$3,$4) ON CONFLICT(ymid) DO NOTHING RETURNING ymid",
   [ticket.ymid,String(ctx.playerId),provider,ctx.now],
  );
  if(!claimed.rowCount)return {ok:true,duplicate:true,ymid:ticket.ymid};
  const {reward,ledger}=applyReward(state,ticket,provider,ctx.now,{rng,config:cfg,modifiers:()=>modifiers(ctx,state)});
  await ctx.client.query("UPDATE ad_tickets SET status='rewarded',rewarded_at=$2 WHERE ymid=$1",[ticket.ymid,ctx.now]);
  // Invalida el ticket alternativo de esta misma solicitud para evitar callbacks tardíos.
  await ctx.client.query("UPDATE ad_tickets SET status='expired' WHERE player_id=$1 AND status='pending' AND ymid<>$2 AND created_at BETWEEN $3 AND $4",[String(ctx.playerId),ticket.ymid,Number(ticket.created_at)-1000,Number(ticket.created_at)+1000]);
  await ctx.client.query("INSERT INTO ad_log(player_id,provider,event_key,occurred_at) VALUES($1,$2,$3,$4)",[String(ctx.playerId),provider,ticket.ymid,ctx.now]);
  if(source!=="client")await ctx.client.query("INSERT INTO farm_activity(player_id,event_type,description,created_at) VALUES($1,'video','Recibiste la recompensa de un video',$2)",[String(ctx.playerId),ctx.now]);
  await track(ctx,state,"video");
  const count=await ctx.client.query("SELECT COUNT(*)::int AS count FROM ad_log WHERE player_id=$1 AND provider=$2 AND occurred_at>$3",[String(ctx.playerId),provider,ctx.now-24*HOUR]);
  if(Number(count.rows[0].count)>=Math.floor(dailyLimit*0.9))
   await ctx.client.query("INSERT INTO alerts(occurred_at,player_id,kind,detail) VALUES($1,$2,'videos',$3)",[ctx.now,String(ctx.playerId),Number(count.rows[0].count)+" videos de "+(provider==="monetag"?"Monetag":"Adsgram")+" en 24 h (límite "+dailyLimit+")"]);
  if(ledger.length)await recordLedger(ctx,ledger);
  return {ok:true,ymid:ticket.ymid,reward};
 };
 return Object.freeze({
  "anuncio/inicio":async(ctx,state,{tipo,plot}={})=>{
   if(!AD_REWARD_TYPES.includes(tipo))fail("Tipo de video inválido");
   if(tipo==="acelerar"&&!isGrowing(Number.isInteger(plot)?state.plots?.[plot]:null))fail("Esa parcela no tiene un cultivo creciendo");
   const configured={adsgram:!!cfg.adsBlockId,monetag:!!(cfg.monetagZone&&cfg.monetagSecret)};
   const preferred=nextAdProvider(state.extra?.adProviderLast||"");
   const order=[preferred,preferred==="adsgram"?"monetag":"adsgram"].filter(provider=>configured[provider]);
   const ymids={};let lastError=null;
   for(const provider of order){
    try{
     await checkAdAllowed(ctx.client,ctx.playerId,provider,ctx.now,cfg);
     if(provider==="monetag"){
      const pending=await ctx.client.query("SELECT 1 FROM ad_tickets WHERE player_id=$1 AND provider='monetag' AND status='pending' AND created_at>$2 AND expires_at>$3 LIMIT 1",[String(ctx.playerId),ctx.now-2*60_000,ctx.now]);
      if(pending.rowCount){lastError=new Error("Ya tenés un video Monetag pendiente de confirmación. Esperá unos segundos y volvé a intentar.");continue;}
     }
     if(provider==="adsgram")await ctx.client.query("UPDATE ad_tickets SET status='expired' WHERE player_id=$1 AND provider='adsgram' AND status='pending'",[String(ctx.playerId)]);
     const ymid=String(ctx.playerId)+"_"+randomBytes(12).toString("hex"),ttl=provider==="monetag"?48*HOUR:10*60_000;
     await ctx.client.query("INSERT INTO ad_tickets(ymid,player_id,provider,reward_type,plot_index,created_at,expires_at,status) VALUES($1,$2,$3,$4,$5,$6,$7,'pending')",[ymid,String(ctx.playerId),provider,tipo,Number.isInteger(plot)?plot:null,ctx.now,ctx.now+ttl]);
     ymids[provider]=ymid;
    }catch(error){lastError=error;}
   }
   const orden=order.filter(provider=>ymids[provider]);
   if(!orden.length){if(lastError)throw lastError;fail("No hay proveedores de videos configurados");}
   return {ok:true,orden,ymids};
  },
  "anuncio/reclamar":async(ctx,state,{prov,ymid}={})=>{
   if(prov==="monetag"){
    const result=await ctx.client.query("SELECT * FROM ad_tickets WHERE ymid=$1 AND player_id=$2 AND provider='monetag'",[String(ymid||""),String(ctx.playerId)]);
    const ticket=result.rows[0];if(!ticket)fail("No existe una solicitud pendiente para este video");
    if(ticket.status==="non_valued")return {notRewarded:true,ymid};
    if(ticket.status==="rewarded")return {ok:true,duplicate:true,ymid};
    return {pending:true,ymid};
   }
   if(prov!=="adsgram"||!cfg.adsBlockId)fail("Ese proveedor de videos no está configurado");
   if(cfg.adsSecret)return {pending:true};
   const result=await ctx.client.query("SELECT * FROM ad_tickets WHERE ymid=$1 AND player_id=$2 AND provider='adsgram' AND status='pending' AND created_at>$3 AND expires_at>$4 FOR UPDATE",[String(ymid||""),String(ctx.playerId),ctx.now-10*60_000,ctx.now]);
   const ticket=result.rows[0];if(!ticket)fail("Primero tenés que ver el video");
   if(ctx.now-Number(ticket.created_at)<num(cfg.adMinWatchSec)*1000)fail("El video no se vio completo");
   return applyTicket(ctx,state,ticket,"adsgram");
  },
  "ad/reward":async(ctx,state,{provider,ymid,source="client"}={})=>{
   if(!["adsgram","monetag"].includes(provider))fail("Proveedor de video inválido");
   const result=await ctx.client.query("SELECT * FROM ad_tickets WHERE ymid=$1 AND player_id=$2 AND provider=$3 FOR UPDATE",[String(ymid||""),String(ctx.playerId),provider]);
   const ticket=result.rows[0];if(!ticket)fail("No existe una solicitud pendiente para este video");
   return applyTicket(ctx,state,ticket,provider,source);
  },
 });
}

export async function readAdState(client,playerId,provider,now,config={}){
 const cfg={...DEFAULTS,...config},{hourlyLimit,dailyLimit}=providerLimits(provider,cfg);
 const result=await client.query(
  `SELECT
    (SELECT COUNT(*)::int FROM ad_log WHERE player_id=$1 AND provider=$2 AND occurred_at>$3) AS day_count,
    (SELECT COUNT(*)::int FROM ad_log WHERE player_id=$1 AND provider=$2 AND occurred_at>$4) AS hour_count,
    (SELECT MAX(occurred_at) FROM ad_log WHERE player_id=$1 AND occurred_at>$3) AS last_any`,
  [String(playerId),provider,now-24*HOUR,now-HOUR],
 );
 const usage=adUsage({day:result.rows[0].day_count,hour:result.rows[0].hour_count,last:result.rows[0].last_any},{hourlyLimit,dailyLimit,cooldownSeconds:num(cfg.adCooldownSec),now});
 return {leftDay:usage.leftDay,leftHour:usage.leftHour,left:usage.left,cool:usage.cooldown};
}
