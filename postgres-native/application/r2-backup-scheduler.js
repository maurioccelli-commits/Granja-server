import {spawn} from "node:child_process";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";

const LOCK_KEY=781244903;
function hasR2(env){
 return Boolean((env.R2_ENDPOINT||env.R2_ACCOUNT_ID)&&(env.R2_BUCKET||env.R2_BUCKET_NAME)&&
  (env.AWS_ACCESS_KEY_ID||env.R2_ACCESS_KEY_ID)&&(env.AWS_SECRET_ACCESS_KEY||env.R2_SECRET_ACCESS_KEY));
}
export function startPostgresR2BackupScheduler({pool,scriptPath,env=process.env,logger=console}={}){
 if(env.PG_R2_BACKUP_SCHEDULER==="false"||!hasR2(env)){
  logger.warn("PostgreSQL R2 scheduled backups disabled: scheduler off or R2 configuration incomplete.");
  return ()=>{};
 }
 const requested=Number(env.PG_BACKUP_INTERVAL_HOURS||6);
 const hours=Number.isFinite(requested)&&requested>=1&&requested<=24?requested:6;
 const intervalMs=hours*60*60*1000;
 let timer=null,stopped=false,running=false;
 const run=async()=>{
  if(stopped||running)return;
  running=true;
  let client=null,directory=null,locked=false;
  try{
   client=await pool.connect();
   const lock=await client.query("SELECT pg_try_advisory_lock($1) AS locked",[LOCK_KEY]);
   locked=lock.rows?.[0]?.locked===true;
   if(!locked){logger.info("PostgreSQL R2 backup skipped: another replica holds the scheduler lock.");return;}
   directory=await mkdtemp(path.join(tmpdir(),"mini-granja-r2-backup-"));
   const childEnv={...env,DATABASE_URL:env.DATABASE_URL,R2_PREFIX:env.R2_PREFIX||"postgresql-production"};
   await new Promise((resolve,reject)=>{
    const child=spawn("bash",[scriptPath,"backup",directory],{env:childEnv,stdio:["ignore","pipe","pipe"]});
    let stdout="",stderr="";
    child.stdout.on("data",chunk=>{stdout+=chunk.toString();});
    child.stderr.on("data",chunk=>{stderr+=chunk.toString();});
    child.once("error",reject);
    child.once("close",status=>{
     if(status===0){if(stdout.trim())logger.info(stdout.trim());resolve();}
     else reject(new Error("pg-backup.sh terminó con código "+status+": "+stderr.slice(-1500)));
    });
   });
   logger.info("POSTGRES_R2_SCHEDULED_BACKUP_OK");
  }catch(error){
   logger.error("POSTGRES_R2_SCHEDULED_BACKUP_FAILED:",error?.message||error);
  }finally{
   if(directory)await rm(directory,{recursive:true,force:true}).catch(error=>logger.error("No se pudo limpiar temporal R2:",error?.message||error));
   if(client){
    if(locked)await client.query("SELECT pg_advisory_unlock($1)",[LOCK_KEY]).catch(()=>{});
    client.release();
   }
   running=false;
  }
 };
 const schedule=()=>{
  if(stopped)return;
  timer=setTimeout(async()=>{await run();schedule();},intervalMs);
  timer.unref?.();
 };
 schedule();
 logger.info("PostgreSQL R2 backup scheduler armed: every "+hours+" hours; first run after one interval.");
 return ()=>{stopped=true;if(timer)clearTimeout(timer);};
}
