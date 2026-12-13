import {randomBytes,randomUUID} from "node:crypto";
import {CROPS,HOUR,validateCrop} from "../domains/crops.js";

const fail=(message)=>{throw Object.assign(new Error(message,{cause:undefined}),{status:400});};
const CODE=/^[A-Z0-9_-]{3,24}$/;
const alphabet="ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const numeric=v=>Number(v);

function normalizeInput(input={},now){
 let code=String(input.code||"").trim().toUpperCase();
 if(!code)code="GRANJA"+Array.from(randomBytes(8),b=>alphabet[b%32]).join("");
 if(!CODE.test(code))fail("El código usa 3 a 24 letras, números, - o _");
 const values={
  harv:numeric(input.harv??0),crop:numeric(input.crop??0),qty:numeric(input.qty??0),
  aguas:numeric(input.aguas??0),remedios:numeric(input.remedios??0),parcelas:numeric(input.parcelas??0),
  maxUses:numeric(input.maxUses),durationH:numeric(input.durationH??0),startAt:numeric(input.startAt??0),
 };
 if(!Object.values(values).every(Number.isFinite))fail("Datos inválidos");
 if(values.harv<0||values.harv>1e7)fail("🌾 entre 0 y 10.000.000");
 if(!Number.isInteger(values.qty)||values.qty<0||values.qty>1e5)fail("Semillas: entero entre 0 y 100.000");
 if(values.qty>0&&(!Number.isInteger(values.crop)||values.crop<0||values.crop>=CROPS.length))fail("Planta inválida");
 for(const key of ["aguas","remedios","parcelas"])
  if(!Number.isInteger(values[key])||values[key]<0||values[key]>1000)fail("Aguas, remedios y parcelas: enteros entre 0 y 1000");
 if(!values.harv&&!values.qty&&!values.aguas&&!values.remedios&&!values.parcelas)fail("El código no da ningún premio");
 if(!Number.isInteger(values.maxUses)||values.maxUses<1||values.maxUses>1e6)fail("Cantidad de canjes: entero entre 1 y 1.000.000");
 if(values.durationH<0||values.durationH>24*365)fail("Duración: de 0 (sin vencer) a 8760 h");
 const startsAt=values.startAt>now?Math.trunc(values.startAt):0;
 const endsAt=values.durationH>0?(startsAt||now)+Math.round(values.durationH*HOUR):0;
 return {code,rewards:{harv:values.harv,crop:values.crop,qty:values.qty,aguas:values.aguas,remedios:values.remedios,parcelas:values.parcelas},maxUses:values.maxUses,startsAt,endsAt,note:String(input.note||"").slice(0,80),posted:!input.publicar};
}

