import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {mkdtempSync,rmSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import pg from "pg";
import {importLegacySqlite} from "../scripts/sqlite-import.js";
import {createPlayerApplicationService} from "../application/player-service.js";
import {createLegacyPublicStateRenderer} from "../application/public-state-renderer.js";
import {createLegacyPublicStateConfig} from "../application/legacy-public-state-config.js";

const {Pool}=pg;
const quote=s=>'"'+s.replaceAll('"','""')+'"';
const vector=()=>Array(25).fill(0);
function makePlayer(id,{animals=null,extra="{}",collects=null,last_seen=0}={}){
 return [id,"Jugador "+id,100,0,0,100,"[null]",100,0,
  JSON.stringify(vector()),JSON.stringify(vector()),JSON.stringify(vector()),0,0,
  animals===null?null:JSON.stringify(animals),collects===null?null:JSON.stringify(collects),
  extra,0,0,last_seen,0];
}
function sqliteFixture(){
 const dir=mkdtempSync(path.join(os.tmpdir(),"granja-import-")),file=path.join(dir,"source.sqlite");
 const db=new DatabaseSync(file);
 db.exec(`
 CREATE TABLE players(id INTEGER PRIMARY KEY,name TEXT,harv REAL,seed REAL,stake REAL,stake_t INTEGER,plots TEXT,created INTEGER,stake_earned REAL,seeds TEXT,stakes TEXT,earned TEXT,mgr_balance REAL,collect_t INTEGER,animals TEXT,collects TEXT,extra TEXT,banned INTEGER,nt_at INTEGER,last_seen INTEGER,mgr_balance_nano INTEGER);
 CREATE TABLE referrals(invitee INTEGER PRIMARY KEY,inviter INTEGER,ts INTEGER,done INTEGER);
 CREATE TABLE weekly(week INTEGER,player_id INTEGER,score REAL,PRIMARY KEY(week,player_id));
 CREATE TABLE monthly(month INTEGER,player_id INTEGER,score REAL,PRIMARY KEY(month,player_id));
 CREATE TABLE coops(id INTEGER PRIMARY KEY,name TEXT,owner INTEGER,created INTEGER);
 CREATE TABLE coop_members(player_id INTEGER PRIMARY KEY,coop_id INTEGER,joined INTEGER);
 CREATE TABLE coop_help_log(id INTEGER PRIMARY KEY,helper_id INTEGER,owner_id INTEGER,action TEXT,plot_index INTEGER,created INTEGER);
 CREATE TABLE farm_activity(id INTEGER PRIMARY KEY,player_id INTEGER,event_type TEXT,description TEXT,created INTEGER);
 CREATE TABLE redemptions(code TEXT,player_id INTEGER,ts INTEGER,PRIMARY KEY(code,player_id));
 CREATE TABLE mgr_ledger(id INTEGER PRIMARY KEY,player_id INTEGER,kind TEXT,seeds_delta REAL,mgr_delta REAL,reference TEXT,tx_hash TEXT,created INTEGER);
 CREATE TABLE mgr_wallets(player_id INTEGER PRIMARY KEY,address TEXT,network TEXT,status TEXT);
 CREATE TABLE market_listings(id TEXT PRIMARY KEY,seller_id INTEGER);
 CREATE TABLE codes(code TEXT PRIMARY KEY,rewards TEXT,max_uses INTEGER,used INTEGER,starts INTEGER,ends INTEGER,status TEXT,note TEXT,created INTEGER,posted INTEGER,seed_eligible INTEGER);
 CREATE TABLE events(id INTEGER PRIMARY KEY,type TEXT,title TEXT,descr TEXT,params TEXT,status TEXT,dur INTEGER,ends INTEGER,rem INTEGER,created INTEGER,updated INTEGER,starts INTEGER);
 CREATE TABLE community_channels(id TEXT PRIMARY KEY,title TEXT,url TEXT,chat_id TEXT,enabled INTEGER,created INTEGER,updated INTEGER);
 CREATE TABLE community_sponsors(id TEXT PRIMARY KEY,title TEXT,url TEXT,secret_enc TEXT,enabled INTEGER,created INTEGER,updated INTEGER);
 CREATE TABLE community_claims(player_id INTEGER,kind TEXT,item_id TEXT,day INTEGER,event_id TEXT,created INTEGER,PRIMARY KEY(player_id,kind,item_id,day));
 CREATE TABLE alerts(id INTEGER PRIMARY KEY,ts INTEGER,player_id INTEGER,kind TEXT,detail TEXT);
 CREATE TABLE admin_log(id INTEGER PRIMARY KEY,ts INTEGER,action TEXT,player_id INTEGER,detail TEXT);
 CREATE TABLE ad_log(player_id INTEGER,ts INTEGER,prov TEXT);
 CREATE TABLE monetag_tickets(ymid TEXT PRIMARY KEY,player_id INTEGER,tipo TEXT,plot INTEGER,created_at INTEGER,expires_at INTEGER,status TEXT,rewarded_at INTEGER);
 CREATE TABLE monetag_rewards(ymid TEXT PRIMARY KEY,player_id INTEGER,rewarded_at INTEGER);
 CREATE TABLE monetag_events(id INTEGER PRIMARY KEY,ymid TEXT,player_id INTEGER,event_type TEXT,reward_event_type TEXT,zone_id TEXT,sub_zone_id TEXT,request_var TEXT,telegram_id TEXT,estimated_price REAL,received_at INTEGER);
 CREATE TABLE payments(charge_id TEXT PRIMARY KEY,player_id INTEGER,stars INTEGER,created INTEGER);
 `);
 const insert=db.prepare("INSERT INTO players VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
 insert.run(...makePlayer(1,{animals:[{n:1,fu:500,pt:400,st:0,wa:600,an:[{g:300}]}],collects:vector()}));
 insert.run(...makePlayer(2));
 db.exec(`
 INSERT INTO referrals VALUES(2,1,110,0);
 INSERT INTO weekly VALUES(42,1,12.5);
 INSERT INTO monthly VALUES(505,1,22.5);
 INSERT INTO codes VALUES('ABC','{"harv":10}',5,1,0,0,'off','test',100,1,0);
 INSERT INTO redemptions VALUES('ABC',1,120);
 INSERT INTO events VALUES(7,'regalo','Evento','','{}','ended',1000,2000,0,100,200,100);
 INSERT INTO farm_activity VALUES(8,1,'cosecha','Registro',130);
 INSERT INTO community_channels VALUES('chat','Chat','https://t.me/chat','@chat',1,100,100);
 INSERT INTO community_claims VALUES(1,'channel','chat',42,NULL,140);
 INSERT INTO alerts VALUES(3,150,1,'test','alerta');
 INSERT INTO admin_log VALUES(4,160,'dar',1,'detalle legacy');
 INSERT INTO ad_log VALUES(1,170,NULL);
 INSERT INTO ad_log VALUES(1,180,'monetag');
 INSERT INTO monetag_tickets VALUES('1_rewarded',1,'semillas',NULL,100,200,'rewarded',190);
 INSERT INTO monetag_tickets VALUES('1_pending',1,'agua',NULL,100,200,'pending',NULL);
 INSERT INTO monetag_rewards VALUES('1_rewarded',1,190);
 INSERT INTO monetag_events VALUES(9,'unknown_ymid',NULL,'impression','valued',NULL,NULL,NULL,NULL,NULL,200);
 `);
 db.close();
 return {file,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
test("imports a validated legacy snapshot transactionally into an isolated empty PostgreSQL schema",{skip:!process.env.DATABASE_URL},async()=>{
 const fixture=sqliteFixture(),schema="legacy_import_"+randomUUID().replaceAll("-","");
 const admin=new Pool({connectionString:process.env.DATABASE_URL});
 let pool;
 try{
  await admin.query("CREATE SCHEMA "+quote(schema));
  pool=new Pool({connectionString:process.env.DATABASE_URL,options:`-c search_path=${schema}`});
  const result=await importLegacySqlite({file:fixture.file,pool,apply:true,allowIsolated:true});
  assert.equal(result.applied,true);
  assert.equal(result.counts.players,2);
  assert.equal(result.counts.game_codes,1);
  assert.equal(result.counts.ad_tickets,2);
  assert.equal(result.counts.ad_rewards,1);
  assert.equal(result.counts.ad_events,1);
  assert.equal(result.counts.ad_log,2);
  const players=await pool.query("SELECT id::text,state FROM players ORDER BY id");
  assert.equal(players.rows.length,2);
  assert.deepEqual(players.rows[0].state.seedLots[0],{eligible:0,excluded:0});
  assert.equal(players.rows[0].state.animals[0].an[0].id,1);
  const code=await pool.query("SELECT status FROM game_codes WHERE code='ABC'");
  assert.equal(code.rows[0].status,"off");
  const ads=await pool.query("SELECT status,provider FROM ad_tickets ORDER BY ymid");
  assert.deepEqual(ads.rows.map(x=>[x.status,x.provider]),[["pending","monetag"],["rewarded","monetag"]]);
  const log=await pool.query("SELECT COUNT(*)::int AS n FROM ad_log WHERE event_key LIKE 'legacy-import:%'");
  assert.equal(log.rows[0].n,2);
  const publicService=createPlayerApplicationService({
   pool,actions:{},renderState:createLegacyPublicStateRenderer(createLegacyPublicStateConfig({})),
  });
  const publicView=await publicService.readState("1",{now:1_800_000_000_000});
  assert.equal(publicView.harv,100);
  assert.equal(publicView.animals[0].an[0].id,1);
  assert.equal(publicView.referidos.invitados,1);
  assert.equal(publicView.achievements.length,17);
  assert.equal(publicView.ads.enabledAny,false);
  assert.equal(publicView.events.length,0);
  assert.equal(publicView.plots.length,1);
  const coop=await pool.query("SELECT COUNT(*)::int AS n FROM coops");
  const market=await pool.query("SELECT COUNT(*)::int AS n FROM market_listings");
  const payments=await pool.query("SELECT COUNT(*)::int AS n FROM payment_events");
  assert.equal(coop.rows[0].n,0);assert.equal(market.rows[0].n,0);assert.equal(payments.rows[0].n,0);
  const guardedRead=createPlayerApplicationService({pool,actions:{},renderState:async(_state,{client,playerId})=>{
   await client.query("UPDATE players SET version=version+1 WHERE id=$1",[playerId]);
   return {};
  }});
  await assert.rejects(()=>guardedRead.readState("1",{now:200}),/read-only transaction/i);
  const unchanged=await pool.query("SELECT version FROM players WHERE id='1'");
  assert.equal(Number(unchanged.rows[0].version),1);
  await assert.rejects(()=>importLegacySqlite({file:fixture.file,pool,apply:true,allowIsolated:true}),/Destino no vacío/);
 }finally{
  if(pool)await pool.end();
  await admin.query("DROP SCHEMA IF EXISTS "+quote(schema)+" CASCADE");
  await admin.end();fixture.cleanup();
 }
});
