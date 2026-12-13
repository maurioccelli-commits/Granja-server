import { addSeedLot } from "../domains/seeds.js";
import { validateCrop } from "../domains/crops.js";
import { FARM_RULES } from "../domains/farm.js";

const fail=(message)=>{throw Object.assign(new Error(message),{status:400});};
const number=(v)=>Number.isFinite(Number(v))?Number(v):0;
const DAY=24*60*60*1000;
const CODE_PATTERN=/^[A-Z0-9_-]{3,24}$/;

function normalizeRewards(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))fail("Premio inválido");
 const rewards={harv:raw.harv??0,qty:raw.qty??0,crop:raw.crop??0,aguas:raw.aguas??0,remedios:raw.remedios??0,parcelas:raw.parcelas??0};
 if(!Number.isFinite(rewards.harv)||rewards.harv<0||rewards.harv>1e7)fail("Premio de cosecha inválido");
 if(!Number.isSafeInteger(rewards.qty)||rewards.qty<0||rewards.qty>1e5)fail("Cantidad de semillas inválida");
 if(rewards.qty>0)validateCrop(rewards.crop);
 for(const key of ["aguas","remedios","parcelas"]){
  if(!Number.isSafeInteger(rewards[key])||rewards[key]<0||rewards[key]>1000)fail("Premio inválido");
 }
 if(!rewards.harv&&!rewards.qty&&!rewards.aguas&&!rewards.remedios&&!rewards.parcelas)fail("El código no contiene premios");
 return rewards;
}

export function createCodeActionHandlers({recordLedger=async()=>{}}={}){
 return Object.freeze({
  canjear:async(ctx,state,{code}={})=>{
   const normalized=String(code||"").trim().toUpperCase();
   if(!CODE_PATTERN.test(normalized))fail("Código inválido");
   const recent=await ctx.client.query(
    "SELECT COUNT(*)::int AS count FROM code_redemptions WHERE player_id=$1 AND redeemed_at>$2",
    [String(ctx.playerId),ctx.now-DAY],
   );
   const dailyLimit=10;
   if(recent.rows[0].count>=dailyLimit)fail("Llegaste al máximo de "+dailyLimit+" códigos por día");
   const selected=await ctx.client.query("SELECT * FROM game_codes WHERE code=$1 FOR UPDATE",[normalized]);
   const entry=selected.rows[0],now=ctx.now;
   if(!entry||entry.status!=="active")fail("Código inválido");
   const startsAt=Number(entry.starts_at)||0,endsAt=Number(entry.ends_at)||0;
   if(startsAt&&now<startsAt)fail("Ese código todavía no está activo");
   if(endsAt&&now>=endsAt)fail("Ese código ya venció");
   if(Number(entry.used)>=Number(entry.max_uses))fail("Ese código ya se agotó");
   const prior=await ctx.client.query("SELECT 1 FROM code_redemptions WHERE code=$1 AND player_id=$2",[normalized,String(ctx.playerId)]);
   if(prior.rowCount)fail("Ya canjeaste este código");
   let rewards;
   try{rewards=normalizeRewards(entry.rewards);}catch(error){throw error;}
   const details=[],ledger=[];
   if(rewards.harv>0){state.harv=number(state.harv)+rewards.harv;details.push(rewards.harv+" 🌾");ledger.push({resource:"harvest",delta:rewards.harv,metadata:{code:normalized}});}
   if(rewards.qty>0){
    addSeedLot(state,rewards.crop,rewards.qty,entry.seed_eligible?"eligible":"excluded");
    details.push(rewards.qty+" × "+validateCrop(rewards.crop).name);
    ledger.push({resource:"seed:"+rewards.crop,delta:rewards.qty,metadata:{code:normalized,provenance:entry.seed_eligible?"eligible":"excluded"}});
   }
   if(rewards.aguas>0){state.extra??={};state.extra.ag=number(state.extra.ag)+rewards.aguas;details.push(rewards.aguas+" 💧");ledger.push({resource:"water",delta:rewards.aguas,metadata:{code:normalized}});}
   if(rewards.remedios>0){state.extra??={};state.extra.rm=number(state.extra.rm)+rewards.remedios;details.push(rewards.remedios+" 💊");ledger.push({resource:"remedy",delta:rewards.remedios,metadata:{code:normalized}});}
   if(rewards.parcelas>0){
    if(!Array.isArray(state.plots))state.plots=[];
    const count=Math.min(rewards.parcelas,FARM_RULES.maxPlots-state.plots.length);
    if(count<=0&&details.length===0)fail("Ya tenés el máximo de parcelas");
    state.extra??={};const water=state.extra.wa||(state.extra.wa=[]);
    for(let i=0;i<count;i++){
     state.plots.push(null);const index=state.plots.length-1;
     water[index]=Math.min(Math.max(ctx.now,water[index]||0)+FARM_RULES.newPlotWaterH*3_600_000,ctx.now+FARM_RULES.maxWaterH*3_600_000);
     const lc=state.extra.lc||(state.extra.lc={});lc.r=(lc.r||0)+1;
    }
    if(count>0){details.push(count+" parcela"+(count>1?"s":""));ledger.push({resource:"plot",delta:count,metadata:{code:normalized}});}
   }
   await ctx.client.query("INSERT INTO code_redemptions(code,player_id,redeemed_at) VALUES($1,$2,$3)",[normalized,String(ctx.playerId),now]);
   const updated=await ctx.client.query("UPDATE game_codes SET used=used+1 WHERE code=$1 AND used<max_uses RETURNING used",[normalized]);
   if(!updated.rowCount)fail("Ese código ya se agotó");
   await recordLedger(ctx,ledger);
   return {ok:true,code:normalized,premio:details.join(" · "),details,used:Number(updated.rows[0].used)};
  },
 });
}

/** Atomically reserve one attempt before the game transaction, so concurrent requests cannot bypass the five-failure gate. */
export async function reserveCodeAttempt(pool,playerId,now=Date.now()){
 const result=await pool.query(
  `INSERT INTO code_failures(player_id,failure_count,window_started_at,updated_at)
   VALUES($1,1,$2,$2)
   ON CONFLICT(player_id) DO UPDATE SET
    failure_count=CASE WHEN $2-code_failures.window_started_at>=600000 THEN 1 ELSE code_failures.failure_count+1 END,
    window_started_at=CASE WHEN $2-code_failures.window_started_at>=600000 THEN $2 ELSE code_failures.window_started_at END,
    updated_at=$2
   RETURNING failure_count,window_started_at`,
  [String(playerId),now],
 );
 const row=result.rows[0];
 if(Number(row.failure_count)>5&&now-Number(row.window_started_at)<600000)
  fail("Demasiados intentos fallidos. Probá de nuevo en unos minutos");
}
export async function clearCodeFailures(pool,playerId){
 await pool.query("DELETE FROM code_failures WHERE player_id=$1",[String(playerId)]);
}
