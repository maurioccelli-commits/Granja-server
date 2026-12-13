import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {inspectLegacySqlite} from "../scripts/sqlite-preflight.js";

function fixture(build){
 const dir=mkdtempSync(path.join(os.tmpdir(),"mgr-sqlite-preflight-"));
 const file=path.join(dir,"source.sqlite");
 const db=new DatabaseSync(file);
 try{build(db);}finally{db.close();}
 return {file,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
function createSchema(db,{orphan=false,malformed=false,malformedCode=false}={}){
 db.exec(`
 CREATE TABLE players(id INTEGER PRIMARY KEY,name TEXT,harv REAL NOT NULL,seed REAL NOT NULL,stake REAL NOT NULL,stake_t INTEGER NOT NULL,plots TEXT NOT NULL,created INTEGER NOT NULL,stake_earned REAL,seeds TEXT,stakes TEXT,earned TEXT,mgr_balance REAL,collect_t INTEGER,animals TEXT,collects TEXT,extra TEXT,banned INTEGER,nt_at INTEGER,last_seen INTEGER,mgr_balance_nano INTEGER);
 CREATE TABLE referrals(invitee INTEGER PRIMARY KEY,inviter INTEGER NOT NULL,ts INTEGER NOT NULL,done INTEGER NOT NULL DEFAULT 0);
 CREATE TABLE weekly(week INTEGER NOT NULL,player_id INTEGER NOT NULL,score REAL NOT NULL,PRIMARY KEY(week,player_id));
 CREATE TABLE monthly(month INTEGER NOT NULL,player_id INTEGER NOT NULL,score REAL NOT NULL,PRIMARY KEY(month,player_id));
 CREATE TABLE coops(id INTEGER PRIMARY KEY,name TEXT,owner INTEGER,created INTEGER);
 CREATE TABLE coop_members(player_id INTEGER PRIMARY KEY,coop_id INTEGER,joined INTEGER);
 CREATE TABLE coop_help_log(id INTEGER PRIMARY KEY,helper_id INTEGER,owner_id INTEGER,action TEXT,plot_index INTEGER,created INTEGER);
 CREATE TABLE farm_activity(id INTEGER PRIMARY KEY,player_id INTEGER,event_type TEXT,description TEXT,created INTEGER);
 CREATE TABLE redemptions(code TEXT,player_id INTEGER,ts INTEGER,PRIMARY KEY(code,player_id));
 CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY,player_id INTEGER,kind TEXT,seeds_delta REAL,mgr_delta REAL,reference TEXT,tx_hash TEXT,created INTEGER);
 CREATE TABLE mgr_wallets(player_id INTEGER PRIMARY KEY,address TEXT,network TEXT,status TEXT);
 CREATE TABLE market_listings(id INTEGER PRIMARY KEY,seller_id INTEGER,buyer_id INTEGER);
 CREATE TABLE codes(code TEXT PRIMARY KEY,rewards TEXT NOT NULL);
 CREATE TABLE events(id INTEGER PRIMARY KEY,params TEXT NOT NULL);
 INSERT INTO players VALUES(1,'Jugador',10,5,0,0,'[]',100,0,'[]','[]','[]',0,0,'[]','[]','{}',0,0,0,0);
 INSERT INTO codes VALUES('ABC','{"harv":1}');
 INSERT INTO events VALUES(1,'{"weather":"sun"}');
 `);
 if(orphan)db.exec("INSERT INTO referrals VALUES(2,999,100,0)");
 if(malformed)db.exec("UPDATE players SET plots='not-json'");
 if(malformedCode)db.exec("UPDATE codes SET rewards='not-json'");
}
test("SQLite preflight validates complete player schema and all operational JSON columns",()=>{
 const x=fixture(db=>createSchema(db));
 try{
  const report=inspectLegacySqlite(x.file);
  assert.equal(report.readOnly,true);assert.equal(report.integrityOk,true);
  assert.equal(report.playerRows,1);assert.equal(report.ready,true);
  assert.equal(report.orphanCount,0);assert.equal(report.malformedJson,0);
  assert.equal(report.jsonChecks["players.extra"].valid,1);
  assert.equal(report.jsonChecks["codes.rewards"].valid,1);
  assert.equal(report.jsonChecks["events.params"].valid,1);
 }finally{x.cleanup();}
});
test("SQLite preflight blocks import when a relation points to a missing player",()=>{
 const x=fixture(db=>createSchema(db,{orphan:true}));
 try{
  const report=inspectLegacySqlite(x.file);
  assert.equal(report.ready,false);
  assert.equal(report.orphanChecks.find(x=>x.table==="referrals"&&x.column==="inviter").orphans,1);
 }finally{x.cleanup();}
});
test("SQLite preflight blocks malformed JSON in a player aggregate",()=>{
 const x=fixture(db=>createSchema(db,{malformed:true}));
 try{
  const report=inspectLegacySqlite(x.file);
  assert.equal(report.ready,false);assert.equal(report.malformedJson,1);
 }finally{x.cleanup();}
});
test("SQLite preflight blocks malformed reward JSON in legacy codes",()=>{
 const x=fixture(db=>createSchema(db,{malformedCode:true}));
 try{
  const report=inspectLegacySqlite(x.file);
  assert.equal(report.ready,false);assert.equal(report.malformedJson,1);
 }finally{x.cleanup();}
});
test("SQLite preflight blocks incomplete legacy player schemas",()=>{
 const x=fixture(db=>db.exec("CREATE TABLE players(id INTEGER PRIMARY KEY)"));
 try{
  const report=inspectLegacySqlite(x.file);
  assert.equal(report.ready,false);assert.ok(report.missingPlayerColumns.includes("animals"));
  assert.ok(report.missingPlayerColumns.includes("mgr_balance_nano"));
 }finally{x.cleanup();}
});
