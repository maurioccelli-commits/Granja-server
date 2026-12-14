import {spawnSync} from "node:child_process";

const source=process.env.PG_URL||process.env.DATABASE_URL;
if(!source) throw new Error("Falta PG_URL/DATABASE_URL para el respaldo R2.");
const url=new URL(source);
if(!url.hostname.toLowerCase().endsWith(".railway.internal")) throw new Error("El respaldo solo admite PostgreSQL interno de Railway.");
url.pathname="/mini_granja_migration_20261214";
const env={
 ...process.env,
 DATABASE_URL:url.toString(),
 R2_PREFIX:"postgresql-migration-20261214"
};
for(const key of ["R2_ACCOUNT_ID","R2_BUCKET_NAME","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY"]) {
 if(!env[key]) throw new Error("Falta variable R2 requerida: "+key);
}
const result=spawnSync("bash",["postgres-native/scripts/pg-r2-drill.sh"],{
 cwd:process.cwd(),env,stdio:"inherit"
});
if(result.error) throw result.error;
if(result.status!==0) throw new Error("El ensayo de respaldo/restauración R2 terminó con código "+result.status);
process.stdout.write("ISOLATED_DATABASE_R2_BACKUP_RESTORE_OK\n");
