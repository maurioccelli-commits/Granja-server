import {spawnSync} from "node:child_process";

const testResult=spawnSync(process.execPath,["--no-warnings","--test","postgres-native/test/market-admin-routes.test.js","postgres-native/test/r2-backup-admin.test.js","postgres-native/test/mgr-accounting-valuation.test.js","postgres-native/test/mgr-pool-liquidity.test.js"],{cwd:process.cwd(),env:process.env,stdio:"inherit"});
if(testResult.error)throw testResult.error;
if(testResult.status!==0)throw new Error("Pruebas administrativas PostgreSQL detenidas (código "+testResult.status+").");
const mgrAudit=spawnSync(process.execPath,["--no-warnings","test-mgr-mainnet-distribution-audit.mjs"],{cwd:process.cwd(),env:process.env,stdio:"inherit"});
if(mgrAudit.error)throw mgrAudit.error;
if(mgrAudit.status!==0)throw new Error("Auditoría Mainnet MGR detenida (código "+mgrAudit.status+").");
process.stdout.write("POSTGRESQL_ADMIN_ROUTE_TESTS_OK\\n");
const exchangeTest=spawnSync(process.execPath,["--no-warnings","test-mgr-exchange.mjs"],{cwd:process.cwd(),env:process.env,stdio:"inherit"});
if(exchangeTest.error)throw exchangeTest.error;
if(exchangeTest.status!==0)throw new Error("Prueba de compatibilidad STON.fi MGR/TON detenida (código "+exchangeTest.status+").");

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
