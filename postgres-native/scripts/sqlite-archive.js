import {DatabaseSync} from "node:sqlite";
import {Pool} from "pg";
import {createHash} from "node:crypto";
import path from "node:path";

const quote=s=>'"'+String(s).replaceAll('"','""')+'"';
const ident=s=>String(s).replace(/[^a-zA-Z0-9_]/g,"_").toLowerCase();
const sha256=s=>createHash("sha256").update(s).digest("hex");

export function readSqliteSnapshot(file){
 const db=new DatabaseSync(path.resolve(file),{readOnly:true});
 try{
  const integrity=db.prepare("PRAGMA integrity_check").all().map(x=>Object.values(x)[0]);
  if(integrity.length!==1||integrity[0]!=="ok")throw new Error("SQLite integrity_check no pasó; importación cancelada");
  const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(x=>x.name);
  const snapshot=[];
  for(const table of tables){
   const columns=db.prepare("PRAGMA table_info("+quote(table)+")").all().map(x=>x.name);
   const rows=db.prepare("SELECT * FROM "+quote(table)).all().map(row=>Object.fromEntries(columns.map(c=>[c,row[c]])));
   snapshot.push({table,columns,rows});
  }
  return snapshot;
 }finally{db.close();}
}

export async function archiveSqliteSnapshot({file,connectionString,schema,apply=false}){
 if(!/^[a-z][a-z0-9_]{2,62}$/.test(schema))throw new Error("Nombre de esquema no válido");
 const snapshot=readSqliteSnapshot(file);
 const manifest=snapshot.map(t=>({table:t.table,columns:t.columns,count:t.rows.length,sha256:sha256(JSON.stringify(t.rows))}));
 if(!apply)return {applied:false,schema,source:path.basename(file),tables:manifest,rows:manifest.reduce((n,t)=>n+t.count,0)};
 if(!connectionString)throw new Error("Falta DATABASE_URL/PG_URL; no se realizó ninguna escritura");
 const pool=new Pool({connectionString,max:1,connectionTimeoutMillis:8000,statement_timeout:60000});
 const client=await pool.connect();
 try{
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))",[schema]);
  await client.query("CREATE SCHEMA "+quote(schema));
  await client.query("CREATE TABLE "+quote(schema)+'.manifest (source_table TEXT PRIMARY KEY, source_columns JSONB NOT NULL, row_count BIGINT NOT NULL, sha256 TEXT NOT NULL, imported_at TIMESTAMPTZ NOT NULL DEFAULT now())');
  for(const t of snapshot){
   const dest=quote(schema)+"."+quote("t_"+ident(t.table));
   await client.query("CREATE TABLE "+dest+" (row_no BIGINT PRIMARY KEY, row_data JSONB NOT NULL)");
   for(let i=0;i<t.rows.length;i++){
    await client.query("INSERT INTO "+dest+"(row_no,row_data) VALUES($1,$2::jsonb)",[i+1,JSON.stringify(t.rows[i])]);
   }
   const m=manifest.find(x=>x.table===t.table);
   await client.query("INSERT INTO "+quote(schema)+".manifest(source_table,source_columns,row_count,sha256) VALUES($1,$2::jsonb,$3,$4)",[t.table,JSON.stringify(t.columns),m.count,m.sha256]);
  }
  await client.query("COMMIT");
  return {applied:true,schema,source:path.basename(file),tables:manifest,rows:manifest.reduce((n,t)=>n+t.count,0)};
 }catch(error){
  await client.query("ROLLBACK").catch(()=>{});
  throw error;
 }finally{client.release();await pool.end();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname)){
 const file=process.argv[2],schema=process.argv[3]||"legacy_prod_20261212";
 const apply=process.argv.includes("--apply");
 try{
  const result=await archiveSqliteSnapshot({file,connectionString:process.env.PG_URL||process.env.DATABASE_URL,schema,apply});
  process.stdout.write(JSON.stringify(result,null,2)+"\n");
 }catch(error){process.stderr.write((error?.stack||String(error))+"\n");process.exitCode=1;}
}
