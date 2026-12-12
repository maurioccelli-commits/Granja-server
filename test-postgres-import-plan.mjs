import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

const dir=mkdtempSync(path.join(os.tmpdir(),"granja-pg-plan-"));
const source=path.join(dir,"fixture.sqlite");
const db=new DatabaseSync(source);
db.exec(\`
 CREATE TABLE players(id INTEGER PRIMARY KEY, amount REAL NOT NULL, payload TEXT);
 INSERT INTO players VALUES(9007199254740991,1.25,'{"preserve":true}');
 CREATE TABLE coops(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL COLLATE NOCASE UNIQUE);
 INSERT INTO coops(name) VALUES('Aether');
 CREATE INDEX players_amount ON players(amount);
\`);
db.close();
try {
 const output=execFileSync(process.execPath,[
  "scripts/sqlite-to-postgres-rehearsal.mjs","--source",source,"--plan"
 ],{encoding:"utf8"});
 const plan=JSON.parse(output);
 assert.equal(plan.tables,2);
 assert.equal(plan.rows,2);
 assert.match(plan.ddlPreview.find(x=>x.startsWith("CREATE TABLE players")),/id BIGINT PRIMARY KEY/);
 assert.match(plan.ddlPreview.find(x=>x.startsWith("CREATE TABLE players")),/amount DOUBLE PRECISION/);
 const coop=plan.ddlPreview.find(x=>x.startsWith("CREATE TABLE coops"));
 assert.ok(coop);
 assert.doesNotMatch(coop,/COLLATE|UNIQUE/i);
 assert.ok(plan.indexPreview.some(x=>/UNIQUE INDEX coops_name_lower_unique.*lower\(name\)/i.test(x)));
 assert.ok(plan.indexPreview.some(x=>/players_amount/i.test(x)));
 assert.equal(plan.sqliteSequences[0].table,"coops");
 assert.equal(plan.sqliteSequences[0].sequence,"1");
 console.log("PostgreSQL import plan tests passed.");
} finally {
 rmSync(dir,{recursive:true,force:true});
}
