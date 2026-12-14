import {spawnSync} from "node:child_process";

const scripts=["postgres-native/scripts/railway-staging-import.js"];
if(process.env.PG_R2_RESTORE_DRILL_ON_DEPLOY==="true"){
 scripts.push("postgres-native/scripts/railway-staging-r2-drill.js");
}else{
 process.stdout.write("R2_RESTORE_DRILL_SKIPPED_ON_DEPLOY (use PG_R2_RESTORE_DRILL_ON_DEPLOY=true for an explicit isolated drill)\n");
}
for(const script of scripts){
 const result=spawnSync(process.execPath,["--no-warnings",script],{cwd:process.cwd(),env:process.env,stdio:"inherit"});
 if(result.error)throw result.error;
 if(result.status!==0){
  process.exitCode=result.status??1;
  throw new Error("Predeploy detenido por "+script+" (código "+result.status+").");
 }
}
process.stdout.write("RAILWAY_STAGING_IMPORT_AND_CHECKS_OK\n");
