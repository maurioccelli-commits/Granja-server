import {randomUUID} from "node:crypto";
import {withTransaction} from "../db.js";

const TOPIC="telegram.code.publish";
const clamp=(v,min,max)=>Math.min(max,Math.max(min,Math.trunc(Number(v)||min)));

export async function claimCodePublicationJobs(pool,{ownerId=randomUUID(),now=Date.now(),limit=5,leaseMs=60_000}={}){
 const batchSize=clamp(limit,1,50),lease=clamp(leaseMs,5_000,300_000);
 return withTransaction(pool,async client=>{
  const result=await client.query(
   `WITH picked AS (
      SELECT id FROM outbox
      WHERE topic=$1 AND available_at<=$2
       AND (status='pending' OR (status='processing' AND (locked_until IS NULL OR locked_until<=$2)))
      ORDER BY available_at,id
      FOR UPDATE SKIP LOCKED LIMIT $3
    )
    UPDATE outbox o SET status='processing',attempts=o.attempts+1,locked_by=$4,locked_until=$2+$5
    FROM picked WHERE o.id=picked.id
    RETURNING o.id,o.event_key,o.payload,o.attempts,o.locked_by,o.locked_until`,
   [TOPIC,now,batchSize,ownerId,lease],
  );
  return {ownerId,jobs:result.rows};
 });
}

async function releaseJob(pool,job,{ownerId,now,availableAt,error,status="pending"}){
 return withTransaction(pool,async client=>{
  const updated=await client.query(
   "UPDATE outbox SET status=$4,available_at=$5,locked_by=NULL,locked_until=NULL,last_error=$6 WHERE id=$1 AND locked_by=$2 AND status='processing' RETURNING id",
   [job.id,ownerId,now,status,availableAt,error||null],
  );
  return updated.rowCount===1;
 });
}

async function completeJob(pool,job,{ownerId,now,code}){
 return withTransaction(pool,async client=>{
  const locked=await client.query("SELECT id FROM outbox WHERE id=$1 AND locked_by=$2 AND status='processing' FOR UPDATE",[job.id,ownerId]);
  if(!locked.rowCount)return false;
  await client.query("UPDATE game_codes SET posted=TRUE WHERE code=$1 AND status='active' AND (ends_at=0 OR ends_at>$2)",[code,now]);
  await client.query("UPDATE outbox SET status='delivered',delivered_at=$3,locked_by=NULL,locked_until=NULL,last_error=NULL WHERE id=$1 AND locked_by=$2",[job.id,ownerId,now]);
  await client.query("INSERT INTO admin_audit(occurred_at,actor,action,detail) VALUES($1,'system','código publicado',$2::jsonb)",[now,JSON.stringify({code,outboxId:job.id})]);
  return true;
 });
}

async function markInactive(pool,job,{ownerId,now,code,reason}){
 return withTransaction(pool,async client=>{
  const locked=await client.query("SELECT id FROM outbox WHERE id=$1 AND locked_by=$2 AND status='processing' FOR UPDATE",[job.id,ownerId]);
  if(!locked.rowCount)return false;
  await client.query("UPDATE outbox SET status='dead',locked_by=NULL,locked_until=NULL,last_error=$3 WHERE id=$1 AND locked_by=$2",[job.id,ownerId,reason]);
  await client.query("INSERT INTO admin_audit(occurred_at,actor,action,detail) VALUES($1,'system','código publicación cancelada',$2::jsonb)",[now,JSON.stringify({code,reason,outboxId:job.id})]);
  return true;
 });
}

export async function processCodePublicationBatch(pool,{publishCode,ownerId=randomUUID(),now=Date.now(),limit=5,leaseMs=60_000,maxAttempts=8}={}){
 if(typeof publishCode!=="function")throw new TypeError("Se requiere un publicador Telegram");
 const {jobs}=await claimCodePublicationJobs(pool,{ownerId,now,limit,leaseMs});
 const result={claimed:jobs.length,sent:0,deferred:0,skipped:0,retried:0,dead:0};
 for(const job of jobs){
  const code=String(job.payload?.code||"");
  const lookup=await pool.query("SELECT code,rewards,max_uses,used,starts_at,ends_at,status,note,seed_eligible FROM game_codes WHERE code=$1",[code]);
  const item=lookup.rows[0];
  if(!item||item.status!=="active"||(Number(item.ends_at)>0&&now>=Number(item.ends_at))){
   if(await markInactive(pool,job,{ownerId,now,code,reason:!item?"code_missing":"code_inactive"}))result.skipped++;
   continue;
  }
  if(Number(item.starts_at)>now){
   if(await releaseJob(pool,job,{ownerId,now,availableAt:Number(item.starts_at),status:"pending",error:null}))result.deferred++;
   continue;
  }
  try{
   // Telegram/network I/O deliberately runs after the claim transaction has committed.
   await publishCode(item);
   if(await completeJob(pool,job,{ownerId,now,code}))result.sent++;
  }catch(error){
   const message=String(error?.message||error).slice(0,500),attempts=Number(job.attempts)||1;
   const terminal=attempts>=maxAttempts,delay=Math.min(60_000*2**Math.max(0,attempts-1),3_600_000);
   const saved=await releaseJob(pool,job,{ownerId,now,availableAt:terminal?now:now+delay,error:message,status:terminal?"dead":"pending"});
   if(saved){
    await pool.query("UPDATE game_codes SET posted=FALSE WHERE code=$1",[code]);
    await pool.query("INSERT INTO admin_audit(occurred_at,actor,action,detail) VALUES($1,'system','código error',$2::jsonb)",[now,JSON.stringify({code,error:message,attempts,terminal})]);
    if(terminal)result.dead++;else result.retried++;
   }
  }
 }
 return result;
}