export function createCodeAdminHandlers(){
 return Object.freeze({
  crear:async(ctx,input={})=>{
   const data=normalizeInput(input,ctx.now);
   try{
    await ctx.client.query(
     "INSERT INTO game_codes(code,rewards,max_uses,starts_at,ends_at,note,created_at,posted,seed_eligible) VALUES($1,$2::jsonb,$3,$4,$5,$6,$7,$8,FALSE)",
     [data.code,JSON.stringify(data.rewards),data.maxUses,data.startsAt,data.endsAt,data.note,ctx.now,data.posted],
    );
   }catch(error){if(error.code==="23505")fail("Ese código ya existe");throw error;}
   await ctx.client.query("INSERT INTO admin_audit(occurred_at,actor,action,detail) VALUES($1,$2,'código crear',$3::jsonb)",[ctx.now,String(ctx.actor||"admin"),JSON.stringify({code:data.code,maxUses:data.maxUses})]);
   if(input.publicar)await ctx.client.query(
    "INSERT INTO outbox(event_key,topic,payload,status,available_at,created_at) VALUES($1,'telegram.code.publish',$2::jsonb,'pending',$3,$3) ON CONFLICT(event_key) DO NOTHING",
    ["code.publish:"+data.code+":"+(ctx.requestId||randomUUID()),JSON.stringify({code:data.code}),Math.max(ctx.now,data.startsAt)],
   );
   return data.code;
  },
  accion:async(ctx,{code,accion}={})=>{
   const normalized=String(code||"").trim().toUpperCase();
   if(!CODE.test(normalized))fail("Código inválido");
   if(!["activo","desactivado","publicar"].includes(accion))fail("Acción inválida");
   const found=await ctx.client.query("SELECT code,starts_at,posted,status FROM game_codes WHERE code=$1 FOR UPDATE",[normalized]);
   if(!found.rowCount)fail("Código no encontrado");
   if(accion==="publicar"){
    await ctx.client.query("UPDATE game_codes SET posted=FALSE WHERE code=$1",[normalized]);
    await ctx.client.query(
     "INSERT INTO outbox(event_key,topic,payload,status,available_at,created_at) VALUES($1,'telegram.code.publish',$2::jsonb,'pending',$3,$3) ON CONFLICT(event_key) DO NOTHING",
     ["code.publish:"+normalized+":"+(ctx.requestId||randomUUID()),JSON.stringify({code:normalized}),Math.max(ctx.now,Number(found.rows[0].starts_at)||0)],
    );
   }
   else{
    await ctx.client.query("UPDATE game_codes SET status=$2 WHERE code=$1",[normalized,accion==="activo"?"active":"off"]);
    if(accion==="activo"&&!found.rows[0].posted)
     await ctx.client.query(
      "INSERT INTO outbox(event_key,topic,payload,status,available_at,created_at) VALUES($1,'telegram.code.publish',$2::jsonb,'pending',$3,$3) ON CONFLICT(event_key) DO NOTHING",
      ["code.publish:"+normalized+":"+(ctx.requestId||randomUUID()),JSON.stringify({code:normalized}),Math.max(ctx.now,Number(found.rows[0].starts_at)||0)],
     );
   }
   await ctx.client.query("INSERT INTO admin_audit(occurred_at,actor,action,detail) VALUES($1,$2,$3,$4::jsonb)",[ctx.now,String(ctx.actor||"admin"),"código "+accion,JSON.stringify({code:normalized})]);
   return true;
  },
  publicado:async(ctx,{code,error}={})=>{
   const normalized=String(code||"").trim().toUpperCase();
   const found=await ctx.client.query("SELECT code FROM game_codes WHERE code=$1 FOR UPDATE",[normalized]);
   if(!found.rowCount)fail("Código no encontrado");
   const failed=!!error;
   await ctx.client.query("UPDATE game_codes SET posted=$2 WHERE code=$1",[normalized,!failed]);
   await ctx.client.query("INSERT INTO admin_audit(occurred_at,actor,action,detail) VALUES($1,$2,$3,$4::jsonb)",[ctx.now,String(ctx.actor||"system"),failed?"código error":"código publicado",JSON.stringify({code:normalized,error:failed?String(error).slice(0,150):null})]);
   return {ok:!failed,posted:!failed};
  },
  porPublicar:async(client,now=Date.now())=>{
   const result=await client.query("SELECT code,rewards,max_uses,used,starts_at,ends_at,note,created_at,seed_eligible FROM game_codes WHERE posted=FALSE AND status='active' AND (starts_at=0 OR starts_at<=$1) AND (ends_at=0 OR ends_at>$1) ORDER BY created_at LIMIT 10",[now]);
   return result.rows;
  },
  listar:async(client,{limit=30,offset=0}={})=>{
   const safeLimit=Math.min(100,Math.max(1,Math.trunc(Number(limit)||30))),safeOffset=Math.max(0,Math.trunc(Number(offset)||0));
   const [items,total]=await Promise.all([
    client.query("SELECT * FROM game_codes ORDER BY created_at DESC,code LIMIT $1 OFFSET $2",[safeLimit,safeOffset]),
    client.query("SELECT COUNT(*)::int AS total FROM game_codes"),
   ]);
   return {items:items.rows,total:Number(total.rows[0].total),limit:safeLimit,offset:safeOffset};
  },
 });
}
