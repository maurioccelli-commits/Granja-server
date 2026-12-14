import {spawnSync} from "node:child_process";

for (const script of [
 "postgres-native/scripts/railway-staging-import.js",
 "postgres-native/scripts/railway-staging-r2-drill.js"
]) {
 const result=spawnSync(process.execPath,["--no-warnings",script],{cwd:process.cwd(),env:process.env,stdio:"inherit"});
 if(result.error) throw result.error;
 if(result.status!==0) {
  process.exitCode=result.status??1;
  throw new Error("Predeploy detenido por "+script+" (código "+result.status+").");
 }
}
process.stdout.write("RAILWAY_STAGING_IMPORT_AND_R2_DRILL_OK\n");
