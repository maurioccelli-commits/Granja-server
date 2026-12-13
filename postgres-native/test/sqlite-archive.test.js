import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {readSqliteSnapshot,archiveSqliteSnapshot} from "../scripts/sqlite-archive.js";

function fixture(){
 const dir=mkdtempSync(path.join(os.tmpdir(),"mgr-sqlite-archive-")),file=path.join(dir,"x.sqlite");
 const db=new DatabaseSync(file);
 db.exec("CREATE TABLE players(id INTEGER PRIMARY KEY,name TEXT); INSERT INTO players VALUES(7,'Ada'); CREATE TABLE mgr_meta(key TEXT PRIMARY KEY,value REAL); INSERT INTO mgr_meta VALUES('supply',123.5)");
 db.close();return {file,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
test("snapshot reader preserves all source tables, columns and values",()=>{
 const f=fixture();try{
  const data=readSqliteSnapshot(f.file);
  assert.equal(data.length,2);
  assert.deepEqual(data.find(x=>x.table==="players").rows,[{id:7,name:"Ada"}]);
  assert.deepEqual(data.find(x=>x.table==="mgr_meta").rows,[{key:"supply",value:123.5}]);
 }finally{f.cleanup();}
});
test("archive defaults to dry-run and reports per-table hashes",async()=>{
 const f=fixture();try{
  const r=await archiveSqliteSnapshot({file:f.file,schema:"legacy_prod_test"});
  assert.equal(r.applied,false);assert.equal(r.rows,2);assert.equal(r.tables.length,2);
  assert.match(r.tables[0].sha256,/^[a-f0-9]{64}$/);
 }finally{f.cleanup();}
});
test("archive refuses unsafe schema names before any write",async()=>{
 const f=fixture();try{
  await assert.rejects(()=>archiveSqliteSnapshot({file:f.file,schema:"bad; DROP SCHEMA public",apply:true,connectionString:"postgres://invalid"}),/Nombre de esquema/);
 }finally{f.cleanup();}
});
