import path from "node:path";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import pg from "pg";
import {importLegacySqlite} from "./sqlite-import.js";

const file=path.resolve("postgres-native/test-fixtures/mini-granja-backup-20261214T035922Z-131316aced8b.sqlite");
const expectedSha256="008a4bf46b7b91fbf85df1c2357bc134e7d08484153bf385706edf3b0c7368ba";
const connectionString=process.env.PG_URL||process.env.DATABASE_URL;
if(process.env.PG_IMPORT_TARGET!=="isolated-staging"||process.env.PG_ALLOW_RAILWAY_STAGING!=="YES")
  throw new Error("Importación Railway bloqueada: faltan las dos autorizaciones explícitas de staging.");
if(!connectionString)throw new Error("Falta PG_URL/DATABASE_URL.");
const host=new URL(connectionString).hostname.toLowerCase();
if(!host.endsWith(".railway.internal"))throw new Error("Este runner solo acepta el PostgreSQL interno de Railway de staging.");
const sourceSha256=createHash("sha256").update(readFileSync(file)).digest("hex");
if(sourceSha256!==expectedSha256)throw new Error(`Fixture SQLite no coincide con la huella autorizada: ${sourceSha256}`);
const pool=new pg.Pool({connectionString,max:1,connectionTimeoutMillis:8000,statement_timeout:60000});
try{
 const marker=await pool.query("SELECT to_regclass('public.legacy_import_runs') AS table_name");
 if(marker.rows[0].table_name){
  const existing=await pool.query("SELECT imported_rows FROM legacy_import_runs WHERE source_sha256=$1",[sourceSha256]);
  if(existing.rowCount){
   process.stdout.write(JSON.stringify({result:"IMPORT_ALREADY_APPLIED",sourceSha256,rows:Number(existing.rows[0].imported_rows)})+"\n");
   process.exit(0);
  }
 }
 const result=await importLegacySqlite({file,pool,apply:true,allowIsolated:true});
 process.stdout.write(JSON.stringify({result:"RAILWAY_STAGING_IMPORT_OK",sourceSha256,...result})+"\n");
}catch(error){
 process.stderr.write((error?.stack||String(error))+"\n");
 process.exitCode=2;
}finally{
 await pool.end();
}
