import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";

assert.ok(process.env.DATABASE_URL,"DATABASE_URL requerido para ensayo PostgreSQL.");
const dir=mkdtempSync(path.join(os.tmpdir(),"granja-pg-integration-"));
const source=path.join(dir,"fixture.sqlite");
const db=new DatabaseSync(source);
db.exec(`
 CREATE TABLE players(id INTEGER PRIMARY KEY, amount REAL NOT NULL, payload TEXT);
 INSERT INTO players VALUES(9007199254740991,1.25,'{"preserve":true}');
 CREATE TABLE coops(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL COLLATE NOCASE UNIQUE);
 INSERT INTO coops(name) VALUES('Aether');
 CREATE TABLE ad_log(player_id INTEGER NOT NULL,ts INTEGER NOT NULL,prov TEXT,payload BLOB);
 INSERT INTO ad_log VALUES(1,10,NULL,X'00FF01'),(1,11,'network',NULL);
 CREATE INDEX ad_log_player ON ad_log(player_id,ts);
`);
db.close();

const client=new pg.Client({connectionString:process.env.DATABASE_URL});
try {
 await client.connect();
 const output=execFileSync(process.execPath,[
  "scripts/sqlite-to-postgres-rehearsal.mjs","--source",source,"--apply","--confirm-empty-target"
 ],{encoding:"utf8",env:process.env});
 const result=JSON.parse(output);
 assert.equal(result.result,"IMPORT_OK");
 assert.equal(result.tables,3);
 assert.equal(result.rows,4);
 assert.equal(result.reconciled.length,3);

 const player=await client.query("SELECT id::text,amount,payload FROM players");
 assert.equal(player.rows[0].id,"9007199254740991");
 assert.equal(player.rows[0].amount,1.25);
 assert.equal(player.rows[0].payload,'{"preserve":true}');
 const generatedPlayer=await client.query("INSERT INTO players(amount,payload) VALUES(2.5,'generated') RETURNING id::text");
 assert.equal(generatedPlayer.rows[0].id,"9007199254740992","la PK INTEGER de SQLite debe conservar generación automática incluso por encima de Number.MAX_SAFE_INTEGER");

 const ad=await client.query("SELECT prov FROM ad_log ORDER BY ts");
 assert.deepEqual(ad.rows.map(r=>r.prov),[null,"network"]);

 const next=await client.query("INSERT INTO coops(name) VALUES('Second') RETURNING id");
 assert.equal(Number(next.rows[0].id),2,"la secuencia debe continuar después del ID importado");
 await assert.rejects(
  client.query("INSERT INTO coops(name) VALUES('aEtHeR')"),
  error=>error.code==="23505"
 );

 assert.throws(()=>execFileSync(process.execPath,[
  "scripts/sqlite-to-postgres-rehearsal.mjs","--source",source,"--apply","--confirm-empty-target"
 ],{encoding:"utf8",env:process.env}),/Command failed/);
 const counts=await client.query("SELECT (SELECT COUNT(*) FROM players)::int AS players,(SELECT COUNT(*) FROM coops)::int AS coops");
 assert.deepEqual(counts.rows[0],{players:2,coops:2});
 console.log("PostgreSQL migration integration tests passed.");
} finally {
 await client.end();
 rmSync(dir,{recursive:true,force:true});
}
